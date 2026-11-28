import type { Position } from "./error.ts";

export interface StringLiteral {
  kind: "string";
  value: string;
  pos: Position;
}

export interface NumberLiteral {
  kind: "number";
  text: string; // 半角にそろえた数字
  value: bigint;
  pos: Position;
}

// 「」で囲んだ名前
export interface NameRef {
  kind: "name";
  name: string;
  pos: Position;
}

export type BinaryOperator = "+" | "-" | "×" | "÷" | "%";

// 「２＋３」のような計算
export interface BinaryExpr {
  kind: "binary";
  op: BinaryOperator;
  left: Expr;
  right: Expr;
  pos: Position; // 式の始まり
  opPos: Position; // 記号か、計算の言葉の場所
  grouped: boolean; // （）で囲んだか、言葉で書いた計算か。二通りに取れるかを調べるのに使う
}

// 「－５」
export interface NegateExpr {
  kind: "negate";
  operand: Expr;
  pos: Position;
  grouped: boolean;
}

// 標準入力から一つ読む
export interface InputExpr {
  kind: "input";
  pos: Position;
}

export type CompareOperator = "=" | "≠" | "<" | ">" | "≤" | "≥";

// 「「a」＞０」「「a」が０より大きい」のような比べる式
export interface CompareExpr {
  kind: "compare";
  op: CompareOperator;
  left: Expr;
  right: Expr;
  pos: Position;
  opPos: Position; // 記号か、比べる言葉の場所
}

export type LogicOperator = "かつ" | "または";

// 条件を「かつ」「または」でつないだもの
export interface LogicExpr {
  kind: "logic";
  op: LogicOperator;
  left: Expr;
  right: Expr;
  pos: Position;
  opPos: Position;
}

export type Expr =
  | StringLiteral
  | NumberLiteral
  | NameRef
  | BinaryExpr
  | NegateExpr
  | InputExpr
  | CompareExpr
  | LogicExpr;

// 「”こんにちは”を」のように、助詞をつけて渡す値
export interface Argument {
  particle: string; // 「「回数」を１増やす」の「１」のように、助詞のない値は ""
  value: Expr;
  pos: Position; // 助詞の場所
}

// 「”こんにちは”を表示」のような、関数を呼ぶ文
export interface CallStatement {
  kind: "call";
  name: string;
  args: Argument[];
  piped: Expr | null; // 「〜して」で渡された答え
  pos: Position; // 関数の名前の場所
}

// 「整数の「個数」は３」
export interface DeclareStatement {
  kind: "declare";
  typeName: string;
  typePos: Position;
  name: string;
  namePos: Position;
  value: Expr;
}

// 「「個数」を５にする」
export interface AssignStatement {
  kind: "assign";
  name: string;
  namePos: Position;
  value: Expr;
}

// 「もし〜なら」「違えばもし〜なら」の一つ一つ
export interface IfBranch {
  condition: Expr;
  body: Statement[];
  pos: Position; // 「もし」の場所
}

// 「もし〜なら」から「違えば」まで
export interface IfStatement {
  kind: "if";
  branches: IfBranch[];
  elseBody: Statement[] | null;
}

export type Statement = CallStatement | DeclareStatement | AssignStatement | IfStatement;

export interface Program {
  statements: Statement[];
}
