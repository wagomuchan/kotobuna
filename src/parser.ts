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
  IfBranch,
  IfStatement,
  IndexExpr,
  LogicOperator,
  NameRef,
  Program,
  RepeatStatement,
  Statement,
} from "./ast.ts";
import { KotobunaError, type Position } from "./error.ts";
import type { Line, Token } from "./lexer.ts";
import {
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

const TYPE_NAMES = new Set(["整数", "64ビット整数", "小数", "真偽", "文字"]);
const PARTICLES = new Set(["を", "に", "と", "から", "で", "の", "が", "より"]);
const COMPARE_SYMBOLS = new Set<string>(["=", "≠", "<", ">", "≤", "≥"]);

const AMBIGUOUS_ORDER =
  "記号の計算と言葉の計算のどちらを先にするか、二通りに取れます。先に計算したいほうを（）で囲んでください";
const CONTINUE_WORDS = new Set(["飛ばす", "次へ", "続ける"]);
const FOR_USAGE = "数えながら繰り返すときは「整数の「i」を１から「N」まで繰り返す」のように書いてください";

const AMBIGUOUS_LOGIC =
  "「かつ」と「または」のどちらを先にまとめるか、二通りに取れます。先にまとめたいほうを（）で囲んでください";

export function parse(lines: Line[]): Program {
  return { statements: new BlockReader(lines).parseBlock(0) };
}

// 字下げを見て、行をまとまりに分けて読む
class BlockReader {
  private readonly lines: Line[];
  private index = 0;

  constructor(lines: Line[]) {
    this.lines = lines;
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
      statements.push(this.parseStatement(line, indent));
    }
    return statements;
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
      const header = new LineParser(line.tokens).parseLoopHeader();
      this.index++;
      return { ...header, body: this.parseBody(indent, last) };
    }
    if (isWord(last, "間")) {
      const condition = new LineParser(line.tokens).parseWhileHeader();
      this.index++;
      return { kind: "while", condition, body: this.parseBody(indent, last), pos: first.pos };
    }
    this.index++;
    return new LineParser(line.tokens).parseStatement();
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
    const condition = new LineParser(line.tokens, start).parseIfCondition(head);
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

// 「〜して」で次に渡す答え
interface Piped {
  value: Expr;
  token: Token;
}

// 一行の中を読む
class LineParser {
  private readonly tokens: Token[];
  private index: number;
  private readonly openParens: Token[] = []; // 今読んでいるかっこ

  constructor(tokens: Token[], start = 0) {
    this.tokens = tokens;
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
    if (isGrammar(first, "抜ける") || (first.kind === "grammar" && CONTINUE_WORDS.has(first.text))) {
      this.index++;
      this.expectEnd(`「${first.surface}」のあとには何も書けません`);
      const kind = first.text === "抜ける" ? "break" : "continue";
      return { kind, word: first.surface, pos: first.pos };
    }
    return this.parseSentence();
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
    return { kind: "assign", target: asTarget(target), value };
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
    const candidates = verb.patterns.map((p): [string, string] => [p.left, p.right]);
    const index = this.choosePattern(candidates, token, pending, piped, verb.example);
    const pattern = verb.patterns[index];
    const [left, right] = fillSlots(candidates[index], pending, piped);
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
    rejectDuplicates(pending);
    const given = pending.map((arg) => arg.particle);
    const empty = 2 - given.length; // どの形も値は二つなので、書かれていない数だけ場所が空いている
    const index = patterns.findIndex(([left, right]) => given.every((g) => g === left || g === right));
    if (index === -1 || empty !== (piped === null ? 0 : 1)) {
      if (piped !== null && index !== -1 && empty > 1) {
        throw new KotobunaError(
          `「${piped.token.surface}」の答えを「${token.surface}」のどこに入れるのか、二通りに取れます`,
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

  private applyCompareWord(word: CompareWord, token: Token, pending: Argument[], piped: Piped | null): CompareExpr {
    const index = this.choosePattern(word.patterns, token, pending, piped, word.example);
    const [left, right] = fillSlots(word.patterns[index], pending, piped);
    return { kind: "compare", op: word.op, left, right, pos: firstPos(pending, left), opPos: token.pos };
  }

  // 「値＋助詞」が続いて、最後に値で終わる。変数を作るときの値に使う
  private parseValuePhrase(): Expr {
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
      throw this.fail(`「${previous.surface}」のあとに値が必要です`, (token ?? previous).pos);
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
        return this.parseIndexes({ kind: "name", name: token.text, pos: token.pos });
    }

    // かっこ。中には条件も書ける
    this.openParens.push(token);
    const inner = this.parseCondition();
    if (this.matchSymbol([")"]) === null) {
      throw this.fail("", token.pos);
    }
    this.openParens.pop();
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
        result = { kind: "index", array: result, index, pos: array.pos, counterPos: counter.pos } satisfies IndexExpr;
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
    if (!isGrammar(this.peek(), "の")) {
      return false;
    }
    let depth = 0;
    for (let i = this.index + 1; i < this.tokens.length; i++) {
      const token = this.tokens[i];
      if (depth === 0 && isGrammar(token, "番目")) {
        return i > this.index + 1;
      }
      if (isGrammar(token, "の") && isLengthWord(this.tokens.at(i + 1))) {
        i++; // 「「A」の「A」の長さ番目」のように、番号に個数を使うとき
      } else if (isSymbol(token, "(")) {
        depth++;
      } else if (isSymbol(token, ")")) {
        if (depth === 0) {
          return false;
        }
        depth--;
      } else if (depth === 0 && !isExpressionToken(token)) {
        return false;
      }
    }
    return false;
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
  return isGrammar(token, "割った") || isGrammar(token, "余り");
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
    default:
      return "値";
  }
}
