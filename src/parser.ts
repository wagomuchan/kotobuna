import type {
  Argument,
  ArrayDeclareStatement,
  AssignStatement,
  BinaryExpr,
  BinaryOperator,
  CompareExpr,
  CompareOperator,
  DeclareStatement,
  Expr,
  ForStatement,
  FunctionDefinition,
  FunctionParam,
  Gathered,
  IfBranch,
  IfStatement,
  IndexExpr,
  LogicOperator,
  NameRef,
  Program,
  RepeatStatement,
  SearchExpr,
  ReturnStatement,
  SortStatement,
  Statement,
} from "./ast.ts";
import { KotobunaError, type Position } from "./error.ts";
import type { Line, Token } from "./lexer.ts";
import {
  ANSWER_FORMS,
  CALC_VERBS,
  COMPARE_WORDS,
  PRODUCT,
  QUOTIENT,
  REMAINDER,
  SUM,
  TE_FORMS,
  type CalcNoun,
  type CalcPattern,
  type CalcVerb,
  type CompareWord,
} from "./words.ts";

const TYPE_NAMES = new Set(["整数", "64ビット整数", "小数", "真偽", "文字列"]);
const PARTICLES = new Set(["を", "に", "と", "から", "で", "の", "が", "より"]);
const COMPARE_SYMBOLS = new Set<string>(["=", "≠", "<", ">", "≤", "≥"]);

const AMBIGUOUS_ORDER =
  "記号の計算と言葉の計算のどちらを先にするか、二通りに取れます。先に計算したいほうを（）で囲んでください";
const CONTINUE_WORDS = new Set(["飛ばす", "次へ", "続ける"]);
const PARAM_PARTICLES = new Set(["を", "に", "と", "から", "で", "まで", "より"]);
const FUNCTION_USAGE =
  "関数を作るときは「整数の「x」を二乗して整数を返すとは」か「整数の「N」を順番表示するとは」のように書いてください";

// 関数の名前と、引数の助詞。「５を二乗した答え」で、前に書いた値のどれが引数かを決めるのに使う
type Signatures = Map<string, Set<string>>;
const FOR_USAGE = "数えながら繰り返すときは「整数の「i」を１から「N」まで繰り返す」のように書いてください";

const AMBIGUOUS_LOGIC =
  "「かつ」と「または」のどちらを先にまとめるか、二通りに取れます。先にまとめたいほうを（）で囲んでください";

export function parse(lines: Line[]): Program {
  const reader = new BlockReader(lines, readSignatures(lines));
  const statements = reader.parseBlock(0);
  return { functions: reader.functions, statements };
}

// 関数は定義の前でも呼べるので、先に定義の行だけを読んでおく
function readSignatures(lines: Line[]): Signatures {
  // 最初から用意された「変換」も、関数と同じ形で呼ぶ（「〜を整数に変換した答え」）
  const signatures: Signatures = new Map([["変換", new Set(["を", "に"])]]);
  for (const line of lines) {
    if (line.indent === 0 && isFunctionHeader(line)) {
      const header = new LineParser(line.tokens, signatures).parseFunctionHeader();
      signatures.set(header.name, new Set(header.params.map((param) => param.particle)));
    }
  }
  return signatures;
}

function isFunctionHeader(line: Line): boolean {
  return isGrammar(line.tokens[line.tokens.length - 1], "とは");
}

// 字下げを見て、行をまとまりに分けて読む
class BlockReader {
  private readonly lines: Line[];
  private readonly signatures: Signatures;
  private index = 0;
  readonly functions: FunctionDefinition[] = [];

  constructor(lines: Line[], signatures: Signatures) {
    this.lines = lines;
    this.signatures = signatures;
  }

  parseBlock(indent: number): Statement[] {
    const statements: Statement[] = [];
    while (this.index < this.lines.length) {
      const line = this.lines[this.index];
      if (line.indent < indent) {
        break;
      }
      if (line.indent > indent) {
        throw new KotobunaError("ここで字下げはできません", { line: line.lineNumber, column: 1 });
      }
      if (isFunctionHeader(line)) {
        this.parseFunction(line, indent, statements.length);
      } else {
        statements.push(this.parseStatement(line, indent));
      }
    }
    return statements;
  }

  // 関数の定義。いちばん外でだけ作れる
  private parseFunction(line: Line, indent: number, order: number): void {
    if (indent > 0) {
      throw new KotobunaError("関数は、いちばん外（字下げしていないところ）でだけ作れます", line.tokens[0].pos);
    }
    const header = this.lineParser(line.tokens).parseFunctionHeader();
    this.index++;
    const toha = line.tokens[line.tokens.length - 1];
    this.functions.push({ ...header, body: this.parseBody(indent, toha), order });
  }

  private lineParser(tokens: Token[], start = 0): LineParser {
    return new LineParser(tokens, this.signatures, start);
  }

  private parseStatement(line: Line, indent: number): Statement {
    const first = line.tokens[0];
    const last = line.tokens[line.tokens.length - 1];
    if (isGrammar(first, "もし")) {
      return this.parseIf(line, indent);
    }
    if (isGrammar(first, "違えば")) {
      throw new KotobunaError(`「${first.surface}」の前に、同じ深さの「もし」がありません`, first.pos);
    }
    if (isGrammar(last, "繰り返す")) {
      const header = this.lineParser(line.tokens).parseLoopHeader();
      this.index++;
      return { ...header, body: this.parseBody(indent, last) };
    }
    if (isWord(last, "間")) {
      const condition = this.lineParser(line.tokens).parseWhileHeader();
      this.index++;
      return { kind: "while", condition, body: this.parseBody(indent, last), pos: first.pos };
    }
    this.index++;
    return this.lineParser(line.tokens).parseStatement();
  }

  // もし〜なら／違えばもし〜なら／違えば
  private parseIf(line: Line, indent: number): IfStatement {
    const branches: IfBranch[] = [this.parseBranch(line, 1, indent)];
    let elseBody: Statement[] | null = null;

    while (this.index < this.lines.length) {
      const next = this.lines[this.index];
      const head = next.tokens[0];
      if (next.indent !== indent || !isGrammar(head, "違えば")) {
        break;
      }
      const second = next.tokens.at(1);
      if (second === undefined) {
        this.index++;
        elseBody = this.parseBody(indent, head);
        break;
      }
      if (!isGrammar(second, "もし")) {
        throw new KotobunaError(
          `「${head.surface}」のあとには「もし」しか書けません。中身は次の行に、字下げして書いてください`,
          second.pos,
        );
      }
      branches.push(this.parseBranch(next, 2, indent));
    }
    return { kind: "if", branches, elseBody };
  }

  // start は条件が始まるトークンの位置。その前のトークンが「もし」
  private parseBranch(line: Line, start: number, indent: number): IfBranch {
    const head = line.tokens[start - 1];
    const condition = this.lineParser(line.tokens, start).parseIfCondition(head);
    this.index++;
    return { condition, body: this.parseBody(indent, head), pos: head.pos };
  }

  // 「もし〜なら」「違えば」のあとの、字下げした中身
  private parseBody(indent: number, head: Token): Statement[] {
    const next = this.lines.at(this.index);
    if (next === undefined || next.indent <= indent) {
      throw new KotobunaError(`「${head.surface}」のあとに、字下げした中身が必要です`, head.pos);
    }
    return this.parseBlock(indent + 1);
  }
}

// 「小さい順に」「大きい順に」
interface SortOrder {
  descending: boolean;
}

// 「〜して」で次に渡す答え
interface Piped {
  value: Expr;
  token: Token;
}

// 一行の中を読む
class LineParser {
  private readonly tokens: Token[];
  private readonly signatures: Signatures;
  private index: number;
  private readonly openParens: Token[] = []; // 今読んでいるかっこ
  // 「〜の和」「〜した答え」のように、言葉の計算でひとまとまりになった値（かっこで囲んだものは入れない）
  private readonly wordCalcs = new WeakSet<Expr>();

  constructor(tokens: Token[], signatures: Signatures, start = 0) {
    this.tokens = tokens;
    this.signatures = signatures;
    this.index = start;
  }

  parseStatement(): Statement {
    const first = this.tokens[0];
    if (first.kind === "word" && TYPE_NAMES.has(first.text) && isGrammar(this.tokens.at(1), "の")) {
      return this.parseDeclaration();
    }
    if (this.isArrayDeclaration()) {
      return this.parseArrayDeclaration();
    }
    if (isGrammar(first, "終わる")) {
      this.index++;
      this.expectEnd(`「${first.surface}」のあとには何も書けません`);
      return { kind: "return", value: null, word: first.surface, pos: first.pos };
    }
    if (isGrammar(first, "抜ける") || (first.kind === "grammar" && CONTINUE_WORDS.has(first.text))) {
      this.index++;
      this.expectEnd(`「${first.surface}」のあとには何も書けません`);
      const kind = first.text === "抜ける" ? "break" : "continue";
      return { kind, word: first.surface, pos: first.pos };
    }
    return this.parseSentence();
  }

  // 「型の「名前」＋助詞」が並んで、関数の名前、「して〇〇を返すとは」か「するとは」
  parseFunctionHeader(): Omit<FunctionDefinition, "body" | "order"> {
    const params: FunctionParam[] = [];
    while (this.atTypeAndNo()) {
      const typeToken = this.next();
      this.next(); // 「の」
      let array = false;
      if (isWord(this.peek(), "配列") && isGrammar(this.tokens.at(this.index + 1), "の")) {
        array = true;
        this.index += 2;
      }
      const nameToken = this.peek();
      if (nameToken === undefined || nameToken.kind !== "name") {
        throw new KotobunaError(FUNCTION_USAGE, (nameToken ?? typeToken).pos);
      }
      this.index++;
      const particle = this.peek();
      if (particle === undefined || particle.kind !== "grammar" || !PARAM_PARTICLES.has(particle.text)) {
        throw new KotobunaError(
          `引数の「${nameToken.text}」のあとに、を・に・と・から・で・まで・より のどれかの助詞が必要です`,
          (particle ?? nameToken).pos,
        );
      }
      if (params.some((param) => param.particle === particle.text)) {
        throw new KotobunaError(`引数の助詞「${particle.text}」が二つあります。一つの関数では、同じ助詞は一度しか使えません`, particle.pos);
      }
      this.index++;
      params.push({
        typeName: typeToken.text,
        typePos: typeToken.pos,
        array,
        name: nameToken.text,
        namePos: nameToken.pos,
        particle: particle.text,
        particlePos: particle.pos,
      });
    }

    const nameToken = this.peek();
    if (nameToken === undefined || nameToken.kind !== "word") {
      throw new KotobunaError(FUNCTION_USAGE, (nameToken ?? this.tokens[0]).pos);
    }
    this.index++;

    let returnType: FunctionDefinition["returnType"] = null;
    if (isGrammar(this.peek(), "して")) {
      this.index++;
      const typeToken = this.peek();
      if (typeToken === undefined || typeToken.kind !== "word" || !TYPE_NAMES.has(typeToken.text)) {
        throw new KotobunaError("「して」のあとに、返す値の型が必要です（例：〜して整数を返すとは）", (typeToken ?? nameToken).pos);
      }
      this.index++;
      if (isGrammar(this.peek(), "の") && isWord(this.tokens.at(this.index + 1), "配列")) {
        throw new KotobunaError("配列を返す関数は、まだ作れません", typeToken.pos);
      }
      this.expectGrammar("を", FUNCTION_USAGE);
      this.expectGrammar("返す", FUNCTION_USAGE);
      returnType = { typeName: typeToken.text, pos: typeToken.pos };
    } else {
      this.expectGrammar("する", FUNCTION_USAGE);
    }
    this.expectGrammar("とは", FUNCTION_USAGE);
    return { name: nameToken.text, namePos: nameToken.pos, params, returnType };
  }

  private atTypeAndNo(): boolean {
    const token = this.peek();
    return token !== undefined && token.kind === "word" && TYPE_NAMES.has(token.text) && isGrammar(this.tokens.at(this.index + 1), "の");
  }

  // 「５回繰り返す」か「整数の「i」を１から「N」まで繰り返す」
  parseLoopHeader(): Omit<RepeatStatement, "body"> | Omit<ForStatement, "body"> {
    const first = this.tokens[0];
    if (first.kind === "word" && TYPE_NAMES.has(first.text) && isGrammar(this.tokens.at(1), "の")) {
      return this.parseForHeader();
    }
    if (!this.atValueStart()) {
      throw new KotobunaError("繰り返す回数が必要です（例：５回繰り返す）", first.pos);
    }
    const count = this.parseValuePhrase();
    const counter = this.peek();
    if (!isGrammar(counter, "回")) {
      throw new KotobunaError("繰り返す回数のあとに「回」が必要です（例：５回繰り返す）", (counter ?? first).pos);
    }
    this.index++;
    this.expectLoopEnd("回数を決めて繰り返すときは「５回繰り返す」のように書いてください");
    return { kind: "repeat", count };
  }

  // 型の「名前」を A から B まで〇ずつ増やしながら繰り返す
  private parseForHeader(): Omit<ForStatement, "body"> {
    const typeToken = this.next();
    this.next(); // 「の」
    const nameToken = this.peek();
    if (nameToken === undefined || nameToken.kind !== "name") {
      throw new KotobunaError(FOR_USAGE, (nameToken ?? typeToken).pos);
    }
    this.index++;
    this.expectGrammar("を", FOR_USAGE);
    const from = this.parseBound();
    this.expectGrammar("から", FOR_USAGE);
    const to = this.parseBound();
    this.expectGrammar("まで", FOR_USAGE);

    let step: Expr | null = null;
    if (this.atValueStart()) {
      step = this.parseExpr();
      this.expectGrammar("ずつ", FOR_USAGE);
    }
    let down = false;
    const direction = this.peek();
    if (isGrammar(direction, "増やしながら") || isGrammar(direction, "減らしながら")) {
      down = direction?.text === "減らしながら";
      this.index++;
    }
    this.expectLoopEnd(FOR_USAGE);
    return {
      kind: "for",
      typeName: typeToken.text,
      typePos: typeToken.pos,
      name: nameToken.text,
      namePos: nameToken.pos,
      from,
      to,
      step,
      down,
    };
  }

  // 始めの数と終わりの数
  private parseBound(): Expr {
    if (!this.atValueStart()) {
      throw new KotobunaError(FOR_USAGE, (this.peek() ?? this.tokens[this.tokens.length - 1]).pos);
    }
    return this.parseExpr();
  }

  // 条件と、「間」か「の間」
  parseWhileHeader(): Expr {
    const condition = this.parseCondition();
    if (isGrammar(this.peek(), "の")) {
      this.index++;
    }
    const aida = this.peek();
    if (!isWord(aida, "間")) {
      this.rejectCloseParen(aida ?? this.tokens[this.tokens.length - 1]);
      throw new KotobunaError("条件のあとに「間」が必要です", (aida ?? this.tokens[this.tokens.length - 1]).pos);
    }
    this.index++;
    this.expectEnd("「間」のあとには何も書けません。中身は次の行に、字下げして書いてください");
    return condition;
  }

  private expectGrammar(text: string, message: string): void {
    const token = this.peek();
    if (!isGrammar(token, text)) {
      throw new KotobunaError(message, (token ?? this.tokens[this.tokens.length - 1]).pos);
    }
    this.index++;
  }

  // 行の終わりの「繰り返す」
  private expectLoopEnd(message: string): void {
    const token = this.peek();
    if (!isGrammar(token, "繰り返す") || this.index + 1 !== this.tokens.length) {
      throw new KotobunaError(message, (token ?? this.tokens[this.tokens.length - 1]).pos);
    }
    this.index++;
  }

  // 「もし」のあとの、条件と「なら」
  parseIfCondition(head: Token): Expr {
    if (this.peek() === undefined || isGrammar(this.peek(), "なら")) {
      throw new KotobunaError(`「${head.surface}」のあとに条件が必要です`, head.pos);
    }
    const condition = this.parseCondition();
    const nara = this.peek();
    if (nara === undefined) {
      const last = this.tokens[this.tokens.length - 1];
      throw new KotobunaError("条件のあとに「なら」が必要です", last.pos);
    }
    if (!isGrammar(nara, "なら")) {
      this.rejectCloseParen(nara);
      throw new KotobunaError("条件のあとに「なら」が必要です", nara.pos);
    }
    this.index++;
    this.expectEnd("「なら」のあとには何も書けません。中身は次の行に、字下げして書いてください");
    return condition;
  }

  // 「〇個の型の「名前」」の形か。「個」の前は式だけで、後ろに「の 型 の 「名前」」が続く
  private isArrayDeclaration(): boolean {
    let depth = 0;
    for (let i = 0; i < this.tokens.length; i++) {
      const token = this.tokens[i];
      if (depth === 0 && isGrammar(token, "個")) {
        const [no1, type, no2, name] = this.tokens.slice(i + 1, i + 5);
        return (
          i > 0 &&
          isGrammar(no1, "の") &&
          type?.kind === "word" &&
          TYPE_NAMES.has(type.text) &&
          isGrammar(no2, "の") &&
          name?.kind === "name"
        );
      }
      if (isSymbol(token, "(")) {
        depth++;
      } else if (isSymbol(token, ")")) {
        depth--;
      } else if (depth === 0 && !isExpressionToken(token)) {
        return false;
      }
    }
    return false;
  }

  // 〇個の型の「名前」（は値）
  private parseArrayDeclaration(): ArrayDeclareStatement {
    const size = this.parseExpr();
    this.next(); // 「個」
    this.next(); // 「の」
    const typeToken = this.next();
    this.next(); // 「の」
    const nameToken = this.next();

    let value: Expr | null = null;
    if (isGrammar(this.peek(), "は")) {
      this.index++;
      if (!this.atValueStart()) {
        throw new KotobunaError("「は」のあとに値が必要です", (this.peek() ?? this.tokens[this.index - 1]).pos);
      }
      value = this.parseValuePhrase();
    }
    this.expectEnd("配列を作るときは「５個の整数の「A」」か「５個の整数の「A」は０」のように書いてください");
    return {
      kind: "declareArray",
      size,
      typeName: typeToken.text,
      typePos: typeToken.pos,
      name: nameToken.text,
      namePos: nameToken.pos,
      value,
    };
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
    // 真偽の変数には、比べる式もそのまま書ける（「真偽の「合格」は「点数」≧６０」）
    const value = typeToken.text === "真偽" ? this.parseCondition() : this.parseValuePhrase();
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
    let sortOrder: SortOrder | null = null;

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
        if (isGrammar(next, "増やす") || isGrammar(next, "減らす")) {
          pending.push({ particle: "", value, pos: value.pos });
          continue;
        }
        if (isSymbol(next, "=")) {
          throw new KotobunaError(
            "値を入れるときは「「a」を１にする」のように書きます（＝ は「等しい」の意味です）",
            next.pos,
          );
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
      if (this.atSortOrder(token)) {
        sortOrder = { descending: isGrammar(token, "大きい") };
        this.index += 2; // 「順」「に」
        continue;
      }
      if (isGrammar(token, "並べる")) {
        this.expectEnd(`「${token.surface}」のあとには何も書けません`);
        return finishSort(pending, piped, sortOrder, token);
      }
      if (isGrammar(token, "並べて")) {
        throw new KotobunaError(
          `「${token.surface}」は使えません。「「A」を小さい順に並べる」で並べてから使ってください`,
          token.pos,
        );
      }
      const teBase = TE_FORMS.get(grammarText(token));
      const verb = CALC_VERBS.get(teBase ?? grammarText(token));
      if (verb !== undefined && teBase !== undefined) {
        piped = { value: this.applyCalcVerb(verb, token, pending, piped).value, token };
        pending = [];
        continue;
      }
      if (verb !== undefined) {
        this.expectEnd(`「${token.surface}」のあとには何も書けません`);
        return this.finishRewrite(verb, token, pending, piped);
      }
      if (compareWordOf(token) !== undefined) {
        throw new KotobunaError(
          `「${token.surface}」は「もし」の条件の中で使います（例：もし「a」が０より大きいなら）`,
          token.pos,
        );
      }
      if (isGrammar(token, "返す")) {
        this.expectEnd(`「${token.surface}」のあとには何も書けません`);
        return finishReturn(pending, piped, token);
      }
      if (token.kind === "word") {
        if (isGrammar(this.peek(), "して")) {
          this.index++;
          piped = { value: { kind: "call", name: token.text, args: pending, piped: piped?.value ?? null, pos: token.pos }, token };
          pending = [];
          continue;
        }
        if (isGrammar(this.peek(), "する")) {
          this.index++;
        }
        this.expectEnd(`「${token.surface}」のあとには何も書けません`);
        return { kind: "call", name: token.text, args: pending, piped: piped?.value ?? null, pos: token.pos };
      }
      this.rejectCloseParen(token);
      throw new KotobunaError(`「${token.surface}」の前に値が必要です`, token.pos);
    }
  }

  // 「小さい順に」「大きい順に」。token はもう読んだ「小さい」「大きい」
  private atSortOrder(token: Token): boolean {
    return (
      (isGrammar(token, "小さい") || isGrammar(token, "大きい")) &&
      isWord(this.peek(), "順") &&
      isGrammar(this.tokens.at(this.index + 1), "に")
    );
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
    return { kind: "assign", target: asTarget(target), value };
  }

  // 「「合計」に５を足す」のように、行が計算の言葉で終わったときは、変数を書き換える
  private finishRewrite(verb: CalcVerb, token: Token, pending: Argument[], piped: Piped | null): AssignStatement {
    const { value, pattern } = this.applyCalcVerb(verb, token, pending, piped);
    if (!pattern.rewrites && pending.length > 2) {
      const names = pending.map((arg) => describe(arg.value));
      throw new KotobunaError(
        `${names.join("と")}のどれを書き換えるのかがわかりません。書き換えるときは、「${names[0]}に${names[1]}を${verb.name}」のように一つずつ書いてください`,
        token.pos,
      );
    }
    if (!pattern.rewrites) {
      const left = describe(value.left);
      const right = describe(value.right);
      throw new KotobunaError(
        `${left}と${right}のどちらを書き換えるのかがわかりません。「${left}に${right}を${verb.name}」のように書いてください`,
        token.pos,
      );
    }
    return { kind: "assign", target: asTarget(value.left), value };
  }

  // 計算の言葉に、前に書いた「値＋助詞」と、「〜して」で渡された答えを当てはめる
  private applyCalcVerb(
    verb: CalcVerb,
    token: Token,
    pending: Argument[],
    piped: Piped | null,
  ): { value: BinaryExpr; pattern: CalcPattern } {
    if (pending.length > 0 && isBareCalc(pending[0].value)) {
      throw new KotobunaError(AMBIGUOUS_ORDER, pending[0].value.pos);
    }
    const joined = joinRepeated(verb, token, pending);
    const candidates = verb.patterns.map((p): [string, string] => [p.left, p.right]);
    const index = this.choosePattern(candidates, token, joined, piped, verb.example);
    const pattern = verb.patterns[index];
    const [left, right] = fillSlots(candidates[index], joined, piped);
    return {
      value: { kind: "binary", op: verb.op, left, right, pos: firstPos(pending, left), opPos: token.pos, grouped: true },
      pattern,
    };
  }

  // 書かれている助詞と「〜して」の答えに合う形を選んで、その番号を返す
  // 書き換えられる形が先に並んでいるので、合う形が二つあれば先のほうを使う
  private choosePattern(
    patterns: [string, string][],
    token: Token,
    pending: Argument[],
    piped: Piped | null,
    example: string,
  ): number {
    const given = pending.map((arg) => arg.particle);
    const index = patterns.findIndex(([left, right]) => given.every((g) => g === left || g === right));
    if (index !== -1) {
      rejectDuplicates(pending);
    }
    const empty = 2 - given.length; // どの形も値は二つなので、書かれていない数だけ場所が空いている
    if (index === -1 || empty !== (piped === null ? 0 : 1)) {
      if (piped !== null && index !== -1 && empty > 1) {
        throw new KotobunaError(
          `「${piped.token.surface}」の答えを「${token.surface}」のどこに入れるのか、二通りに取れます`,
          token.pos,
        );
      }
      const gathered = pending.map((arg) => gatheredIn(arg.value)).find((g) => g !== undefined);
      if (gathered !== undefined) {
        throw new KotobunaError(
          `「${gathered.word}」が、前に「と」で並んだ値を全部使ったので、「${token.surface}」に渡す値が合いません。` +
            `「${gathered.word}」にする値だけを（）で囲んでください（例：「”答え：”と（${gathered.example}）をつなげて表示」）`,
          token.pos,
        );
      }
      throw new KotobunaError(`「${token.surface}」の使い方が違います（例：${example}）`, token.pos);
    }
    return index;
  }

  // 条件。「かつ」「または」でつながっていてもよい
  private parseCondition(): Expr {
    let left = this.parseConditionAtom();
    let first: LogicOperator | null = null;

    while (true) {
      const token = this.peek();
      const op = logicOperatorOf(token);
      if (token === undefined || op === null) {
        return left;
      }
      if (first !== null && op !== first) {
        throw new KotobunaError(AMBIGUOUS_LOGIC, token.pos);
      }
      first = op;
      this.index++;
      if (!this.atValueStart()) {
        throw this.fail(`「${token.surface}」のあとに条件が必要です`, (this.peek() ?? token).pos);
      }
      const right = this.parseConditionAtom();
      left = { kind: "logic", op, left, right, pos: left.pos, opPos: token.pos };
    }
  }

  // 比べる式を一つ読む。記号でも言葉でもよい
  private parseConditionAtom(): Expr {
    let pending: Argument[] = [];
    let piped: Piped | null = null;

    while (true) {
      const token = this.peek();
      if (token === undefined || this.atConditionEnd()) {
        throw this.conditionEndedTooEarly(token, pending, piped);
      }

      if (this.atValueStart()) {
        const value = this.parseValue(pending);
        const next = this.peek();
        if (next !== undefined && next.kind === "symbol" && COMPARE_SYMBOLS.has(next.text)) {
          if (pending.length > 0 || piped !== null) {
            throw new KotobunaError(`ここでは「${next.surface}」は使えません`, next.pos);
          }
          return this.parseSymbolCompare(value, next);
        }
        if (next === undefined || this.atConditionEnd()) {
          return this.finishCopula(value, pending, piped);
        }
        if (compareWordOf(next)?.patterns.some(([, right]) => right === "")) {
          pending.push({ particle: "", value, pos: value.pos });
          continue;
        }
        if (next.kind !== "grammar" || !PARTICLES.has(next.text)) {
          throw this.fail("ここに「が」などの助詞が必要です", next.pos);
        }
        this.index++;
        pending.push({ particle: next.text, value, pos: next.pos });
        continue;
      }

      this.index++;
      const word = compareWordOf(token);
      if (word !== undefined) {
        return this.applyCompareWord(word, token, pending, piped);
      }
      const teBase = TE_FORMS.get(grammarText(token));
      const verb = teBase === undefined ? undefined : CALC_VERBS.get(teBase);
      if (verb !== undefined) {
        piped = { value: this.applyCalcVerb(verb, token, pending, piped).value, token };
        pending = [];
        continue;
      }
      if (token.kind === "word" && isGrammar(this.peek(), "して")) {
        this.index++;
        piped = { value: { kind: "call", name: token.text, args: pending, piped: piped?.value ?? null, pos: token.pos }, token };
        pending = [];
        continue;
      }
      throw this.fail(`「${token.surface}」はここでは使えません`, token.pos);
    }
  }

  // 条件の終わり。「なら」「間」「の間」「かつ」「または」「）」か、行の終わり
  private atConditionEnd(): boolean {
    const token = this.peek();
    if (token === undefined) {
      return true;
    }
    if (isGrammar(token, "の") && isWord(this.tokens.at(this.index + 1), "間")) {
      return true;
    }
    return isGrammar(token, "なら") || isWord(token, "間") || logicOperatorOf(token) !== null || isSymbol(token, ")");
  }

  private conditionEndedTooEarly(token: Token | undefined, pending: Argument[], piped: Piped | null): KotobunaError {
    if (token === undefined && this.openParens.length > 0) {
      return this.fail("", undefined);
    }
    const last = pending.at(-1);
    if (last !== undefined) {
      return new KotobunaError(`「${last.particle}」のあとに値が必要です`, last.pos);
    }
    if (piped !== null) {
      return new KotobunaError(`「${piped.token.surface}」の答えを、どう比べるのかが必要です`, piped.token.pos);
    }
    const previous = this.tokens[this.index - 1];
    return new KotobunaError(`「${previous.surface}」のあとに値が必要です`, (token ?? previous).pos);
  }

  // 「「a」＋１＞２」のような、記号で比べる式
  private parseSymbolCompare(left: Expr, symbol: Token): CompareExpr {
    this.index++;
    const right = this.parseExpr();
    const after = this.peek();
    if (after !== undefined && after.kind === "symbol" && COMPARE_SYMBOLS.has(after.text)) {
      throw new KotobunaError(
        "比べる記号は、一つの条件に一つだけ使えます（例：１＜「x」かつ「x」＜１０）",
        after.pos,
      );
    }
    return {
      kind: "compare",
      op: symbol.text as CompareOperator,
      left,
      right,
      pos: left.pos,
      opPos: symbol.pos,
    };
  }

  // 「「N」が０なら」のように、比べる言葉を書かずに「なら」などで終わったとき
  private finishCopula(value: Expr, pending: Argument[], piped: Piped | null): Expr {
    if (pending.length === 0 && piped === null) {
      return value; // かっこで囲んだ条件か、ただの値（型チェックで調べる）
    }
    // 「が」の値か、「〜して」の答えと比べる
    let subject: Expr | null = null;
    if (pending.length === 0 && piped !== null) {
      subject = piped.value;
    } else if (pending.length === 1 && pending[0].particle === "が" && piped === null) {
      subject = pending[0].value;
    }
    if (subject === null) {
      throw new KotobunaError("比べ方がわかりません（例：もし「N」が０なら）", value.pos);
    }
    return { kind: "compare", op: "=", left: subject, right: value, pos: firstPos(pending, subject), opPos: value.pos };
  }

  private applyCompareWord(word: CompareWord, token: Token, pending: Argument[], piped: Piped | null): Expr {
    // 「が」のない「「合格」でない」は、打ち消し
    if (token.text === "でない" && pending.length === 1 && pending[0].particle === "" && piped === null) {
      return { kind: "not", operand: pending[0].value, pos: pending[0].value.pos };
    }
    const index = this.choosePattern(word.patterns, token, pending, piped, word.example);
    const [left, right] = fillSlots(word.patterns[index], pending, piped);
    return { kind: "compare", op: word.op, left, right, pos: firstPos(pending, left), opPos: token.pos };
  }

  // 「値＋助詞」が続いて、最後に値で終わる。変数を作るときの値に使う
  private parseValuePhrase(): Expr {
    const pending: Argument[] = [];
    while (true) {
      const token = this.peek();
      if (token !== undefined && token.kind === "word" && isGrammar(this.tokens.at(this.index + 1), "して")) {
        throw new KotobunaError(
          `ここでは「${token.surface}して」は使えません。値にしたいときは「〜${token.surface}した答え」の形を使ってください`,
          token.pos,
        );
      }
      if (token !== undefined && token.kind === "grammar" && (CALC_VERBS.has(token.text) || TE_FORMS.has(token.text))) {
        const verb = CALC_VERBS.get(TE_FORMS.get(token.text) ?? token.text);
        const example = verb?.answer?.example ?? SUM.example;
        throw new KotobunaError(
          `ここでは「${token.surface}」は使えません。値にしたいときは「${example}」のような書き方を使ってください`,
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
    }
  }

  // 値を一つ読む。「割った余り」や「和」のときは、前に書いた「値＋助詞」から値を作る
  private parseValue(pending: Argument[]): Expr {
    const noun = this.atNounStart() ? this.parseNoun(pending) : null;
    const value = this.parseExpr(noun);
    if (noun !== null && value === noun) {
      this.wordCalcs.add(value);
    }
    if (isGrammar(this.peek(), "の") && isWord(this.tokens.at(this.index + 1), "何番目")) {
      return this.parseExpr(this.parseSearch(value, pending));
    }
    return value;
  }

  // 「「文字」が「英字」の何番目か」。探すものは、前に「が」で書いた値
  private parseSearch(haystack: Expr, pending: Argument[]): SearchExpr {
    const word = this.tokens[this.index + 1];
    if (!isGrammar(this.tokens.at(this.index + 2), "か")) {
      throw new KotobunaError("「何番目」のあとに「か」が必要です（例：「文字」が「英字」の何番目か）", word.pos);
    }
    this.index += 3; // 「の」「何番目」「か」
    const needle = pending.at(-1);
    if (needle === undefined || needle.particle !== "が") {
      throw new KotobunaError("何を探すのかを「が」で書いてください（例：「文字」が「英字」の何番目か）", word.pos);
    }
    pending.pop();
    if (isBareCalc(needle.value)) {
      throw new KotobunaError(AMBIGUOUS_ORDER, needle.value.pos);
    }
    return { kind: "search", needle: needle.value, haystack, pos: needle.value.pos, wordPos: word.pos };
  }

  // 「割った余り」「和」「積」「割った商」と、「〜した答え」「〜した結果」「〜した値」
  private atNounStart(): boolean {
    const token = this.peek();
    if (token === undefined) {
      return false;
    }
    if (token.kind === "word" && isGrammar(this.tokens.at(this.index + 1), "した")) {
      return isAnswerWord(this.tokens.at(this.index + 2));
    }
    return isNounStart(token);
  }

  private parseNoun(pending: Argument[]): Expr {
    const token = this.next();
    if (token.kind === "word" && isGrammar(this.peek(), "した")) {
      this.index += 2; // 「した」「答え」
      return this.parseCallNoun(token, pending);
    }
    const verb = token.kind === "grammar" ? ANSWER_FORMS.get(token.text) : undefined;
    // 「割った」は「割った余り」「割った商」にもなるので、「答え」が続くときだけ
    if (verb?.answer !== undefined && (isAnswerWord(this.peek()) || !isGrammar(token, "割った"))) {
      return this.parseCalcAnswer(verb, token, pending, verb.answer.example);
    }
    const noun = this.readNoun(token);

    // 前に書いた「値＋助詞」のうち、後ろのものから使う
    const { taken, extras } = this.takeArguments(
      pending,
      (particles) => fitsPattern(noun, particles),
      (particles) => fillsPattern(noun, particles),
    );
    if (!fillsPattern(noun, taken.map((arg) => arg.particle))) {
      throw new KotobunaError(`「${noun.name}」の使い方が違います（例：${noun.example}）`, token.pos);
    }
    if (isBareCalc(taken[0].value)) {
      throw new KotobunaError(AMBIGUOUS_ORDER, taken[0].value.pos);
    }
    return foldArguments(noun.op, noun, taken, token.pos, extras, { word: noun.name, example: noun.example });
  }

  // 「「a」と「b」を足した答え」「「S」と「T」をつなげた答え」のように、計算の言葉で作る値。変数は書き換えない
  private parseCalcAnswer(verb: CalcVerb, token: Token, pending: Argument[], example: string): Expr {
    if (!isAnswerWord(this.peek())) {
      throw new KotobunaError(`「${token.surface}」のあとに「答え」が必要です（例：${example}）`, token.pos);
    }
    this.index++;
    // 前に書いた「値＋助詞」のうち、どれかの形に当てはまるものを後ろから使う
    const { taken, extras } = this.takeArguments(
      pending,
      (particles) => verb.patterns.some((p) => fitsPattern(p, particles)),
      (particles) => verb.patterns.some((p) => fillsPattern(p, particles)),
    );
    const particles = taken.map((arg) => arg.particle);
    const pattern = verb.patterns.find((p) => fillsPattern(p, particles));
    if (pattern === undefined) {
      throw new KotobunaError(`「${token.surface}答え」の使い方が違います（例：${example}）`, token.pos);
    }
    if (isBareCalc(taken[0].value)) {
      throw new KotobunaError(AMBIGUOUS_ORDER, taken[0].value.pos);
    }
    return foldArguments(verb.op, pattern, taken, token.pos, extras, { word: `${token.surface}答え`, example });
  }

  // 「和」「積」「〜した答え」に使う値を、前に書いた「値＋助詞」から後ろへ取り出す。返す値は書いた順
  // 値がそろったあとも、「と」の値はさかのぼって使う（「１と２と３の和」は 6）。
  // ただし「〜の和」のようにまとまった値のあとの「と」で区切る（「１と２の和と３と４の積」は 3 と 12）
  // extras は、値がそろったあとに取り出した値
  private takeArguments(
    pending: Argument[],
    fits: (particles: string[]) => boolean,
    filled: (particles: string[]) => boolean,
  ): { taken: Argument[]; extras: Argument[] } {
    const isBlock = (arg: Argument) => arg.particle === REPEATABLE && this.wordCalcs.has(arg.value);
    const taken: Argument[] = [];
    const extras: Argument[] = [];
    while (pending.length > 0) {
      const last = pending[pending.length - 1];
      const particles = taken.map((arg) => arg.particle);
      if (!fits([last.particle, ...particles])) {
        break;
      }
      // 値が二つそろうまでは、まとまった値も使う（「１と２の和と３の積」は (1＋2)×3）
      if (filled(particles) && (last.particle !== REPEATABLE || isBlock(last) || taken.some(isBlock))) {
        break;
      }
      if (filled(particles)) {
        extras.push(last);
      }
      taken.unshift(last);
      pending.pop();
    }
    return { taken, extras };
  }

  // 「５を二乗した答え」。前に書いた「値＋助詞」のうち、その関数の助詞のものを後ろから使う
  private parseCallNoun(token: Token, pending: Argument[]): Expr {
    const particles = this.signatures.get(token.text);
    const args: Argument[] = [];
    while (pending.length > 0) {
      const last = pending[pending.length - 1];
      // 知らない関数のときは全部使う（型チェックで「という関数はありません」にする）
      const usable = particles === undefined || particles.has(last.particle);
      if (!usable || args.some((arg) => arg.particle === last.particle)) {
        break;
      }
      args.unshift(last);
      pending.pop();
    }
    if (args.length > 0 && isBareCalc(args[0].value)) {
      throw new KotobunaError(AMBIGUOUS_ORDER, args[0].value.pos);
    }
    return { kind: "call", name: token.text, args, piped: null, pos: token.pos };
  }

  // 「割った余り」「割ったときの余り」「割った商」「和」「積」
  private readNoun(token: Token): CalcNoun {
    if (token.text === "和") {
      return SUM;
    }
    if (token.text === "積") {
      return PRODUCT;
    }
    if (isGrammar(token, "割った")) {
      if (isGrammar(this.peek(), "とき")) {
        this.index++;
        if (!isGrammar(this.peek(), "の")) {
          throw new KotobunaError("「とき」のあとに「の」が必要です", this.tokens[this.index - 1].pos);
        }
        this.index++;
      }
      const head = this.peek();
      if (head !== undefined && (isGrammar(head, "余り") || (head.kind === "word" && head.text === "商"))) {
        this.index++;
        return head.text === "商" ? QUOTIENT : REMAINDER;
      }
      throw new KotobunaError(`「${token.surface}」のあとに「答え」「余り」「商」のどれかが必要です`, token.pos);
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
    if (this.atTypeRef()) {
      const typeToken = this.next();
      return { kind: "typeRef", typeName: typeToken.text, pos: typeToken.pos };
    }
    const token = this.peek();
    if (token === undefined || !isPrimaryStart(token)) {
      const previous = this.tokens[this.index - 1];
      throw this.fail(`「${previous.surface}」のあとに値が必要です`, (token ?? previous).pos);
    }
    this.index++;

    switch (token.kind) {
      case "word":
        if (token.text === "真" || token.text === "偽") {
          return { kind: "bool", value: token.text === "真", pos: token.pos };
        }
        return { kind: "input", pos: token.pos };
      case "string":
        return { kind: "string", value: token.text, pos: token.pos };
      case "number":
        if (token.text.includes(".")) {
          return { kind: "decimal", text: token.text, value: Number(token.text), pos: token.pos };
        }
        return { kind: "number", text: token.text, value: BigInt(token.text), pos: token.pos };
      case "name":
        return this.parseIndexes({ kind: "name", name: token.text, pos: token.pos });
    }

    // かっこ。中には条件も書ける
    this.openParens.push(token);
    const inner = this.parseCondition();
    if (this.matchSymbol([")"]) === null) {
      throw this.fail("", token.pos);
    }
    this.openParens.pop();
    this.wordCalcs.delete(inner); // かっこで囲んだ値は、ふつうの値として「と」でまとめられる
    return inner.kind === "binary" || inner.kind === "negate" ? { ...inner, grouped: true } : inner;
  }

  // 「「A」の「i」番目」。「の」のあとに式と「番目」が続くときだけ、配列の要素として読む
  // 「「A」の個数」「「A」の長さ」「「A」のサイズ」も、ここで読む
  private parseIndexes(array: NameRef): Expr {
    let result: Expr = array;
    while (true) {
      if (this.atIndexAccess()) {
        this.index++; // 「の」
        const index = this.parseExpr();
        const counter = this.next(); // 「番目」
        if (this.atSliceEnd()) {
          this.index++; // 「から」
          const to = this.parseExpr();
          this.index += 2; // 「番目」「まで」
          result = { kind: "slice", value: result, from: index, to, pos: array.pos, counterPos: counter.pos };
        } else {
          result = { kind: "index", array: result, index, pos: array.pos, counterPos: counter.pos } satisfies IndexExpr;
        }
      } else if (isGrammar(this.peek(), "の") && isLengthWord(this.tokens.at(this.index + 1))) {
        this.index++; // 「の」
        const word = this.next();
        result = { kind: "length", array: result, word: word.surface, pos: array.pos, wordPos: word.pos };
      } else {
        return result;
      }
    }
  }

  private atIndexAccess(): boolean {
    return isGrammar(this.peek(), "の") && this.findCounter(this.index + 1) !== null;
  }

  // 「〇番目から〇番目まで」の「から〇番目まで」
  private atSliceEnd(): boolean {
    if (!isGrammar(this.peek(), "から")) {
      return false;
    }
    const counter = this.findCounter(this.index + 1);
    return counter !== null && isGrammar(this.tokens.at(counter + 1), "まで");
  }

  // start から番号の式が続いて「番目」で終わるなら、その「番目」の場所。そうでなければ null
  private findCounter(start: number): number | null {
    let depth = 0;
    for (let i = start; i < this.tokens.length; i++) {
      const token = this.tokens[i];
      if (depth === 0 && isGrammar(token, "番目")) {
        return i > start ? i : null;
      }
      if (isGrammar(token, "の") && isLengthWord(this.tokens.at(i + 1))) {
        i++; // 「「A」の「A」の長さ番目」のように、番号に個数を使うとき
      } else if (isSymbol(token, "(")) {
        depth++;
      } else if (isSymbol(token, ")")) {
        if (depth === 0) {
          return null;
        }
        depth--;
      } else if (depth === 0 && !isExpressionToken(token)) {
        return null;
      }
    }
    return null;
  }

  // かっこの中で、「）」が来る前に続きが読めなくなったときは、かっこを閉じ忘れたと考える
  private fail(message: string, pos: Position | undefined): KotobunaError {
    const open = this.openParens.at(-1);
    const current = this.peek();
    if (open !== undefined && (current === undefined || !isSymbol(current, ")"))) {
      return new KotobunaError("「（」が「）」で閉じられていません", open.pos);
    }
    return new KotobunaError(message, pos ?? this.tokens[this.tokens.length - 1].pos);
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
    return (
      token !== undefined && (isPrimaryStart(token) || isSymbol(token, "-") || this.atNounStart() || this.atTypeRef())
    );
  }

  // 「整数に変換」の「整数」
  private atTypeRef(): boolean {
    const token = this.peek();
    return token !== undefined && token.kind === "word" && TYPE_NAMES.has(token.text) && isGrammar(this.tokens.at(this.index + 1), "に");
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

function isLengthWord(token: Token | undefined): boolean {
  return isWord(token, "個数") || isWord(token, "サイズ") || isGrammar(token, "長さ");
}

// 記号の式に出てくるトークン
function isExpressionToken(token: Token): boolean {
  return token.kind === "number" || token.kind === "name" || token.kind === "string" || token.kind === "symbol";
}

// 書き換えられるのは、変数か配列の要素だけ
function asTarget(expr: Expr): NameRef | IndexExpr {
  if (expr.kind !== "name" && expr.kind !== "index") {
    throw new KotobunaError("書き換えられるのは「」で囲んだ変数か、配列の「〇番目」だけです", expr.pos);
  }
  return expr;
}

function isWord(token: Token | undefined, text: string): boolean {
  return token !== undefined && token.kind === "word" && token.text === text;
}

function grammarText(token: Token): string {
  return token.kind === "grammar" ? token.text : "";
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
      return token.text === "入力" || token.text === "真" || token.text === "偽";
    case "symbol":
      return token.text === "(";
    default:
      return false;
  }
}

function isAnswerWord(token: Token | undefined): boolean {
  return isGrammar(token, "答え") || isWord(token, "結果") || isWord(token, "値");
}

// 「「A」を小さい順に並べる」。並べる配列は「を」で一つだけ
function finishSort(pending: Argument[], piped: Piped | null, order: SortOrder | null, token: Token): SortStatement {
  if (piped !== null) {
    throw new KotobunaError(`「${piped.token.surface}」の答えは並べられません。配列を「を」で書いてください`, token.pos);
  }
  if (pending.length !== 1 || pending[0].particle !== "を") {
    throw new KotobunaError(`何を並べるのかを「を」で一つだけ書いてください（例：「A」を小さい順に${token.surface}）`, token.pos);
  }
  if (order === null) {
    throw new KotobunaError(`どの順に並べるのかが必要です（例：「A」を小さい順に${token.surface}、「A」を大きい順に${token.surface}）`, token.pos);
  }
  return { kind: "sort", target: pending[0].value, descending: order.descending, pos: token.pos };
}

// 「返す」の値は、「を」の値か「〜して」の答えのどちらか一つ
function finishReturn(pending: Argument[], piped: Piped | null, token: Token): ReturnStatement {
  if (pending.length === 0 && piped !== null) {
    return { kind: "return", value: piped.value, word: token.surface, pos: token.pos };
  }
  if (pending.length === 1 && pending[0].particle === "を" && piped === null) {
    return { kind: "return", value: pending[0].value, word: token.surface, pos: token.pos };
  }
  if (pending.length === 0) {
    throw new KotobunaError("何を返すのかがありません（例：「x」を返す）", token.pos);
  }
  throw new KotobunaError("返す値は、「「x」を返す」のように一つだけ「を」で書いてください", token.pos);
}

function isNounStart(token: Token): boolean {
  if (token.kind === "word") {
    return token.text === "和" || token.text === "積" || token.text === "商";
  }
  return (token.kind === "grammar" && ANSWER_FORMS.has(token.text)) || isGrammar(token, "余り");
}

// 「「a」と「b」と「c」を足して」のように、「と」だけは三つ以上並べられる
const REPEATABLE = "と";

interface Slots {
  left: string;
  right: string;
}

// 書かれている助詞が、その形の助詞に当てはまるか。左が「と」なら、「と」は何度書いてもよい
function fitsPattern(slots: Slots, particles: string[]): boolean {
  const count = (particle: string) => particles.filter((p) => p === particle).length;
  return (
    particles.every((p) => p === slots.left || p === slots.right) &&
    count(slots.right) <= 1 &&
    (slots.left === REPEATABLE || count(slots.left) <= 1)
  );
}

// 当てはまっていて、左と右の両方がそろっているか
function fillsPattern(slots: Slots, particles: string[]): boolean {
  return fitsPattern(slots, particles) && particles.includes(slots.left) && particles.includes(slots.right);
}

// 値を左から順に計算する（a, b, c なら (a と b) と c）。値は二つ以上
// gathered は、values と同じ順に、その値が「と」でさかのぼって集めた値かどうか
function foldValues(
  op: BinaryOperator,
  values: Expr[],
  pos: Position,
  opPos: Position,
  gathered: (Gathered | undefined)[] = [],
): BinaryExpr {
  const [first, second, ...rest] = values;
  const start: BinaryExpr = { kind: "binary", op, left: first, right: second, pos, opPos, grouped: true };
  setGathered(start, gathered[0], gathered[1]);
  return rest.reduce<BinaryExpr>((left, right, i) => {
    const node: BinaryExpr = { kind: "binary", op, left, right, pos, opPos, grouped: true };
    setGathered(node, undefined, gathered[i + 2]);
    return node;
  }, start);
}

function setGathered(node: BinaryExpr, left: Gathered | undefined, right: Gathered | undefined): void {
  if (left !== undefined) {
    node.leftGathered = left;
  }
  if (right !== undefined) {
    node.rightGathered = right;
  }
}

// 左の助詞の値（「と」なら書いた順にいくつでも）のあとに右の助詞の値を置いて、左から順に計算する
// extras は、値がそろったあとに「と」でさかのぼって集めた値
function foldArguments(
  op: BinaryOperator,
  slots: Slots,
  args: Argument[],
  opPos: Position,
  extras: Argument[],
  gathered: Gathered,
): BinaryExpr {
  const ordered = [slots.left, slots.right].flatMap((particle) => args.filter((arg) => arg.particle === particle));
  return foldValues(
    op,
    ordered.map((arg) => arg.value),
    args[0].value.pos,
    opPos,
    ordered.map((arg) => (extras.includes(arg) ? gathered : undefined)),
  );
}

// 「と」で並べた値が二つ以上あれば、書いた順に計算して一つの「と」の値にまとめる
function joinRepeated(verb: CalcVerb, token: Token, pending: Argument[]): Argument[] {
  const repeated = pending.filter((arg) => arg.particle === REPEATABLE);
  if (repeated.length < 2 || !verb.patterns.some((p) => p.left === REPEATABLE)) {
    return pending;
  }
  const values = repeated.map((arg) => arg.value);
  const joined: Argument = { ...repeated[0], value: foldValues(verb.op, values, values[0].pos, token.pos) };
  return pending.flatMap((arg) => (arg === repeated[0] ? [joined] : arg.particle === REPEATABLE ? [] : [arg]));
}

function logicOperatorOf(token: Token | undefined): LogicOperator | null {
  if (isGrammar(token, "かつ")) {
    return "かつ";
  }
  if (isGrammar(token, "または") || isGrammar(token, "もしくは")) {
    return "または";
  }
  return null;
}

// 「以上」「以下」「未満」は漢字の塊（word）、ほかは予約語（grammar）として引く
function compareWordOf(token: Token): CompareWord | undefined {
  return token.kind === "grammar" || token.kind === "word" ? COMPARE_WORDS.get(token.text) : undefined;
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

// 助詞の場所に値を当てはめる。書かれていない場所には「〜して」の答えが入る
function fillSlots([left, right]: [string, string], pending: Argument[], piped: Piped | null): [Expr, Expr] {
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
  return [slot(left), slot(right)];
}

// 「和」などが「と」でさかのぼって値を集めていたら、その「和」。集めた値は左の端にある
function gatheredIn(expr: Expr): Gathered | undefined {
  if (expr.kind !== "binary") {
    return undefined;
  }
  return expr.leftGathered ?? expr.rightGathered ?? gatheredIn(expr.left);
}

function firstPos(pending: Argument[], fallback: Expr): Position {
  return pending[0]?.value.pos ?? fallback.pos;
}

// エラーメッセージで値を見せる
function describe(expr: Expr): string {
  switch (expr.kind) {
    case "name":
      return `「${expr.name}」`;
    case "number":
      return expr.text;
    case "string":
      return `”${expr.value}”`;
    default:
      return "値";
  }
}
