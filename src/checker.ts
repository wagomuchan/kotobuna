import type { AssignStatement, CallStatement, DeclareStatement, Expr, Program, Statement } from "./ast.ts";
import { KotobunaError, type Position } from "./error.ts";

// 型チェックを済ませたあとの形。C の出力はこれだけを見る

export type Type = "string" | "int32";

export interface Variable {
  name: string;
  type: Type;
}

export type TypedExpr =
  | { kind: "string"; type: "string"; value: string }
  | { kind: "int"; type: "int32"; value: bigint }
  | { kind: "variable"; type: Type; variable: Variable };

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

    // 「整数の「x」は「x」」とは書けないように、値を先に調べる
    const value = this.checkExpr(statement.value);
    const variable = { name: statement.name, type };
    expectType(variable, value, statement.value);
    const line = statement.typePos.line;
    this.variables.set(statement.name, { variable, line });
    return { kind: "declare", variable, value, line };
  }

  private checkAssign(statement: AssignStatement): TypedStatement {
    const variable = this.lookup(statement.name, statement.namePos);
    const value = this.checkExpr(statement.value);
    expectType(variable, value, statement.value);
    return { kind: "assign", variable, value, line: statement.namePos.line };
  }

  private checkCall(statement: CallStatement): TypedStatement {
    if (statement.name === "表示") {
      return this.checkPrint(statement);
    }
    throw new KotobunaError(`「${statement.name}」という関数はありません`, statement.pos);
  }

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
    if (target === null) {
      throw new KotobunaError("「表示」には、表示するものを「を」で渡してください", statement.pos);
    }
    return { kind: "print", value: this.checkExpr(target), line: statement.pos.line };
  }

  private checkExpr(expr: Expr): TypedExpr {
    switch (expr.kind) {
      case "string":
        return { kind: "string", type: "string", value: expr.value };
      case "number":
        if (expr.value > INT32_MAX) {
          throw new KotobunaError(`${expr.text} は大きすぎて整数に入りません`, expr.pos);
        }
        return { kind: "int", type: "int32", value: expr.value };
      case "name": {
        const variable = this.lookup(expr.name, expr.pos);
        return { kind: "variable", type: variable.type, variable };
      }
    }
  }

  private lookup(name: string, pos: Position): Variable {
    const entry = this.variables.get(name);
    if (entry === undefined) {
      throw new KotobunaError(`「${name}」という変数はありません`, pos);
    }
    return entry.variable;
  }
}

function expectType(variable: Variable, value: TypedExpr, expr: Expr): void {
  if (value.type !== variable.type) {
    throw new KotobunaError(
      `「${variable.name}」は${TYPE_LABELS[variable.type]}なので、${TYPE_LABELS[value.type]}は入れられません`,
      expr.pos,
    );
  }
}
