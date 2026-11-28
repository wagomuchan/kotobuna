import type { Position } from "./error.ts";

export interface StringLiteral {
  kind: "string";
  value: string;
  pos: Position;
}

// 「」で囲んだ名前
export interface NameRef {
  kind: "name";
  name: string;
  pos: Position;
}

export type Expr = StringLiteral | NameRef;

// 「”こんにちは”を」のように、助詞をつけて関数に渡す値
export interface Argument {
  particle: string;
  value: Expr;
  pos: Position; // 助詞の場所
}

// 「”こんにちは”を表示」のような、関数を呼ぶ文
export interface CallStatement {
  kind: "call";
  name: string;
  args: Argument[];
  pos: Position; // 関数の名前の場所
}

export type Statement = CallStatement;

export interface Program {
  statements: Statement[];
}
