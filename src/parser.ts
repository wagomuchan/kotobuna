import type {
  Argument,
  AssignStatement,
  BinaryOperator,
  DeclareStatement,
  Expr,
  Program,
  Statement,
} from "./ast.ts";
import { KotobunaError } from "./error.ts";
import { tokenLabel, type Line, type Token } from "./lexer.ts";

const TYPE_NAMES = new Set(["整数", "64ビット整数", "小数", "真偽", "文字"]);
const PARTICLES = new Set(["を"]);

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

// 一行ずつ読む
class LineParser {
  private readonly tokens: Token[];
  private index = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  parseStatement(): Statement {
    const first = this.tokens[0];
    if (first.kind === "word" && TYPE_NAMES.has(first.text) && isKana(this.tokens.at(1), "の")) {
      return this.parseDeclaration();
    }
    return this.parseAction();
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
    if (!isKana(isToken, "は") || this.index + 1 >= this.tokens.length) {
      throw new KotobunaError(
        `変数を作るときは、最初の値も書いてください（例：${typeToken.text}の「${nameToken.text}」は０）`,
        isToken?.pos ?? nameToken.pos,
      );
    }
    this.index++;

    if (!this.atValueStart()) {
      throw new KotobunaError("「は」のあとに値が必要です", this.tokens[this.index].pos);
    }
    const value = this.parseExpr();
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

  // 「値＋助詞」がいくつか続いて、最後に関数の名前か「にする」が来る
  private parseAction(): Statement {
    const args: Argument[] = [];

    while (this.atValueStart()) {
      const value = this.parseExpr();
      const particle = this.peek();
      if (particle === undefined) {
        throw new KotobunaError("値のあとに「を」などの助詞が必要です", value.pos);
      }
      if (isKana(particle, "にする")) {
        this.index++;
        return this.finishAssignment(args, value, particle);
      }
      this.rejectCloseParen(particle);
      if (particle.kind !== "kana" || !PARTICLES.has(particle.text)) {
        throw new KotobunaError("ここに「を」などの助詞が必要です", particle.pos);
      }
      this.index++;
      args.push({ particle: particle.text, value, pos: particle.pos });
    }

    const verb = this.peek();
    if (verb === undefined) {
      const last = this.tokens[this.tokens.length - 1];
      throw new KotobunaError(`「${last.text}」のあとに、何をするか（「表示」など）が必要です`, last.pos);
    }
    this.rejectCloseParen(verb);
    if (verb.kind !== "word") {
      throw new KotobunaError(`「${tokenLabel(verb)}」の前に値が必要です`, verb.pos);
    }
    this.index++;
    this.expectEnd(`「${verb.text}」のあとには何も書けません`);
    return { kind: "call", name: verb.text, args, pos: verb.pos };
  }

  // 「名前」を値にする
  private finishAssignment(args: Argument[], value: Expr, suru: Token): AssignStatement {
    this.expectEnd("「にする」のあとには何も書けません");
    const target = args.length === 1 && args[0].particle === "を" ? args[0].value : null;
    if (target === null) {
      throw new KotobunaError("何を書き換えるのかがありません（例：「個数」を５にする）", suru.pos);
    }
    if (target.kind !== "name") {
      throw new KotobunaError("書き換えられるのは「」で囲んだ変数だけです", target.pos);
    }
    return { kind: "assign", name: target.name, namePos: target.pos, value };
  }

  // 式は算数と同じ順番で読む。× ÷ ％ が ＋ － より先、かっこの中がいちばん先
  private parseExpr(): Expr {
    return this.parseBinary(["+", "-"], () => this.parseBinary(["×", "÷", "%"], () => this.parseUnary()));
  }

  private parseBinary(operators: BinaryOperator[], parseOperand: () => Expr): Expr {
    let left = parseOperand();
    let op = this.matchSymbol(operators);
    while (op !== null) {
      const right = parseOperand();
      left = { kind: "binary", op: op.text as BinaryOperator, left, right, pos: left.pos, opPos: op.pos };
      op = this.matchSymbol(operators);
    }
    return left;
  }

  private parseUnary(): Expr {
    const minus = this.matchSymbol(["-"]);
    if (minus === null) {
      return this.parsePrimary();
    }
    return { kind: "negate", operand: this.parseUnary(), pos: minus.pos };
  }

  private parsePrimary(): Expr {
    const token = this.peek();
    if (token === undefined || !isValueStart(token) || isSymbol(token, "-")) {
      const previous = this.tokens[this.index - 1];
      throw new KotobunaError(`「${tokenLabel(previous)}」のあとに値が必要です`, (token ?? previous).pos);
    }
    this.index++;

    switch (token.kind) {
      case "string":
        return { kind: "string", value: token.text, pos: token.pos };
      case "number":
        return { kind: "number", text: token.text, value: BigInt(token.text), pos: token.pos };
      case "name":
        return { kind: "name", name: token.text, pos: token.pos };
    }

    // かっこ
    const inner = this.parseExpr();
    if (this.matchSymbol([")"]) === null) {
      throw new KotobunaError("「（」が「）」で閉じられていません", token.pos);
    }
    return inner;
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
    return token !== undefined && isValueStart(token);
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

function isKana(token: Token | undefined, text: string): boolean {
  return token !== undefined && token.kind === "kana" && token.text === text;
}

function isSymbol(token: Token, text: string): boolean {
  return token.kind === "symbol" && token.text === text;
}

function isValueStart(token: Token): boolean {
  switch (token.kind) {
    case "string":
    case "number":
    case "name":
      return true;
    case "symbol":
      return token.text === "(" || token.text === "-";
    default:
      return false;
  }
}
