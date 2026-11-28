import type {
  AssignStatement,
  BinaryOperator,
  CallStatement,
  CompareOperator,
  DeclareStatement,
  Expr,
  IfStatement,
  LogicOperator,
  Program,
  Statement,
} from "./ast.ts";
import { KotobunaError, type Position } from "./error.ts";

// 型チェックを済ませたあとの形。C の出力はこれだけを見る

export type Type = "string" | "int32" | "bool";

export interface Variable {
  name: string;
  type: Type;
  read: boolean; // 一度でも値を読んだか。読まない変数は、C で警告が出ないようにする
}

export type TypedExpr =
  | { kind: "string"; type: "string"; value: string }
  | { kind: "int"; type: "int32"; value: bigint }
  | { kind: "variable"; type: Type; variable: Variable }
  | { kind: "binary"; type: "int32"; op: BinaryOperator; left: TypedExpr; right: TypedExpr; pos: Position }
  | { kind: "negate"; type: "int32"; operand: TypedExpr; pos: Position }
  | { kind: "input"; type: Type; pos: Position }
  | { kind: "compare"; type: "bool"; op: CompareOperator; left: TypedExpr; right: TypedExpr }
  | { kind: "logic"; type: "bool"; op: LogicOperator; left: TypedExpr; right: TypedExpr };

export interface TypedBranch {
  condition: TypedExpr;
  body: TypedStatement[];
  line: number;
}

export type TypedStatement =
  | { kind: "declare"; variable: Variable; value: TypedExpr; line: number }
  | { kind: "assign"; variable: Variable; value: TypedExpr; line: number }
  | { kind: "print"; value: TypedExpr; line: number }
  | { kind: "if"; branches: TypedBranch[]; elseBody: TypedStatement[] | null };

export interface TypedProgram {
  statements: TypedStatement[];
}

const TYPE_LABELS: Record<Type, string> = {
  string: "文字列",
  int32: "整数",
  bool: "真偽",
};

// 変数を作るときに書ける型
const DECLARABLE_TYPES = new Map<string, Type>([["整数", "int32"]]);

const INT32_MIN = -2147483648n;
const INT32_MAX = 2147483647n;

export function check(program: Program): TypedProgram {
  return new Checker().checkProgram(program);
}

class Checker {
  // 字下げの深さごとの変数。後ろほど内側
  private readonly scopes: Map<string, { variable: Variable; line: number }>[] = [new Map()];

  checkProgram(program: Program): TypedProgram {
    return { statements: this.checkStatements(program.statements) };
  }

  private checkStatements(statements: Statement[]): TypedStatement[] {
    return statements.map((statement) => this.checkStatement(statement));
  }

  // 字下げした中身。中で作った変数は、中だけで使える
  private checkBlock(statements: Statement[]): TypedStatement[] {
    this.scopes.push(new Map());
    const result = this.checkStatements(statements);
    this.scopes.pop();
    return result;
  }

  private checkStatement(statement: Statement): TypedStatement {
    switch (statement.kind) {
      case "declare":
        return this.checkDeclare(statement);
      case "assign":
        return this.checkAssign(statement);
      case "call":
        return this.checkCall(statement);
      case "if":
        return this.checkIf(statement);
    }
  }

  private checkDeclare(statement: DeclareStatement): TypedStatement {
    const type = DECLARABLE_TYPES.get(statement.typeName);
    if (type === undefined) {
      throw new KotobunaError(`「${statement.typeName}」はまだ使えません`, statement.typePos);
    }
    // 外にある変数と同じ名前も作れない
    const existing = this.find(statement.name);
    if (existing !== undefined) {
      throw new KotobunaError(
        `「${statement.name}」はもうあります（${existing.line} 行目で作りました）`,
        statement.namePos,
      );
    }

    // 「整数の「x」は「x」」とは書けないように、変数を登録する前に値を調べる
    const variable = { name: statement.name, type, read: false };
    const value = this.checkValueFor(variable, statement.value);
    const line = statement.typePos.line;
    this.scopes[this.scopes.length - 1].set(statement.name, { variable, line });
    return { kind: "declare", variable, value, line };
  }

  private checkAssign(statement: AssignStatement): TypedStatement {
    const variable = this.lookup(statement.name, statement.namePos);
    const value = this.checkValueFor(variable, statement.value);
    return { kind: "assign", variable, value, line: statement.namePos.line };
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

  private checkCondition(expr: Expr): TypedExpr {
    const value = this.checkExpr(expr);
    if (value.type !== "bool") {
      throw new KotobunaError("条件になっていません（例：「N」＞０、「N」が０より大きい）", expr.pos);
    }
    return value;
  }

  // 変数に入れる値。「入力」は変数の型で読むので、ここでだけ使える
  private checkValueFor(variable: Variable, expr: Expr): TypedExpr {
    if (expr.kind === "input") {
      return { kind: "input", type: variable.type, pos: expr.pos };
    }
    const value = this.checkExpr(expr);
    expectType(variable, value, expr);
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

  // 整数どうしは大きさも比べられる。文字列は「等しい」「等しくない」だけ
  private checkCompare(op: CompareOperator, leftExpr: Expr, rightExpr: Expr, pos: Position): TypedExpr {
    const left = this.checkExpr(leftExpr);
    const right = this.checkExpr(rightExpr);
    if (left.type === "bool" || right.type === "bool") {
      throw new KotobunaError("真偽を比べる方法は、まだ決まっていません", pos);
    }
    if (left.type !== right.type) {
      throw new KotobunaError(`${TYPE_LABELS[left.type]}と${TYPE_LABELS[right.type]}は比べられません`, pos);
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

  // 計算に使う値。今は整数だけ
  private checkNumber(expr: Expr): TypedExpr {
    const value = this.checkExpr(expr);
    if (value.type !== "int32") {
      throw new KotobunaError(`${TYPE_LABELS[value.type]}は計算に使えません`, expr.pos);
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

function expectType(variable: Variable, value: TypedExpr, expr: Expr): void {
  if (value.type !== variable.type) {
    throw new KotobunaError(
      `「${variable.name}」は${TYPE_LABELS[variable.type]}なので、${TYPE_LABELS[value.type]}は入れられません`,
      expr.pos,
    );
  }
}
