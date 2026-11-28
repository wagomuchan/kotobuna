import type {
  ArrayDeclareStatement,
  AssignStatement,
  BinaryOperator,
  CallStatement,
  CompareOperator,
  DeclareStatement,
  Expr,
  ForStatement,
  IfStatement,
  IndexExpr,
  LogicOperator,
  Program,
  Statement,
} from "./ast.ts";
import { KotobunaError, type KotobunaWarning, type Position } from "./error.ts";

// 型チェックを済ませたあとの形。C の出力はこれだけを見る

// 一つの値の型
export type ScalarType = "string" | "int32" | "bool";

// 配列の型
export interface ArrayType {
  kind: "array";
  element: ScalarType;
}

export type Type = ScalarType | ArrayType;

export interface Variable {
  name: string;
  type: Type;
  read: boolean; // 一度でも値を読んだか。読まない変数は、C で警告が出ないようにする
  counter: boolean; // 繰り返しで数えるための変数か。繰り返しの中では書き換えられない
}

export type TypedExpr =
  | { kind: "string"; type: "string"; value: string }
  | { kind: "int"; type: "int32"; value: bigint }
  | { kind: "variable"; type: Type; variable: Variable }
  | { kind: "index"; type: ScalarType; variable: Variable; index: TypedExpr; pos: Position }
  | { kind: "length"; type: "int32"; variable: Variable }
  | { kind: "binary"; type: "int32"; op: BinaryOperator; left: TypedExpr; right: TypedExpr; pos: Position }
  | { kind: "negate"; type: "int32"; operand: TypedExpr; pos: Position }
  | { kind: "input"; type: ScalarType; pos: Position }
  | { kind: "compare"; type: "bool"; op: CompareOperator; left: TypedExpr; right: TypedExpr }
  | { kind: "logic"; type: "bool"; op: LogicOperator; left: TypedExpr; right: TypedExpr };

// 書き換える先。変数か、配列の要素
export type TypedTarget =
  | { kind: "variable"; variable: Variable }
  | { kind: "index"; variable: Variable; index: TypedExpr; pos: Position };

export interface TypedBranch {
  condition: TypedExpr;
  body: TypedStatement[];
  line: number;
}

export type TypedStatement =
  | { kind: "declare"; variable: Variable; value: TypedExpr; line: number }
  | { kind: "declareArray"; variable: Variable; size: TypedExpr; value: TypedExpr | null; line: number; pos: Position }
  | { kind: "assign"; target: TypedTarget; value: TypedExpr; line: number }
  | { kind: "print"; value: TypedExpr; line: number }
  | { kind: "if"; branches: TypedBranch[]; elseBody: TypedStatement[] | null }
  | { kind: "repeat"; count: TypedExpr; body: TypedStatement[]; line: number; pos: Position }
  | {
      kind: "for";
      variable: Variable;
      from: TypedExpr;
      to: TypedExpr;
      step: TypedExpr | null;
      stepPos: Position | null;
      down: boolean;
      body: TypedStatement[];
      line: number;
    }
  | { kind: "while"; condition: TypedExpr; body: TypedStatement[]; line: number }
  | { kind: "break"; line: number }
  | { kind: "continue"; line: number };

export interface TypedProgram {
  statements: TypedStatement[];
}

const SCALAR_LABELS: Record<ScalarType, string> = {
  string: "文字列",
  int32: "整数",
  bool: "真偽",
};

export function typeLabel(type: Type): string {
  return typeof type === "string" ? SCALAR_LABELS[type] : `${SCALAR_LABELS[type.element]}の配列`;
}

function sameType(a: Type, b: Type): boolean {
  if (typeof a === "string" || typeof b === "string") {
    return a === b;
  }
  return a.element === b.element;
}

// 変数を作るときに書ける型
const DECLARABLE_TYPES = new Map<string, ScalarType>([["整数", "int32"]]);

const INT32_MIN = -2147483648n;
const INT32_MAX = 2147483647n;

export function check(program: Program): { program: TypedProgram; warnings: KotobunaWarning[] } {
  const checker = new Checker();
  return { program: checker.checkProgram(program), warnings: checker.warnings };
}

class Checker {
  readonly warnings: KotobunaWarning[] = [];
  // 字下げの深さごとの変数。後ろほど内側
  private readonly scopes: Map<string, { variable: Variable; line: number }>[] = [new Map()];
  private loopDepth = 0; // いくつの繰り返しの中にいるか

  checkProgram(program: Program): TypedProgram {
    return { statements: this.checkStatements(program.statements) };
  }

  private checkStatements(statements: Statement[]): TypedStatement[] {
    return statements.map((statement) => this.checkStatement(statement));
  }

  // 字下げした中身。中で作った変数は、中だけで使える。counter は繰り返しで数えるための変数
  private checkBlock(
    statements: Statement[],
    counter: { variable: Variable; line: number } | null = null,
  ): TypedStatement[] {
    const scope = new Map<string, { variable: Variable; line: number }>();
    if (counter !== null) {
      scope.set(counter.variable.name, counter);
    }
    this.scopes.push(scope);
    const result = this.checkStatements(statements);
    this.scopes.pop();
    return result;
  }

  private checkLoopBody(
    statements: Statement[],
    counter: { variable: Variable; line: number } | null = null,
  ): TypedStatement[] {
    this.loopDepth++;
    const body = this.checkBlock(statements, counter);
    this.loopDepth--;
    return body;
  }

  private checkStatement(statement: Statement): TypedStatement {
    switch (statement.kind) {
      case "declare":
        return this.checkDeclare(statement);
      case "declareArray":
        return this.checkDeclareArray(statement);
      case "assign":
        return this.checkAssign(statement);
      case "call":
        return this.checkCall(statement);
      case "if":
        return this.checkIf(statement);
      case "repeat":
        return {
          kind: "repeat",
          count: this.checkInteger(statement.count, "繰り返す回数は整数で書いてください"),
          body: this.checkLoopBody(statement.body),
          line: statement.count.pos.line,
          pos: statement.count.pos,
        };
      case "for":
        return this.checkFor(statement);
      case "while":
        return {
          kind: "while",
          condition: this.checkCondition(statement.condition),
          body: this.checkLoopBody(statement.body),
          line: statement.pos.line,
        };
      case "break":
      case "continue":
        if (this.loopDepth === 0) {
          throw new KotobunaError(`「${statement.word}」は繰り返しの中でだけ使えます`, statement.pos);
        }
        return { kind: statement.kind, line: statement.pos.line };
    }
  }

  private checkDeclare(statement: DeclareStatement): TypedStatement {
    const type = this.declarableType(statement.typeName, statement.typePos);
    this.rejectExisting(statement.name, statement.namePos);

    // 「整数の「x」は「x」」とは書けないように、変数を登録する前に値を調べる
    const variable: Variable = { name: statement.name, type, read: false, counter: false };
    const value = this.checkValueFor(type, statement.value, `「${statement.name}」`);
    const line = statement.typePos.line;
    this.addVariable(variable, line);
    return { kind: "declare", variable, value, line };
  }

  private checkDeclareArray(statement: ArrayDeclareStatement): TypedStatement {
    const element = this.declarableType(statement.typeName, statement.typePos);
    this.rejectExisting(statement.name, statement.namePos);

    const size = this.checkInteger(statement.size, "配列の個数は整数で書いてください");
    let value: TypedExpr | null = null;
    if (statement.value !== null) {
      // 「入力」なら、一つずつ個数分読む
      value = this.checkValueFor(element, statement.value, `「${statement.name}」の要素`);
    }
    const variable: Variable = { name: statement.name, type: { kind: "array", element }, read: false, counter: false };
    const line = statement.size.pos.line;
    this.addVariable(variable, line);
    return { kind: "declareArray", variable, size, value, line, pos: statement.size.pos };
  }

  private declarableType(name: string, pos: Position): ScalarType {
    const type = DECLARABLE_TYPES.get(name);
    if (type === undefined) {
      throw new KotobunaError(`「${name}」はまだ使えません`, pos);
    }
    return type;
  }

  // 外にある変数と同じ名前も作れない
  private rejectExisting(name: string, pos: Position): void {
    const existing = this.find(name);
    if (existing !== undefined) {
      throw new KotobunaError(`「${name}」はもうあります（${existing.line} 行目で作りました）`, pos);
    }
  }

  private addVariable(variable: Variable, line: number): void {
    this.scopes[this.scopes.length - 1].set(variable.name, { variable, line });
  }

  private checkAssign(statement: AssignStatement): TypedStatement {
    const target = statement.target;
    const line = target.pos.line;
    if (target.kind === "index") {
      const element = this.checkIndex(target);
      const value = this.checkValueFor(element.type, statement.value, `「${element.variable.name}」の要素`);
      return {
        kind: "assign",
        target: { kind: "index", variable: element.variable, index: element.index, pos: element.pos },
        value,
        line,
      };
    }

    const variable = this.lookup(target.name, target.pos);
    if (variable.counter) {
      throw new KotobunaError(
        `「${target.name}」は数えるための変数なので、繰り返しの中では書き換えられません`,
        target.pos,
      );
    }
    if (typeof variable.type !== "string") {
      throw new KotobunaError("配列をまるごと書き換える方法は、まだ決まっていません", target.pos);
    }
    const value = this.checkValueFor(variable.type, statement.value, `「${target.name}」`);
    return { kind: "assign", target: { kind: "variable", variable }, value, line };
  }

  private checkCall(statement: CallStatement): TypedStatement {
    if (statement.name === "表示") {
      return this.checkPrint(statement);
    }
    throw new KotobunaError(`「${statement.name}」という関数はありません`, statement.pos);
  }

  // 「表示」は「を」の場所を一つ持つ。「〜して」で渡された答えは、そこが空いていれば入る
  private checkPrint(statement: CallStatement): TypedStatement {
    let target: Expr | null = null;
    for (const arg of statement.args) {
      if (arg.particle !== "を") {
        throw new KotobunaError(`「表示」に「${arg.particle}」で渡せるものはありません`, arg.pos);
      }
      if (target !== null) {
        throw new KotobunaError("「表示」に「を」で渡すものが二つあります", arg.pos);
      }
      target = arg.value;
    }
    if (statement.piped !== null) {
      if (target !== null) {
        throw new KotobunaError("「表示」の「を」の場所がもう埋まっているので、前の答えを入れる場所がありません", statement.pos);
      }
      target = statement.piped;
    }
    if (target === null) {
      throw new KotobunaError("「表示」には、表示するものを「を」で渡してください", statement.pos);
    }
    const value = this.checkExpr(target);
    if (value.type === "bool") {
      throw new KotobunaError("真偽を表示する方法は、まだ決まっていません", target.pos);
    }
    if (typeof value.type !== "string") {
      throw new KotobunaError("配列をそのまま表示する方法は、まだ決まっていません", target.pos);
    }
    return { kind: "print", value, line: statement.pos.line };
  }

  private checkIf(statement: IfStatement): TypedStatement {
    const branches = statement.branches.map((branch) => ({
      condition: this.checkCondition(branch.condition),
      body: this.checkBlock(branch.body),
      line: branch.pos.line,
    }));
    const elseBody = statement.elseBody === null ? null : this.checkBlock(statement.elseBody);
    return { kind: "if", branches, elseBody };
  }

  private checkFor(statement: ForStatement): TypedStatement {
    const type = this.declarableType(statement.typeName, statement.typePos);
    this.rejectExisting(statement.name, statement.namePos);

    // 始め・終わり・〇ずつ は、数えるための変数を作る前に調べる
    const from = this.checkInteger(statement.from, "始めの数は整数で書いてください");
    const to = this.checkInteger(statement.to, "終わりの数は整数で書いてください");
    const step = statement.step === null ? null : this.checkInteger(statement.step, "「ずつ」の数は整数で書いてください");
    const variable: Variable = { name: statement.name, type, read: false, counter: true };
    const line = statement.typePos.line;
    return {
      kind: "for",
      variable,
      from,
      to,
      step,
      stepPos: statement.step?.pos ?? null,
      down: statement.down,
      body: this.checkLoopBody(statement.body, { variable, line }),
      line,
    };
  }

  private checkCondition(expr: Expr): TypedExpr {
    const value = this.checkExpr(expr);
    if (value.type !== "bool") {
      throw new KotobunaError("条件になっていません（例：「N」＞０、「N」が０より大きい）", expr.pos);
    }
    return value;
  }

  // 変数や配列の要素に入れる値。「入力」は入れる先の型で読むので、ここでだけ使える
  // name はエラーで見せる、入れる先の名前
  private checkValueFor(type: Type, expr: Expr, name: string): TypedExpr {
    if (expr.kind === "input" && typeof type === "string") {
      return { kind: "input", type, pos: expr.pos };
    }
    const value = this.checkExpr(expr);
    if (!sameType(value.type, type)) {
      throw new KotobunaError(`${name}は${typeLabel(type)}なので、${typeLabel(value.type)}は入れられません`, expr.pos);
    }
    return value;
  }

  private checkExpr(expr: Expr): TypedExpr {
    switch (expr.kind) {
      case "input":
        throw new KotobunaError(
          "「入力」は、変数に入れるときだけ使えます（例：整数の「N」は入力、「N」を入力にする）",
          expr.pos,
        );
      case "string":
        return { kind: "string", type: "string", value: expr.value };
      case "number":
        return checkInt(expr.value, expr.text, expr.pos);
      case "name": {
        const variable = this.lookup(expr.name, expr.pos);
        variable.read = true;
        return { kind: "variable", type: variable.type, variable };
      }
      case "index":
        return this.checkIndex(expr);
      case "length": {
        if (expr.array.kind !== "name") {
          throw new KotobunaError("配列の中に配列を入れる書き方は、まだ使えません", expr.wordPos);
        }
        const variable = this.lookup(expr.array.name, expr.array.pos);
        if (typeof variable.type === "string") {
          throw new KotobunaError(`「${variable.name}」は配列ではないので、「${expr.word}」は使えません`, expr.wordPos);
        }
        variable.read = true;
        return { kind: "length", type: "int32", variable };
      }
      case "negate":
        // －２１４７４８３６４８ は、ひとつの数として読む
        if (expr.operand.kind === "number") {
          return checkInt(-expr.operand.value, `-${expr.operand.text}`, expr.pos);
        }
        return { kind: "negate", type: "int32", operand: this.checkNumber(expr.operand), pos: expr.pos };
      case "binary":
        return {
          kind: "binary",
          type: "int32",
          op: expr.op,
          left: this.checkNumber(expr.left),
          right: this.checkNumber(expr.right),
          pos: expr.opPos,
        };
      case "compare":
        return this.checkCompare(expr.op, expr.left, expr.right, expr.opPos);
      case "logic":
        return {
          kind: "logic",
          type: "bool",
          op: expr.op,
          left: this.checkLogicOperand(expr.left, expr.op),
          right: this.checkLogicOperand(expr.right, expr.op),
        };
    }
  }

  // 「「A」の「i」番目」。番号は 1 から数える。範囲の外かどうかは、実行するときに調べる
  private checkIndex(expr: IndexExpr): Extract<TypedExpr, { kind: "index" }> {
    if (expr.array.kind !== "name") {
      throw new KotobunaError("配列の中に配列を入れる書き方は、まだ使えません", expr.counterPos);
    }
    const variable = this.lookup(expr.array.name, expr.array.pos);
    if (typeof variable.type === "string") {
      throw new KotobunaError(`「${variable.name}」は配列ではないので、「〇番目」は使えません`, expr.counterPos);
    }
    variable.read = true;
    const index = this.checkInteger(expr.index, "「〇番目」の数は整数で書いてください");
    return { kind: "index", type: variable.type.element, variable, index, pos: expr.pos };
  }

  // 整数どうしは大きさも比べられる。文字列は「等しい」「等しくない」だけ
  private checkCompare(op: CompareOperator, leftExpr: Expr, rightExpr: Expr, pos: Position): TypedExpr {
    const left = this.checkExpr(leftExpr);
    const right = this.checkExpr(rightExpr);
    if (left.type === "bool" || right.type === "bool") {
      throw new KotobunaError("真偽を比べる方法は、まだ決まっていません", pos);
    }
    if (typeof left.type !== "string" || typeof right.type !== "string") {
      throw new KotobunaError("配列をまるごと比べる方法は、まだ決まっていません", pos);
    }
    if (left.type !== right.type) {
      throw new KotobunaError(`${typeLabel(left.type)}と${typeLabel(right.type)}は比べられません`, pos);
    }
    if (left.type === "string" && op !== "=" && op !== "≠") {
      throw new KotobunaError("文字列は、等しいか等しくないかだけ比べられます", pos);
    }
    return { kind: "compare", type: "bool", op, left, right };
  }

  private checkLogicOperand(expr: Expr, op: LogicOperator): TypedExpr {
    const value = this.checkExpr(expr);
    if (value.type !== "bool") {
      throw new KotobunaError(`「${op}」でつなげられるのは条件だけです`, expr.pos);
    }
    return value;
  }

  private checkInteger(expr: Expr, message: string): TypedExpr {
    const value = this.checkExpr(expr);
    if (value.type !== "int32") {
      throw new KotobunaError(message, expr.pos);
    }
    return value;
  }

  // 計算に使う値。今は整数だけ
  private checkNumber(expr: Expr): TypedExpr {
    const value = this.checkExpr(expr);
    if (value.type !== "int32") {
      throw new KotobunaError(`${typeLabel(value.type)}は計算に使えません`, expr.pos);
    }
    return value;
  }

  private find(name: string): { variable: Variable; line: number } | undefined {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const entry = this.scopes[i].get(name);
      if (entry !== undefined) {
        return entry;
      }
    }
    return undefined;
  }

  private lookup(name: string, pos: Position): Variable {
    const entry = this.find(name);
    if (entry === undefined) {
      throw new KotobunaError(`「${name}」という変数はありません`, pos);
    }
    return entry.variable;
  }
}

function checkInt(value: bigint, text: string, pos: Position): TypedExpr {
  if (value > INT32_MAX) {
    throw new KotobunaError(`${text} は大きすぎて整数に入りません`, pos);
  }
  if (value < INT32_MIN) {
    throw new KotobunaError(`${text} は小さすぎて整数に入りません`, pos);
  }
  return { kind: "int", type: "int32", value };
}
