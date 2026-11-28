import { KotobunaError, type Position } from "./error.ts";

export type TokenKind =
  | "name" // 「」で囲んだ名前
  | "string" // ” で囲んだ文字列
  | "number" // 数
  | "word" // 漢字・カタカナの塊（関数の名前・型・予約語）
  | "kana" // ひらがなの言葉（助詞・予約語）
  | "symbol"; // ＋－×÷％（）

export interface Token {
  kind: TokenKind;
  text: string;
  pos: Position;
}

export interface Line {
  lineNumber: number;
  indent: number; // 行の先頭の全角スペースの数
  tokens: Token[];
}

// 文字列を囲む記号。IME やエディタによって出るものが違うので、すべて同じに扱う
const QUOTES = new Set(["”", "“", "＂", '"']);

// ひらがなの言葉。一番長く一致するもので切る
const KANA_WORDS = ["を", "の", "は", "にする"];

// 数字で始まる予約語
const DIGIT_WORDS = ["64ビット整数"];

// 記号。NFKC で変換したあとの文字から、Kotobuna の記号への対応
const SYMBOLS = new Map([
  ["+", "+"],
  ["-", "-"],
  ["\u2212", "-"], // −（数学のマイナス）
  ["×", "×"],
  ["÷", "÷"],
  ["%", "%"],
  ["(", "("],
  [")", ")"],
]);

// エラーで見せるときの記号
const SYMBOL_LABELS = new Map([
  ["+", "＋"],
  ["-", "－"],
  ["%", "％"],
  ["(", "（"],
  [")", "）"],
]);

// エラーメッセージの中で、トークンを書いたときの形で見せる
export function tokenLabel(token: Token): string {
  return token.kind === "symbol" ? (SYMBOL_LABELS.get(token.text) ?? token.text) : token.text;
}

const WORD_CHAR = /[\p{Script=Han}\p{Script=Katakana}ー]/u;
const HIRAGANA = /\p{Script=Hiragana}/u;
const DIGIT = /[0-9]/;
const SPACE = /^\s$/u;
// 前の文字とまとめて変換する文字（濁点など）
const COMBINING_MARK = /[\p{M}ﾞﾟ]/u;

// NFKC で変換したあとの 1 文字
interface CharItem {
  kind: "char";
  char: string;
  original: string; // 変換する前の文字。エラーで見せる
  column: number;
}

type Item = CharItem | Token;

export function tokenize(source: string): Line[] {
  const texts = source.replace(/^﻿/, "").split(/\r\n|\r|\n/);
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
  while (chars[indent] === "　") {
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

    // 文字列の中は変換しない
    if (QUOTES.has(chars[i])) {
      const end = chars.findIndex((c, j) => j > i && QUOTES.has(c));
      if (end === -1) {
        throw new KotobunaError("文字列が ” で閉じられていません", pos);
      }
      items.push({ kind: "string", text: chars.slice(i + 1, end).join(""), pos });
      i = end + 1;
      continue;
    }

    const end = unitEnd(chars, i);
    const original = chars.slice(i, end).join("");
    const normalized = original.normalize("NFKC");
    i = end;

    if (normalized === "「") {
      const name = readName(chars, i, pos);
      items.push({ kind: "name", text: name.text, pos });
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

// 濁点などが続くときは、まとめて 1 文字分として扱う（ｶﾞ → ガ）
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

  while (i < items.length) {
    const item = items[i];
    if (item.kind !== "char") {
      tokens.push(item);
      i++;
      continue;
    }

    const pos = { line, column: item.column };
    if (SPACE.test(item.char)) {
      i++;
      continue;
    }

    if (DIGIT.test(item.char)) {
      const word = matchDigitWord(items, i);
      if (word !== null) {
        tokens.push({ kind: "word", text: word, pos });
        i += Array.from(word).length;
        continue;
      }
      const text = takeWhile(items, i, DIGIT);
      tokens.push({ kind: "number", text, pos });
      i += text.length;
      continue;
    }

    if (WORD_CHAR.test(item.char)) {
      const text = takeWhile(items, i, WORD_CHAR);
      tokens.push({ kind: "word", text, pos });
      i += Array.from(text).length;
      continue;
    }

    if (HIRAGANA.test(item.char)) {
      const word = matchKanaWord(items, i);
      if (word === null) {
        throw new KotobunaError(`「${takeWhile(items, i, HIRAGANA)}」は知らない言葉です`, pos);
      }
      tokens.push({ kind: "kana", text: word, pos });
      i += Array.from(word).length;
      continue;
    }

    const symbol = SYMBOLS.get(item.char);
    if (symbol !== undefined) {
      tokens.push({ kind: "symbol", text: symbol, pos });
      i++;
      continue;
    }

    throw new KotobunaError(`「${item.original}」はここでは使えません`, pos);
  }
  return tokens;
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

function matchKanaWord(items: Item[], start: number): string | null {
  let best: string | null = null;
  for (const word of KANA_WORDS) {
    if (best !== null && word.length <= best.length) {
      continue;
    }
    if (startsWith(items, start, word)) {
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
