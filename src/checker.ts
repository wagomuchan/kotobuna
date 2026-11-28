import type {
  AssignStatement,
  BinaryOperator,
  CallStatement,
  DeclareStatement,
  Expr,
  Program,
  Statement,
} from "./ast.ts";
import { KotobunaError, type Position } from "./error.ts";

// 型チェックを済ませたあとの形。C の出力はこれだけを見る

export type Type = "string" | "int32";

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
  | { kind: "input"; type: Type; pos: Position };

export type TypedStatement =
  | { kind: "declare"; variable: Variable; value: TypedExpr; line: number }
  | { kind: "assign"; variable: Variable; value: TypedExpr; line: number }
  | { kind: "print"; value: TypedExpr; line: number };

export interface TypedProgram {
  statements: TypedStatement[];
}

const TYPE_LABELS: Record<Type, string> = {
  string: "文字列",
  int32: "整数",
};

// 変数を作るときに書ける型
const DECLARABLE_TYPES = new Map<string, Type>([["整数", "int32"]]);

const INT32_MIN = -2147483648n;
const INT32_MAX = 2147483647n;

export function check(program: Program): TypedProgram {
  return new Checker().checkProgram(program);
}

class Checker {
  private readonly variables = new Map<string, { variable: Variable; line: number }>();

  checkProgram(program: Program): TypedProgram {
    return { statements: program.statements.map((statement) => this.checkStatement(statement)) };
  }

  private checkStatement(statement: Statement): TypedStatement {
    switch (statement.kind) {
      case "declare":
        return this.checkDeclare(statement);
      case "assign":
        return this.checkAssign(statement);
      case "call":
        return this.checkCall(statement);
    }
  }

  private checkDeclare(statement: DeclareStatement): TypedStatement {
    const type = DECLARABLE_TYPES.get(statement.typeName);
    if (type === undefined) {
      throw new KotobunaError(`「${statement.typeName}」はまだ使えません`, statement.typePos);
    }
    const existing = this.variables.get(statement.name);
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
    this.variables.set(statement.name, { variable, line });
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
    return { kind: "print", value: this.checkExpr(target), line: statement.pos.line };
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
    }
  }

  // 計算に使う値。今は整数だけ
  private checkNumber(expr: Expr): TypedExpr {
    const value = this.checkExpr(expr);
    if (value.type !== "int32") {
      throw new KotobunaError(`${TYPE_LABELS[value.type]}は計算に使えません`, expr.pos);
    }
    return value;
  }

  private lookup(name: string, pos: Position): Variable {
    const entry = this.variables.get(name);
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
