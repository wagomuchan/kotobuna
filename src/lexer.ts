import { KotobunaError, type Position } from "./error.ts";

export type TokenKind =
  | "name" // 「」で囲んだ名前
  | "string" // ” で囲んだ文字列
  | "number" // 数
  | "word" // 漢字・カタカナの塊（関数の名前・型・予約語）
  | "grammar" // 助詞と、ひらがなや送り仮名のつく予約語（「を」「にする」「足す」など）
  | "symbol"; // ＋－×÷％（）と、比べる記号

export interface Token {
  kind: TokenKind;
  text: string; // grammar は、書き方によらない言葉の形（「割る」も「わる」も「割る」）
  surface: string; // 書いたときの形。エラーで見せる
  pos: Position;
}

export interface Line {
  lineNumber: number;
  indent: number; // 行の先頭の全角スペースの数
  tokens: Token[];
}

// 文字列を囲む記号。IME やエディタによって出るものが違うので、すべて同じに扱う
const QUOTES = new Set(["\u201d", "\u201c", "\uff02", '"']);

// 文字列の中で ” を書くための記号。全角の ￥、半角の ¥、\（日本語のフォントでは ¥ に見える）
const YENS = new Set(["\uffe5", "\u00a5", "\\"]);

const WORD_CHAR = /[\p{Script=Han}\p{Script=Katakana}ー]/u;
const HIRAGANA = /\p{Script=Hiragana}/u;
const KATAKANA_OR_BAR = /[\p{Script=Katakana}ー]/u;
const HIRAGANA_START = /^\p{Script=Hiragana}/u;
const DIGIT = /[0-9]/;
const SPACE = /^\s$/u;
// 前の文字とまとめて変換する文字（濁点など）
const COMBINING_MARK = /[\p{M}\uff9e\uff9f]/u;

// ひらがなだけで書く言葉（助詞と予約語）
const KANA_WORDS = [
  // 助詞
  "を", "の", "は", "に", "と", "から", "まで", "で", "が", "より",
  // 予約語
  "にする", "とき", "もし", "なら", "でない", "かつ", "または", "もしくは", "ずつ", "か",
  // 関数
  "とは", "して", "する", "した",
];

// 漢字を含む予約語。書き方 → 言葉
// ひらがなでも書けるのは、ふつうの日本語でもひらがなで書くことがある言葉だけ
const RESERVED_WORDS = new Map([
  ["足す", "足す"],
  ["足して", "足して"],
  ["足した", "足した"],
  ["加える", "加える"],
  ["加えて", "加えて"],
  ["加えた", "加えた"],
  ["引く", "引く"],
  ["引いて", "引いて"],
  ["引いた", "引いた"],
  ["かける", "かける"],
  ["掛ける", "かける"],
  ["かけて", "かけて"],
  ["掛けて", "かけて"],
  ["かけた", "かけた"],
  ["掛けた", "かけた"],
  ["割る", "割る"],
  ["わる", "割る"],
  ["割って", "割って"],
  ["わって", "割って"],
  ["割った", "割った"],
  ["わった", "割った"],
  ["増やす", "増やす"],
  ["減らす", "減らす"],
  ["つなげる", "つなげる"],
  ["つなげて", "つなげて"],
  ["つなげた", "つなげた"],
  ["余り", "余り"],
  ["あまり", "余り"],
  ["等しい", "等しい"],
  ["等しくない", "等しくない"],
  ["同じ", "同じ"],
  ["違う", "違う"],
  ["大きい", "大きい"],
  ["小さい", "小さい"],
  ["超える", "超える"],
  ["こえる", "超える"],
  ["且つ", "かつ"],
  ["又は", "または"],
  ["ではない", "でない"],
  ["よりも", "より"],
  ["もしも", "もし"],
  ["違えば", "違えば"],
  ["繰り返す", "繰り返す"],
  ["くり返す", "繰り返す"],
  ["くりかえす", "繰り返す"],
  ["抜ける", "抜ける"],
  ["飛ばす", "飛ばす"],
  ["次へ", "次へ"],
  ["続ける", "続ける"],
  ["増やしながら", "増やしながら"],
  ["減らしながら", "減らしながら"],
  ["長さ", "長さ"],
  ["並べる", "並べる"],
  ["並べ替える", "並べる"],
  ["並べて", "並べて"],
  ["並べ替えて", "並べて"],
  ["返す", "返す"],
  ["終わる", "終わる"],
  ["答え", "答え"],
]);

// ひらがなでは書けない予約語。ひらがなで書いてしまったときに、漢字の書き方を案内する
const KANJI_ONLY_HINTS = new Map([
  ["たす", "足す"],
  ["たして", "足して"],
  ["たした", "足した"],
  ["くわえる", "加える"],
  ["くわえて", "加えて"],
  ["くわえた", "加えた"],
  ["ひく", "引く"],
  ["ひいて", "引いて"],
  ["ひいた", "引いた"],
  ["ふやす", "増やす"],
  ["へらす", "減らす"],
  ["ひとしい", "等しい"],
  ["ひとしくない", "等しくない"],
  ["おなじ", "同じ"],
  ["ちがう", "違う"],
  ["おおきい", "大きい"],
  ["ちいさい", "小さい"],
  ["ちがえば", "違えば"],
  ["あいだ", "間"],
  ["ぬける", "抜ける"],
  ["とばす", "飛ばす"],
  ["つぎへ", "次へ"],
  ["つづける", "続ける"],
  ["ふやしながら", "増やしながら"],
  ["へらしながら", "減らしながら"],
  ["かえす", "返す"],
  ["おわる", "終わる"],
  ["こたえ", "答え"],
  ["ならべる", "並べる"],
  ["ならべかえる", "並べ替える"],
  ["ならべて", "並べて"],
]);

// 漢字では書かない予約語。漢字で書いてしまったときに、ひらがなの書き方を案内する
const KANA_ONLY_HINTS = new Map([
  ["繋げる", "つなげる"],
  ["繋げて", "つなげて"],
  ["繋げた", "つなげた"],
]);

// 数を数える言葉（助数詞）。数や「」の名前のすぐ後に来たときだけ、こう読む
const COUNTERS = ["個", "番目", "回"];

// ひらがなで始まる書き方（助詞と、「かける」「くり返す」のような予約語）
const KANA_START_WORDS = new Map([
  ...KANA_WORDS.map((word): [string, string] => [word, word]),
  ...[...RESERVED_WORDS].filter(([surface]) => HIRAGANA_START.test(surface)),
]);

// 数字で始まる予約語
const DIGIT_WORDS = ["64ビット整数"];

// 記号。NFKC で変換したあとの文字から、Kotobuna の記号への対応
const SYMBOLS = new Map([
  ["+", "+"],
  ["-", "-"],
  ["\u2212", "-"], // 数学のマイナス記号（U+2212）
  ["×", "×"],
  ["*", "×"], // 全角モードの「＊」
  ["÷", "÷"],
  ["/", "÷"], // 全角モードの「／」
  ["%", "%"],
  ["(", "("],
  [")", ")"],
  ["=", "="],
  ["<", "<"],
  [">", ">"],
  ["\u2260", "≠"], // ≠
  ["\u2264", "≤"], // ≤
  ["\u2266", "≤"], // ≦
  ["\u2265", "≥"], // ≥
  ["\u2267", "≥"], // ≧
]);

// 全角モードのまま打てる二文字の記号（＜＝ など）
const PAIR_SYMBOLS = new Map([
  ["==", "="],
  ["!=", "≠"],
  ["<=", "≤"],
  [">=", "≥"],
]);

// NFKC で変換したあとの 1 文字
interface CharItem {
  kind: "char";
  char: string;
  original: string; // 変換する前の文字。エラーで見せる
  column: number;
}

type Item = CharItem | Token;

export function tokenize(source: string): Line[] {
  const texts = source.replace(/^\ufeff/, "").split(/\r\n|\r|\n/);
  const lines: Line[] = [];
  let blockComment: Position | null = null;

  for (const [index, text] of texts.entries()) {
    const lineNumber = index + 1;
    if (isBlockCommentMarker(text)) {
      blockComment = blockComment === null ? { line: lineNumber, column: firstColumn(text) } : null;
      continue;
    }
    if (blockComment !== null) {
      continue;
    }
    const line = tokenizeLine(text, lineNumber);
    if (line !== null) {
      lines.push(line);
    }
  }

  if (blockComment !== null) {
    throw new KotobunaError("＃＃＃ で始めたコメントが閉じられていません", blockComment);
  }
  return lines;
}

function isBlockCommentMarker(text: string): boolean {
  return text.normalize("NFKC").trim() === "###";
}

function firstColumn(text: string): number {
  const chars = Array.from(text);
  const index = chars.findIndex((c) => !SPACE.test(c));
  return index === -1 ? 1 : index + 1;
}

// 中身のない行（空行やコメントだけの行）は null を返す
function tokenizeLine(text: string, lineNumber: number): Line | null {
  const chars = Array.from(text);

  // 字下げは NFKC で半角スペースに変わってしまうので、変換する前に数える
  let indent = 0;
  while (chars[indent] === "\u3000") {
    indent++;
  }

  const items = splitItems(chars, indent, lineNumber);
  const tokens = readTokens(items, lineNumber);
  if (tokens.length === 0) {
    return null;
  }
  if (indent < chars.length && SPACE.test(chars[indent])) {
    throw new KotobunaError("字下げには全角スペースを使ってください", {
      line: lineNumber,
      column: indent + 1,
    });
  }
  return { lineNumber, indent, tokens };
}

// 行を、文字列・名前と、NFKC で変換した 1 文字ずつに分ける
function splitItems(chars: string[], start: number, line: number): Item[] {
  const items: Item[] = [];
  let i = start;

  while (i < chars.length) {
    const pos = { line, column: i + 1 };

    // 文字列の中は変換しない。「￥”」は ”、「￥￥」は ￥ 一つ。ほかの ￥ はそのまま
    if (QUOTES.has(chars[i])) {
      let text = "";
      let j = i + 1;
      while (j < chars.length && !QUOTES.has(chars[j])) {
        const next = chars.at(j + 1);
        if (YENS.has(chars[j]) && next !== undefined && (QUOTES.has(next) || YENS.has(next))) {
          text += next;
          j += 2;
        } else {
          text += chars[j];
          j++;
        }
      }
      if (j >= chars.length) {
        throw new KotobunaError("文字列が ” で閉じられていません", pos);
      }
      items.push({ kind: "string", text, surface: text, pos });
      i = j + 1;
      continue;
    }

    const end = unitEnd(chars, i);
    const original = chars.slice(i, end).join("");
    const normalized = original.normalize("NFKC");
    i = end;

    if (normalized === "「") {
      const name = readName(chars, i, pos);
      items.push({ kind: "name", text: name.text, surface: `「${name.text}」`, pos });
      i = name.end;
      continue;
    }
    if (normalized === "#") {
      break; // ここから行の終わりまではコメント
    }
    for (const char of normalized) {
      items.push({ kind: "char", char, original, column: pos.column });
    }
  }
  return items;
}

// 「 の次から 」までを読む。名前の中も NFKC で変換する
function readName(chars: string[], start: number, pos: Position): { text: string; end: number } {
  const parts: string[] = [];
  let i = start;

  while (i < chars.length) {
    const end = unitEnd(chars, i);
    const part = chars.slice(i, end).join("");
    i = end;
    if (part.normalize("NFKC") === "」") {
      const text = parts.join("").normalize("NFKC");
      if (text === "") {
        throw new KotobunaError("「」の中に名前がありません", pos);
      }
      return { text, end: i };
    }
    parts.push(part);
  }
  throw new KotobunaError("名前が 」 で閉じられていません", pos);
}

// 濁点などが続くときは、まとめて 1 文字分として扱う（半角の「ｶ」と濁点 → ガ）
function unitEnd(chars: string[], start: number): number {
  let end = start + 1;
  while (end < chars.length && COMBINING_MARK.test(chars[end])) {
    end++;
  }
  return end;
}

function readTokens(items: Item[], line: number): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let wordEnd = -1; // 漢字・カタカナの塊（関数の名前など）が終わった場所。送り仮名をつけたかを調べるのに使う

  while (i < items.length) {
    const item = items[i];
    if (item.kind !== "char") {
      tokens.push(item);
      i++;
      continue;
    }

    const pos = { line, column: item.column };
    // 「、」は読む人のための区切りなので、スペースと同じに読み飛ばす
    if (SPACE.test(item.char) || item.char === "、") {
      i++;
      continue;
    }
    // 「。」は行の終わりにだけ書ける
    if (item.char === "。") {
      if (!items.slice(i).every((rest) => rest.kind === "char" && isEndMark(rest.char))) {
        throw new KotobunaError("「。」は行の終わりにだけ書けます", pos);
      }
      break;
    }

    if (DIGIT.test(item.char)) {
      const word = matchDigitWord(items, i);
      if (word !== null) {
        tokens.push({ kind: "word", text: word, surface: word, pos });
        i += Array.from(word).length;
        continue;
      }
      // 小数は「数字．数字」の形だけ（「．５」や「５．」は読まない）
      let text = takeWhile(items, i, DIGIT);
      const point = items.at(i + text.length);
      if (point?.kind === "char" && point.char === ".") {
        const fraction = takeWhile(items, i + text.length + 1, DIGIT);
        if (fraction !== "") {
          text += "." + fraction;
        }
      }
      tokens.push({ kind: "number", text, surface: text, pos });
      i += text.length;
      continue;
    }

    // 長音記号「ー」は、カタカナのすぐあと以外ではマイナス（全角モードで「-」キーを押すと出るため）
    if (item.char === "ー") {
      tokens.push({ kind: "symbol", text: "-", surface: item.original, pos });
      i++;
      continue;
    }

    if (WORD_CHAR.test(item.char)) {
      const counter = followsCount(tokens) ? longestMatch(items, i, COUNTERS) : null;
      if (counter !== null) {
        tokens.push({ kind: "grammar", text: counter, surface: counter, pos });
        i += Array.from(counter).length;
        continue;
      }
      const run = takeWord(items, i);
      const okurigana = matchOkurigana(items, i, run);
      const surface = okurigana ?? run;
      rejectKanjiSpelling(items, i, run, pos);
      if (okurigana === null) {
        tokens.push({ kind: "word", text: run, surface, pos });
        wordEnd = i + Array.from(surface).length;
      } else {
        tokens.push({ kind: "grammar", text: RESERVED_WORDS.get(okurigana) ?? okurigana, surface, pos });
      }
      i += Array.from(surface).length;
      continue;
    }

    if (HIRAGANA.test(item.char)) {
      const surface = matchKanaWord(items, i, pos);
      if (surface === null) {
        const unknown = takeWhile(items, i, HIRAGANA);
        const previous = tokens.at(-1);
        if (previous !== undefined && previous.kind === "word" && i === wordEnd) {
          // 「最大値求める」のように、関数の名前に送り仮名をつけたとき
          throw new KotobunaError(
            `「${previous.surface}${unknown}」の「${unknown}」は知らない言葉です。関数の名前には送り仮名（ひらがな）を使えません。「最大値計算」のように、漢字かカタカナだけでつけてください`,
            previous.pos,
          );
        }
        throw new KotobunaError(`「${unknown}」は知らない言葉です`, pos);
      }
      tokens.push({ kind: "grammar", text: KANA_START_WORDS.get(surface) ?? surface, surface, pos });
      i += Array.from(surface).length;
      continue;
    }

    const nextItem = items.at(i + 1);
    if (nextItem !== undefined && nextItem.kind === "char") {
      const pair = PAIR_SYMBOLS.get(item.char + nextItem.char);
      if (pair !== undefined) {
        tokens.push({ kind: "symbol", text: pair, surface: item.original + nextItem.original, pos });
        i += 2;
        continue;
      }
    }

    const symbol = SYMBOLS.get(item.char);
    if (symbol !== undefined) {
      tokens.push({ kind: "symbol", text: symbol, surface: item.original, pos });
      i++;
      continue;
    }

    throw new KotobunaError(`「${item.original}」はここでは使えません`, pos);
  }
  return tokens;
}

// 「５回」「「N」回」「（「N」＋１）回」のように、値のすぐ後ろか
// 文字列のあとも助数詞として読み、「回数は整数で」のようなわかりやすいエラーにする
function followsCount(tokens: Token[]): boolean {
  const last = tokens.at(-1);
  if (last === undefined) {
    return false;
  }
  if (last.kind === "number" || last.kind === "name" || last.kind === "string") {
    return true;
  }
  // 「「A」の長さ番目」のように、配列の個数のすぐ後ろも
  return (
    (last.kind === "symbol" && last.text === ")") ||
    (last.kind === "word" && (last.text === "個数" || last.text === "サイズ")) ||
    (last.kind === "grammar" && last.text === "長さ")
  );
}

function isEndMark(char: string): boolean {
  return SPACE.test(char) || char === "、" || char === "。";
}

// 漢字・カタカナの塊。「ー」は、カタカナ（か「ー」）のすぐあとのときだけ塊に入れる
function takeWord(items: Item[], start: number): string {
  let text = "";
  for (let i = start; i < items.length; i++) {
    const item = items[i];
    if (item.kind !== "char" || !WORD_CHAR.test(item.char)) {
      break;
    }
    if (item.char === "ー" && !KATAKANA_OR_BAR.test(text.at(-1) ?? "")) {
      break;
    }
    text += item.char;
  }
  return text;
}

// start から、pattern に合う文字が続くところまでをつなげて返す
function takeWhile(items: Item[], start: number, pattern: RegExp): string {
  let text = "";
  for (let i = start; i < items.length; i++) {
    const item = items[i];
    if (item.kind !== "char" || !pattern.test(item.char)) {
      break;
    }
    text += item.char;
  }
  return text;
}

// 塊ごと比べるので、予約語のすぐ後に漢字・カタカナが続くときは予約語にしない
function matchDigitWord(items: Item[], start: number): string | null {
  for (const word of DIGIT_WORDS) {
    const next = items.at(start + Array.from(word).length);
    const continues = next !== undefined && next.kind === "char" && WORD_CHAR.test(next.char);
    if (startsWith(items, start, word) && !continues) {
      return word;
    }
  }
  return null;
}

// 「足す」のような送り仮名つきの予約語。先頭の漢字の部分は、塊と同じでないといけない
function matchOkurigana(items: Item[], start: number, run: string): string | null {
  const words = [...RESERVED_WORDS.keys()].filter((word) => leadingKanji(word) === run);
  return longestMatch(items, start, words);
}

// 「繋げる」のように、ひらがなで書く予約語を漢字で書いていたら、ひらがなの書き方を案内する
function rejectKanjiSpelling(items: Item[], start: number, run: string, pos: Position): void {
  const words = [...KANA_ONLY_HINTS.keys()].filter((word) => leadingKanji(word) === run);
  const hint = longestMatch(items, start, words);
  if (hint !== null) {
    throw new KotobunaError(`「${hint}」は漢字では書けません。「${KANA_ONLY_HINTS.get(hint)}」と書いてください`, pos);
  }
}

function leadingKanji(word: string): string {
  let result = "";
  for (const char of word) {
    if (!WORD_CHAR.test(char)) {
      break;
    }
    result += char;
  }
  return result;
}

// ひらがなで始まる言葉。ひらがなでは書けない予約語を書いていたら、漢字の書き方を案内する
function matchKanaWord(items: Item[], start: number, pos: Position): string | null {
  const word = longestMatch(items, start, [...KANA_START_WORDS.keys()]);
  const hint = longestMatch(items, start, [...KANJI_ONLY_HINTS.keys()]);
  if (hint !== null && (word === null || hint.length > word.length)) {
    throw new KotobunaError(
      `「${hint}」はひらがなでは書けません。「${KANJI_ONLY_HINTS.get(hint)}」と書いてください`,
      pos,
    );
  }
  return word;
}

function longestMatch(items: Item[], start: number, words: string[]): string | null {
  let best: string | null = null;
  for (const word of words) {
    if ((best === null || word.length > best.length) && startsWith(items, start, word)) {
      best = word;
    }
  }
  return best;
}

function startsWith(items: Item[], start: number, word: string): boolean {
  let i = start;
  for (const c of word) {
    if (i >= items.length) {
      return false;
    }
    const item = items[i];
    if (item.kind !== "char" || item.char !== c) {
      return false;
    }
    i++;
  }
  return true;
}
