import type {
  Argument,
  AssignStatement,
  BinaryExpr,
  BinaryOperator,
  DeclareStatement,
  Expr,
  Program,
  Statement,
} from "./ast.ts";
import { KotobunaError } from "./error.ts";
import type { Line, Token } from "./lexer.ts";

const TYPE_NAMES = new Set(["整数", "64ビット整数", "小数", "真偽", "文字"]);
const PARTICLES = new Set(["を", "に", "と", "から", "で", "の"]);

// 言葉で書く計算。left と right は、計算の左と右になる値の助詞（"" は助詞なし）
interface CalcPattern {
  left: string;
  right: string;
  rewrites: boolean; // 行の終わりで使ったとき、left の変数を書き換えるか
}

interface CalcVerb {
  op: BinaryOperator;
  name: string; // エラーで見せる形
  example: string;
  patterns: CalcPattern[];
}

const CALC_VERBS = new Map<string, CalcVerb>([
  [
    "たす",
    {
      op: "+",
      name: "足す",
      example: "「合計」に５を足す",
      patterns: [
        { left: "に", right: "を", rewrites: true },
        { left: "と", right: "を", rewrites: false },
      ],
    },
  ],
  [
    "くわえる",
    {
      op: "+",
      name: "加える",
      example: "「合計」に５を加える",
      patterns: [{ left: "に", right: "を", rewrites: true }],
    },
  ],
  [
    "ひく",
    {
      op: "-",
      name: "引く",
      example: "「合計」から５を引く",
      patterns: [{ left: "から", right: "を", rewrites: true }],
    },
  ],
  [
    "かける",
    {
      op: "×",
      name: "かける",
      example: "「合計」に２をかける",
      patterns: [
        { left: "に", right: "を", rewrites: true },
        { left: "と", right: "を", rewrites: false },
      ],
    },
  ],
  [
    "わる",
    {
      op: "÷",
      name: "割る",
      example: "「合計」を２で割る",
      patterns: [{ left: "を", right: "で", rewrites: true }],
    },
  ],
  [
    "ふやす",
    {
      op: "+",
      name: "増やす",
      example: "「回数」を１増やす",
      patterns: [{ left: "を", right: "", rewrites: true }],
    },
  ],
  [
    "へらす",
    {
      op: "-",
      name: "減らす",
      example: "「残り」を１減らす",
      patterns: [{ left: "を", right: "", rewrites: true }],
    },
  ],
]);

// 「〜して」の形と、元の形
const TE_FORMS = new Map([
  ["たして", "たす"],
  ["くわえて", "くわえる"],
  ["ひいて", "ひく"],
  ["かけて", "かける"],
  ["わって", "わる"],
]);

// 「割った余り」「和」のような、値になる言葉
interface CalcNoun {
  op: BinaryOperator;
  name: string;
  example: string;
  left: string;
  right: string;
}

const REMAINDER: CalcNoun = { op: "%", name: "割った余り", example: "「N」を１０で割った余り", left: "を", right: "で" };
const QUOTIENT: CalcNoun = { op: "÷", name: "割った商", example: "「N」を１０で割った商", left: "を", right: "で" };
const SUM: CalcNoun = { op: "+", name: "和", example: "「a」と「b」の和", left: "と", right: "の" };
const PRODUCT: CalcNoun = { op: "×", name: "積", example: "「a」と「b」の積", left: "と", right: "の" };

const AMBIGUOUS_ORDER =
  "記号の計算と言葉の計算のどちらを先にするか、二通りに取れます。先に計算したいほうを（）で囲んでください";

export function parse(lines: Line[]): Program {
  const statements: Statement[] = [];
  for (const line of lines) {
    if (line.indent > 0) {
      throw new KotobunaError("ここで字下げはできません", { line: line.lineNumber, column: 1 });
    }
    statements.push(new LineParser(line.tokens).parseStatement());
  }
  return { statements };
}

// 「〜して」で次に渡す答え
interface Piped {
  value: Expr;
  token: Token;
}

// 一行ずつ読む
class LineParser {
  private readonly tokens: Token[];
  private index = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  parseStatement(): Statement {
    const first = this.tokens[0];
    if (first.kind === "word" && TYPE_NAMES.has(first.text) && isGrammar(this.tokens.at(1), "の")) {
      return this.parseDeclaration();
    }
    return this.parseSentence();
  }

  // 型の「名前」は値
  private parseDeclaration(): DeclareStatement {
    const typeToken = this.next();
    const noToken = this.next();
    const nameToken = this.peek();
    if (nameToken === undefined || nameToken.kind !== "name") {
      throw new KotobunaError(
        `「${typeToken.text}の」のあとに、「」で囲んだ変数の名前が必要です`,
        nameToken?.pos ?? noToken.pos,
      );
    }
    this.index++;

    const isToken = this.peek();
    if (!isGrammar(isToken, "は") || this.index + 1 >= this.tokens.length) {
      throw new KotobunaError(
        `変数を作るときは、最初の値も書いてください（例：${typeToken.text}の「${nameToken.text}」は０）`,
        isToken?.pos ?? nameToken.pos,
      );
    }
    this.index++;

    if (!this.atValueStart()) {
      throw new KotobunaError("「は」のあとに値が必要です", this.tokens[this.index].pos);
    }
    const value = this.parseValuePhrase();
    this.expectEnd("値のあとには何も書けません");
    return {
      kind: "declare",
      typeName: typeToken.text,
      typePos: typeToken.pos,
      name: nameToken.text,
      namePos: nameToken.pos,
      value,
    };
  }

  // 「値＋助詞」がいくつか続いて、言葉で終わる。「〜して」のときは、答えを次の言葉に渡して続ける
  private parseSentence(): Statement {
    let pending: Argument[] = [];
    let piped: Piped | null = null;

    while (true) {
      const token = this.peek();
      if (token === undefined) {
        throw this.endedTooEarly(piped);
      }

      if (this.atValueStart()) {
        const value = this.parseValue(pending);
        const next = this.peek();
        if (next === undefined) {
          throw this.nothingToDo(value, pending, piped);
        }
        if (isGrammar(next, "にする")) {
          this.index++;
          return this.finishAssignment(pending, piped, value, next);
        }
        if (isGrammar(next, "ふやす") || isGrammar(next, "へらす")) {
          pending.push({ particle: "", value, pos: value.pos });
          continue;
        }
        this.rejectCloseParen(next);
        if (next.kind !== "grammar" || !PARTICLES.has(next.text)) {
          throw new KotobunaError("ここに「を」などの助詞が必要です", next.pos);
        }
        this.index++;
        pending.push({ particle: next.text, value, pos: next.pos });
        continue;
      }

      this.index++;
      const teBase = token.kind === "grammar" ? TE_FORMS.get(token.text) : undefined;
      const verb = CALC_VERBS.get(teBase ?? (token.kind === "grammar" ? token.text : ""));
      if (verb !== undefined && teBase !== undefined) {
        piped = { value: this.applyCalcVerb(verb, token, pending, piped).value, token };
        pending = [];
        continue;
      }
      if (verb !== undefined) {
        this.expectEnd(`「${token.surface}」のあとには何も書けません`);
        return this.finishRewrite(verb, token, pending, piped);
      }
      if (token.kind === "word") {
        this.expectEnd(`「${token.surface}」のあとには何も書けません`);
        return { kind: "call", name: token.text, args: pending, piped: piped?.value ?? null, pos: token.pos };
      }
      this.rejectCloseParen(token);
      throw new KotobunaError(`「${token.surface}」の前に値が必要です`, token.pos);
    }
  }

  private endedTooEarly(piped: Piped | null): KotobunaError {
    const last = this.tokens[this.tokens.length - 1];
    if (piped !== null && last === piped.token) {
      return new KotobunaError(
        `「${last.surface}」のあとに、答えをどうするのかが必要です（例：「a」に「b」を足して表示）`,
        last.pos,
      );
    }
    return new KotobunaError(`「${last.surface}」のあとに、何をするか（「表示」など）が必要です`, last.pos);
  }

  private nothingToDo(value: Expr, pending: Argument[], piped: Piped | null): KotobunaError {
    const isCalc = value.kind === "binary" || value.kind === "negate";
    if (isCalc && pending.length === 0 && piped === null) {
      return new KotobunaError(
        "計算した答えをどうするのかが書かれていません（例：「「a」＋「b」を表示」、「「a」を「a」＋「b」にする」）",
        value.pos,
      );
    }
    return new KotobunaError("値のあとに「を」などの助詞が必要です", value.pos);
  }

  // 「名前」を値にする
  private finishAssignment(
    pending: Argument[],
    piped: Piped | null,
    value: Expr,
    suru: Token,
  ): AssignStatement {
    this.expectEnd("「にする」のあとには何も書けません");
    if (piped !== null) {
      throw new KotobunaError(`「${piped.token.surface}」の答えを「にする」で使うことはできません`, suru.pos);
    }
    const target = pending.length === 1 && pending[0].particle === "を" ? pending[0].value : null;
    if (target === null) {
      throw new KotobunaError("何を書き換えるのかがありません（例：「個数」を５にする）", suru.pos);
    }
    if (target.kind !== "name") {
      throw new KotobunaError("書き換えられるのは「」で囲んだ変数だけです", target.pos);
    }
    return { kind: "assign", name: target.name, namePos: target.pos, value };
  }

  // 「「合計」に５を足す」のように、行が計算の言葉で終わったときは、変数を書き換える
  private finishRewrite(verb: CalcVerb, token: Token, pending: Argument[], piped: Piped | null): AssignStatement {
    const { value, pattern } = this.applyCalcVerb(verb, token, pending, piped);
    if (!pattern.rewrites) {
      const left = describe(value.left);
      const right = describe(value.right);
      throw new KotobunaError(
        `${left}と${right}のどちらを書き換えるのかがわかりません。「${left}に${right}を${verb.name}」のように書いてください`,
        token.pos,
      );
    }
    const target = value.left;
    if (target.kind !== "name") {
      throw new KotobunaError("書き換えられるのは「」で囲んだ変数だけです", target.pos);
    }
    return { kind: "assign", name: target.name, namePos: target.pos, value };
  }

  // 計算の言葉に、前に書いた「値＋助詞」と、「〜して」で渡された答えを当てはめる
  private applyCalcVerb(
    verb: CalcVerb,
    token: Token,
    pending: Argument[],
    piped: Piped | null,
  ): { value: BinaryExpr; pattern: CalcPattern } {
    rejectDuplicates(pending);
    if (pending.length > 0 && isBareCalc(pending[0].value)) {
      throw new KotobunaError(AMBIGUOUS_ORDER, pending[0].value.pos);
    }

    // どの形も値は二つなので、書かれていない数だけ場所が空いている
    const given = pending.map((arg) => arg.particle);
    const empty = 2 - given.length;
    const candidates = verb.patterns.filter((p) => given.every((g) => g === p.left || g === p.right));
    const fits = empty === (piped === null ? 0 : 1) ? candidates : [];
    if (fits.length === 0) {
      if (piped !== null && candidates.length > 0 && empty > 1) {
        throw new KotobunaError(
          `「${piped.token.surface}」の答えを「${token.surface}」のどこに入れるのか、二通りに取れます`,
          token.pos,
        );
      }
      throw new KotobunaError(`「${token.surface}」の使い方が違います（例：${verb.example}）`, token.pos);
    }

    // 書き換えられる形があれば、そちらを使う
    const pattern = fits.find((p) => p.rewrites) ?? fits[0];
    const slot = (particle: string): Expr => {
      const arg = pending.find((a) => a.particle === particle);
      if (arg !== undefined) {
        return arg.value;
      }
      if (piped === null) {
        throw new Error("空いている場所がないはず");
      }
      return piped.value;
    };
    const left = slot(pattern.left);
    const right = slot(pattern.right);
    const first = pending[0]?.value ?? left;
    return {
      value: { kind: "binary", op: verb.op, left, right, pos: first.pos, opPos: token.pos, grouped: true },
      pattern,
    };
  }

  // 「値＋助詞」が続いて、最後に値で終わる。変数を作るときの値と、かっこの中で使う
  private parseValuePhrase(openParen: Token | null = null): Expr {
    const pending: Argument[] = [];
    while (true) {
      const token = this.peek();
      if (token !== undefined && token.kind === "grammar" && (CALC_VERBS.has(token.text) || TE_FORMS.has(token.text))) {
        throw new KotobunaError(
          `ここでは「${token.surface}」は使えません。値にしたいときは「「a」と「b」の和」のような書き方を使ってください`,
          token.pos,
        );
      }
      const value = this.parseValue(pending);
      const next = this.peek();
      if (next === undefined || next.kind !== "grammar" || !PARTICLES.has(next.text)) {
        if (pending.length > 0) {
          const unused = pending[pending.length - 1];
          throw new KotobunaError(`「${unused.particle}」をつけた値の使い道がありません`, unused.pos);
        }
        return value;
      }
      this.index++;
      pending.push({ particle: next.text, value, pos: next.pos });

      // かっこの中で続きが読めないときは、かっこを閉じ忘れたと考える
      const after = this.peek();
      if (openParen !== null && !this.atValueStart() && (after === undefined || !isSymbol(after, ")"))) {
        throw new KotobunaError("「（」が「）」で閉じられていません", openParen.pos);
      }
    }
  }

  // 値を一つ読む。「割った余り」や「和」のときは、前に書いた「値＋助詞」から値を作る
  private parseValue(pending: Argument[]): Expr {
    const token = this.peek();
    if (token !== undefined && isNounStart(token)) {
      return this.parseExpr(this.parseNoun(pending));
    }
    return this.parseExpr();
  }

  private parseNoun(pending: Argument[]): Expr {
    const token = this.next();
    const noun = this.readNoun(token);

    // 前に書いた「値＋助詞」のうち、後ろのものから使う
    const taken = new Map<string, Argument>();
    while (taken.size < 2 && pending.length > 0) {
      const last = pending[pending.length - 1];
      if ((last.particle !== noun.left && last.particle !== noun.right) || taken.has(last.particle)) {
        break;
      }
      taken.set(last.particle, last);
      pending.pop();
    }
    const left = taken.get(noun.left);
    const right = taken.get(noun.right);
    if (left === undefined || right === undefined) {
      throw new KotobunaError(`「${noun.name}」の使い方が違います（例：${noun.example}）`, token.pos);
    }

    const first = left.pos.column < right.pos.column ? left : right;
    if (isBareCalc(first.value)) {
      throw new KotobunaError(AMBIGUOUS_ORDER, first.value.pos);
    }
    return {
      kind: "binary",
      op: noun.op,
      left: left.value,
      right: right.value,
      pos: first.value.pos,
      opPos: token.pos,
      grouped: true,
    };
  }

  // 「割った余り」「割ったときの余り」「割った商」「和」「積」
  private readNoun(token: Token): CalcNoun {
    if (token.text === "和") {
      return SUM;
    }
    if (token.text === "積") {
      return PRODUCT;
    }
    if (token.kind === "grammar" && token.text === "わった") {
      if (isGrammar(this.peek(), "とき")) {
        this.index++;
        if (!isGrammar(this.peek(), "の")) {
          throw new KotobunaError("「とき」のあとに「の」が必要です", this.tokens[this.index - 1].pos);
        }
        this.index++;
      }
      const head = this.peek();
      if (head !== undefined && (isGrammar(head, "あまり") || (head.kind === "word" && head.text === "商"))) {
        this.index++;
        return head.text === "商" ? QUOTIENT : REMAINDER;
      }
      throw new KotobunaError(`「${token.surface}」のあとに「余り」か「商」が必要です`, token.pos);
    }
    // 「余り」「商」だけを書いたとき
    const noun = token.text === "商" ? QUOTIENT : REMAINDER;
    throw new KotobunaError(`「${token.surface}」は「${noun.example}」のように使います`, token.pos);
  }

  // 式は算数と同じ順番で読む。× ÷ ％ が ＋ － より先、かっこの中がいちばん先
  // first があるときは、それを最初の値として続きを読む
  private parseExpr(first: Expr | null = null): Expr {
    return this.parseBinary(["+", "-"], first, (f) =>
      this.parseBinary(["×", "÷", "%"], f, (g) => this.parseUnary(g)),
    );
  }

  private parseBinary(
    operators: BinaryOperator[],
    first: Expr | null,
    parseOperand: (first: Expr | null) => Expr,
  ): Expr {
    let left = parseOperand(first);
    let op = this.matchSymbol(operators);
    while (op !== null) {
      const right = parseOperand(null);
      left = {
        kind: "binary",
        op: op.text as BinaryOperator,
        left,
        right,
        pos: left.pos,
        opPos: op.pos,
        grouped: false,
      };
      op = this.matchSymbol(operators);
    }
    return left;
  }

  private parseUnary(first: Expr | null): Expr {
    if (first !== null) {
      return first;
    }
    const minus = this.matchSymbol(["-"]);
    if (minus === null) {
      return this.parsePrimary();
    }
    return { kind: "negate", operand: this.parseUnary(null), pos: minus.pos, grouped: false };
  }

  private parsePrimary(): Expr {
    const token = this.peek();
    if (token === undefined || !isPrimaryStart(token)) {
      const previous = this.tokens[this.index - 1];
      throw new KotobunaError(`「${previous.surface}」のあとに値が必要です`, (token ?? previous).pos);
    }
    this.index++;

    switch (token.kind) {
      case "word":
        return { kind: "input", pos: token.pos };
      case "string":
        return { kind: "string", value: token.text, pos: token.pos };
      case "number":
        return { kind: "number", text: token.text, value: BigInt(token.text), pos: token.pos };
      case "name":
        return { kind: "name", name: token.text, pos: token.pos };
    }

    // かっこ
    const inner = this.parseValuePhrase(token);
    if (this.matchSymbol([")"]) === null) {
      throw new KotobunaError("「（」が「）」で閉じられていません", token.pos);
    }
    return inner.kind === "binary" || inner.kind === "negate" ? { ...inner, grouped: true } : inner;
  }

  private peek(): Token | undefined {
    return this.tokens.at(this.index);
  }

  // 次のトークンがあるとわかっているときだけ使う
  private next(): Token {
    const token = this.tokens[this.index];
    this.index++;
    return token;
  }

  private atValueStart(): boolean {
    const token = this.peek();
    return token !== undefined && (isPrimaryStart(token) || isSymbol(token, "-") || isNounStart(token));
  }

  private matchSymbol(symbols: string[]): Token | null {
    const token = this.peek();
    if (token === undefined || token.kind !== "symbol" || !symbols.includes(token.text)) {
      return null;
    }
    this.index++;
    return token;
  }

  private expectEnd(message: string): void {
    const extra = this.peek();
    if (extra !== undefined) {
      this.rejectCloseParen(extra);
      throw new KotobunaError(message, extra.pos);
    }
  }

  private rejectCloseParen(token: Token): void {
    if (isSymbol(token, ")")) {
      throw new KotobunaError("「）」に対応する「（」がありません", token.pos);
    }
  }
}

function isGrammar(token: Token | undefined, text: string): boolean {
  return token !== undefined && token.kind === "grammar" && token.text === text;
}

function isSymbol(token: Token, text: string): boolean {
  return token.kind === "symbol" && token.text === text;
}

function isPrimaryStart(token: Token): boolean {
  switch (token.kind) {
    case "string":
    case "number":
    case "name":
      return true;
    case "word":
      return token.text === "入力";
    case "symbol":
      return token.text === "(";
    default:
      return false;
  }
}

function isNounStart(token: Token): boolean {
  if (token.kind === "word") {
    return token.text === "和" || token.text === "積" || token.text === "商";
  }
  return isGrammar(token, "わった") || isGrammar(token, "あまり");
}

// （）で囲んでいない記号の計算。言葉の計算の最初の値にすると、二通りに取れる
function isBareCalc(expr: Expr): boolean {
  return (expr.kind === "binary" || expr.kind === "negate") && !expr.grouped;
}

function rejectDuplicates(args: Argument[]): void {
  const seen = new Set<string>();
  for (const arg of args) {
    if (seen.has(arg.particle)) {
      throw new KotobunaError(`「${arg.particle}」が二つあります`, arg.pos);
    }
    seen.add(arg.particle);
  }
}

// エラーメッセージで値を見せる
function describe(expr: Expr): string {
  switch (expr.kind) {
    case "name":
      return `「${expr.name}」`;
    case "number":
      return expr.text;
    default:
      return "値";
  }
}
