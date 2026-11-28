import type { CallStatement, Expr, Program, Statement } from "./ast.ts";
import { KotobunaError } from "./error.ts";

// 型チェックを済ませたあとの形。C の出力はこれだけを見る
export interface TypedString {
  kind: "string";
  value: string;
}

export type TypedExpr = TypedString;

export interface PrintStatement {
  kind: "print";
  value: TypedExpr;
  line: number;
}

export type TypedStatement = PrintStatement;

export interface TypedProgram {
  statements: TypedStatement[];
}

export function check(program: Program): TypedProgram {
  return { statements: program.statements.map(checkStatement) };
}

function checkStatement(statement: Statement): TypedStatement {
  if (statement.name === "表示") {
    return checkPrint(statement);
  }
  throw new KotobunaError(`「${statement.name}」という関数はありません`, statement.pos);
}

function checkPrint(statement: CallStatement): PrintStatement {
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
  return { kind: "print", value: checkExpr(target), line: statement.pos.line };
}

function checkExpr(expr: Expr): TypedExpr {
  switch (expr.kind) {
    case "string":
      return { kind: "string", value: expr.value };
    case "name":
      throw new KotobunaError(`「${expr.name}」という変数はありません`, expr.pos);
  }
}
