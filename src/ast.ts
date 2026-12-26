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

// 「１．５」
export interface DecimalLiteral {
  kind: "decimal";
  text: string; // 半角にそろえた形（「1.5」）
  value: number;
  pos: Position;
}

// 「真」「偽」
export interface BoolLiteral {
  kind: "bool";
  value: boolean;
  pos: Position;
}

// 「「合格」でない」のような打ち消し
export interface NotExpr {
  kind: "not";
  operand: Expr;
  pos: Position;
}

// 「」で囲んだ名前
export interface NameRef {
  kind: "name";
  name: string;
  pos: Position;
}

export type ArithmeticOperator = "+" | "-" | "×" | "÷" | "%";
export type BinaryOperator = ArithmeticOperator | "つなげる";

// 「２＋３」のような計算と、「「S」に”!”をつなげる」
export interface BinaryExpr {
  kind: "binary";
  op: BinaryOperator;
  left: Expr;
  right: Expr;
  pos: Position; // 式の始まり
  opPos: Position; // 記号か、計算の言葉の場所
  grouped: boolean; // （）で囲んだか、言葉で書いた計算か。二通りに取れるかを調べるのに使う
  // 「和」などが「と」でさかのぼって集めた値か。文字列などが入ったとき、かっこを案内するのに使う
  leftGathered?: Gathered;
  rightGathered?: Gathered;
}

// 「１と２と３の和」の「１」のように、「和」「積」「〜した答え」が「と」でさかのぼって集めた値
export interface Gathered {
  word: string; // 「和」「足した答え」など
  example: string; // 「「a」と「b」の和」など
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

// 「「A」の「i」番目」
export interface IndexExpr {
  kind: "index";
  array: Expr;
  index: Expr;
  pos: Position; // 配列の場所
  counterPos: Position; // 「番目」の場所
}

// 「「S」の２番目から４番目まで」。文字列の一部
export interface SliceExpr {
  kind: "slice";
  value: Expr;
  from: Expr;
  to: Expr;
  pos: Position; // 文字列の場所
  counterPos: Position; // 一つ目の「番目」の場所
}

// 「「文字」が「英字」の何番目か」。前から探して、いちばん前に見つかった場所
export interface SearchExpr {
  kind: "search";
  needle: Expr;
  haystack: Expr;
  pos: Position; // 探すものの場所
  wordPos: Position; // 「何番目」の場所
}

// 「「A」の個数」「「A」の長さ」「「A」のサイズ」
export interface LengthExpr {
  kind: "length";
  array: Expr;
  word: string;
  pos: Position; // 配列の場所
  wordPos: Position; // 「個数」などの場所
}

// 「５を二乗した答え」「５００を税込計算して」のような、自分で作った関数を呼ぶ式
export interface CallExpr {
  kind: "call";
  name: string;
  args: Argument[];
  piped: Expr | null; // 「〜して」で渡された答え
  pos: Position; // 関数の名前の場所
}

// 「整数に変換」の「整数」。型の名前を値として書く
export interface TypeRefExpr {
  kind: "typeRef";
  typeName: string;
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
  | DecimalLiteral
  | BoolLiteral
  | NotExpr
  | NameRef
  | BinaryExpr
  | NegateExpr
  | InputExpr
  | IndexExpr
  | SliceExpr
  | SearchExpr
  | LengthExpr
  | CallExpr
  | TypeRefExpr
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

// 「２０００００個の整数の「A」」「「N」個の整数の「A」は５」
export interface ArrayDeclareStatement {
  kind: "declareArray";
  size: Expr;
  typeName: string;
  typePos: Position;
  name: string;
  namePos: Position;
  value: Expr | null; // 書かなければ 0
}

// 「「個数」を５にする」「「A」の１番目を５にする」
export interface AssignStatement {
  kind: "assign";
  target: NameRef | IndexExpr;
  value: Expr;
}

// 「「A」を小さい順に並べる」「「A」を大きい順に並べる」
export interface SortStatement {
  kind: "sort";
  target: Expr;
  descending: boolean;
  pos: Position; // 「並べる」の場所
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

// 「５回繰り返す」
export interface RepeatStatement {
  kind: "repeat";
  count: Expr;
  body: Statement[];
}

// 「整数の「i」を１から「N」まで繰り返す」
export interface ForStatement {
  kind: "for";
  typeName: string;
  typePos: Position;
  name: string;
  namePos: Position;
  from: Expr;
  to: Expr;
  step: Expr | null; // 「〇ずつ」。書かなければ 1
  down: boolean; // 「減らしながら」
  body: Statement[];
}

// 「「合計」が１００より小さい間」
export interface WhileStatement {
  kind: "while";
  condition: Expr;
  body: Statement[];
  pos: Position;
}

// 「抜ける」
export interface BreakStatement {
  kind: "break";
  word: string;
  pos: Position;
}

// 「飛ばす」「次へ」「続ける」
export interface ContinueStatement {
  kind: "continue";
  word: string;
  pos: Position;
}

// 「「x」を返す」と、値を返さない関数の「終わる」（value は null）
export interface ReturnStatement {
  kind: "return";
  value: Expr | null;
  word: string;
  pos: Position;
}

// 引数。「整数の「x」を」「整数の配列の「A」に」
export interface FunctionParam {
  typeName: string;
  typePos: Position;
  array: boolean;
  name: string;
  namePos: Position;
  particle: string;
  particlePos: Position;
}

// 「〜して整数を返すとは」「〜するとは」で作る関数
export interface FunctionDefinition {
  name: string;
  namePos: Position;
  params: FunctionParam[];
  returnType: { typeName: string; pos: Position } | null; // 値を返さない関数は null
  body: Statement[];
  order: number; // いちばん外の文のうち、この定義より前にあった数
}

export type Statement =
  | ReturnStatement
  | CallStatement
  | DeclareStatement
  | ArrayDeclareStatement
  | AssignStatement
  | SortStatement
  | IfStatement
  | RepeatStatement
  | ForStatement
  | WhileStatement
  | BreakStatement
  | ContinueStatement;

export interface Program {
  functions: FunctionDefinition[];
  statements: Statement[];
}
