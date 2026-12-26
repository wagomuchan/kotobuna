import type {
  Argument,
  ArrayDeclareStatement,
  AssignStatement,
  ArithmeticOperator,
  CallStatement,
  CompareOperator,
  DeclareStatement,
  Expr,
  ForStatement,
  FunctionDefinition,
  Gathered,
  IfStatement,
  IndexExpr,
  LogicOperator,
  Program,
  SortStatement,
  Statement,
} from "./ast.ts";
import { KotobunaError, type KotobunaWarning, type Position } from "./error.ts";

// 型チェックを済ませたあとの形。C の出力はこれだけを見る

// 一つの値の型
export type IntType = "int32" | "int64";
export type NumericType = IntType | "float64"; // 計算に使える型
export type ScalarType = "string" | NumericType | "bool";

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
  readonly: "counter" | "parameter" | null; // 繰り返しで数える変数と引数は、書き換えられない
}

// 関数。引数は定義に書いた順
export interface FunctionInfo {
  name: string;
  params: { name: string; type: Type; particle: string }[];
  returnType: ScalarType | null; // 値を返さない関数は null
}

// 関数を呼ぶところ。args は、計算する順（「〜して」の答え、そのあとソースに書いた順）
export interface TypedCall {
  function: FunctionInfo;
  args: { paramIndex: number; value: TypedExpr }[];
}

export interface TypedFunction {
  info: FunctionInfo;
  params: Variable[];
  body: TypedStatement[];
  mayEndWithoutReturn: boolean; // 「返す」を通らずに終わる道があるか
  pos: Position;
}

export type TypedExpr =
  | { kind: "string"; type: "string"; value: string }
  | { kind: "int"; type: IntType; value: bigint }
  | { kind: "float"; type: "float64"; value: number; text: string }
  | { kind: "bool"; type: "bool"; value: boolean }
  | { kind: "not"; type: "bool"; operand: TypedExpr }
  | { kind: "variable"; type: Type; variable: Variable }
  | { kind: "index"; type: ScalarType; variable: Variable; index: TypedExpr; pos: Position }
  | { kind: "charAt"; type: "string"; value: TypedExpr; name: string; index: TypedExpr; pos: Position } // 文字列の「〇番目」
  | { kind: "slice"; type: "string"; value: TypedExpr; name: string; from: TypedExpr; to: TypedExpr; pos: Position }
  | { kind: "search"; type: "int32"; needle: TypedExpr; haystack: TypedExpr } // 見つかった場所。なければ 0
  | { kind: "stringLength"; type: "int32"; value: TypedExpr } // 文字列の長さ
  | { kind: "length"; type: "int32"; variable: Variable }
  | { kind: "call"; type: ScalarType; call: TypedCall }
  | { kind: "convert"; type: ScalarType; value: TypedExpr; pos: Position }
  | { kind: "binary"; type: NumericType; op: ArithmeticOperator; left: TypedExpr; right: TypedExpr; pos: Position }
  | { kind: "concat"; type: "string"; left: TypedExpr; right: TypedExpr; pos: Position }
  | { kind: "negate"; type: NumericType; operand: TypedExpr; pos: Position }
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
  | { kind: "print"; values: TypedExpr[]; line: number } // 空白で区切って 1 行に表示する
  | { kind: "sort"; variable: Variable; descending: boolean; line: number }
  | { kind: "call"; call: TypedCall; line: number }
  | { kind: "evaluate"; value: TypedExpr; line: number } // 答えを使わない「変換」
  | { kind: "return"; value: TypedExpr | null; line: number }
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
  functions: TypedFunction[];
  statements: TypedStatement[];
}

const SCALAR_LABELS: Record<ScalarType, string> = {
  string: "文字列",
  int32: "整数",
  int64: "64ビット整数",
  float64: "小数",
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

// from の値を to に入れられるか。整数は 64 ビット整数に自動でそろえる（逆はしない）
function assignable(from: Type, to: Type): boolean {
  return sameType(from, to) || (from === "int32" && to === "int64");
}

function isInt(type: Type): type is IntType {
  return type === "int32" || type === "int64";
}

function isNumeric(type: Type): type is NumericType {
  return isInt(type) || type === "float64";
}

// 混ぜて計算したときの型。小数があれば小数、64 ビット整数があれば 64 ビット整数
function widerType(a: NumericType, b: NumericType): NumericType {
  if (a === "float64" || b === "float64") {
    return "float64";
  }
  return a === "int64" || b === "int64" ? "int64" : "int32";
}

// 最初から用意されている言葉。自分で作る関数の名前には使えない
const BUILTIN_NAMES = new Set([
  "表示", "入力", "変換", "和", "積", "商", "個数", "サイズ", "結果", "値", "配列", "間", "以上", "以下", "未満",
  "整数", "64ビット整数", "小数", "真偽", "文字列",
]);

// 変数を作るときに書ける型
const DECLARABLE_TYPES = new Map<string, ScalarType>([
  ["整数", "int32"],
  ["64ビット整数", "int64"],
  ["小数", "float64"],
  ["真偽", "bool"],
  ["文字列", "string"],
]);

const INT32_MIN = -2147483648n;
const INT32_MAX = 2147483647n;
const INT64_MIN = -9223372036854775808n;
const INT64_MAX = 9223372036854775807n;

export function check(program: Program): { program: TypedProgram; warnings: KotobunaWarning[] } {
  const checker = new Checker();
  const typed = checker.checkProgram(program);
  // 警告は、ソースの上から順に出す
  const warnings = checker.warnings.toSorted((a, b) => a.pos.line - b.pos.line || a.pos.column - b.pos.column);
  return { program: typed, warnings };
}

// 字下げの深さごとの変数。pos は作った場所（引数と、数えるための変数は null）
interface ScopeEntry {
  variable: Variable;
  line: number;
  pos: Position | null;
}

type Scope = Map<string, ScopeEntry>;

class Checker {
  readonly warnings: KotobunaWarning[] = [];
  // 字下げの深さごとの変数。後ろほど内側
  private scopes: Scope[] = [new Map()];
  private loopDepth = 0; // いくつの繰り返しの中にいるか
  private readonly functions = new Map<string, FunctionInfo>();
  private currentFunction: FunctionInfo | null = null; // 今調べている関数。いちばん外では null
  private readonly mainScope = this.scopes[0]; // 関数の中から外の変数を使おうとしたときの案内に使う

  checkProgram(program: Program): TypedProgram {
    for (const definition of program.functions) {
      this.registerFunction(definition);
    }
    // エラーがソースの順に出るように、関数はいちばん外の文と並べて調べる
    const statements: TypedStatement[] = [];
    const functions: TypedFunction[] = [];
    let next = 0;
    program.statements.forEach((statement, index) => {
      while (next < program.functions.length && program.functions[next].order <= index) {
        functions.push(this.checkFunction(program.functions[next]));
        next++;
      }
      statements.push(this.checkStatement(statement));
    });
    for (; next < program.functions.length; next++) {
      functions.push(this.checkFunction(program.functions[next]));
    }
    this.warnUnused(this.scopes[0]);
    return { functions, statements };
  }

  private registerFunction(definition: FunctionDefinition): void {
    if (BUILTIN_NAMES.has(definition.name)) {
      throw new KotobunaError(
        `「${definition.name}」は最初から用意されている言葉なので、関数の名前には使えません`,
        definition.namePos,
      );
    }
    if (this.functions.has(definition.name)) {
      throw new KotobunaError(`「${definition.name}」という関数は、もうあります`, definition.namePos);
    }
    const params = definition.params.map((param) => {
      const element = this.declarableType(param.typeName, param.typePos);
      const type: Type = param.array ? { kind: "array", element } : element;
      return { name: param.name, type, particle: param.particle };
    });
    definition.params.forEach((param, i) => {
      if (definition.params.findIndex((other) => other.name === param.name) !== i) {
        throw new KotobunaError(`引数の「${param.name}」が二つあります`, param.namePos);
      }
    });
    const returnType =
      definition.returnType === null
        ? null
        : this.declarableType(definition.returnType.typeName, definition.returnType.pos);
    this.functions.set(definition.name, { name: definition.name, params, returnType });
  }

  // 関数の中では、引数と中で作った変数だけを使える
  private checkFunction(definition: FunctionDefinition): TypedFunction {
    const info = this.functions.get(definition.name);
    if (info === undefined) {
      throw new Error("登録したはず");
    }
    const outer = { scopes: this.scopes, loopDepth: this.loopDepth };
    const params: Variable[] = info.params.map((param) => ({
      name: param.name,
      type: param.type,
      read: false,
      readonly: "parameter",
    }));
    const line = definition.namePos.line;
    this.scopes = [new Map(params.map((variable) => [variable.name, { variable, line, pos: null }]))];
    this.loopDepth = 0;
    this.currentFunction = info;

    const body = this.checkStatements(definition.body);
    this.warnUnused(this.scopes[0]);
    const mayEndWithoutReturn = info.returnType !== null && !definitelyReturns(body);
    if (mayEndWithoutReturn) {
      this.warnings.push({
        message: `「${info.name}」が、値を返さずに終わることがあります`,
        pos: definition.namePos,
      });
    }

    this.scopes = outer.scopes;
    this.loopDepth = outer.loopDepth;
    this.currentFunction = null;
    return { info, params, body, mayEndWithoutReturn, pos: definition.namePos };
  }

  private checkStatements(statements: Statement[]): TypedStatement[] {
    return statements.map((statement) => this.checkStatement(statement));
  }

  // 字下げした中身。中で作った変数は、中だけで使える。counter は繰り返しで数えるための変数
  private checkBlock(
    statements: Statement[],
    counter: { variable: Variable; line: number } | null = null,
  ): TypedStatement[] {
    const scope: Scope = new Map();
    if (counter !== null) {
      scope.set(counter.variable.name, { ...counter, pos: null });
    }
    this.scopes.push(scope);
    const result = this.checkStatements(statements);
    this.scopes.pop();
    this.warnUnused(scope);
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
      case "sort":
        return this.checkSort(statement);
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
      case "return":
        return this.checkReturn(statement.value, statement.word, statement.pos);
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
    const variable: Variable = { name: statement.name, type, read: false, readonly: null };
    const value = this.checkValueFor(type, statement.value, `「${statement.name}」`);
    const line = statement.typePos.line;
    this.addVariable(variable, line, statement.namePos);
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
    const variable: Variable = { name: statement.name, type: { kind: "array", element }, read: false, readonly: null };
    const line = statement.size.pos.line;
    this.addVariable(variable, line, statement.namePos);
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

  private addVariable(variable: Variable, line: number, pos: Position): void {
    this.scopes[this.scopes.length - 1].set(variable.name, { variable, line, pos });
  }

  // 作ったのに一度も値を読まなかった変数を知らせる（引数と、数えるための変数は知らせない）
  private warnUnused(scope: Scope): void {
    for (const { variable, pos } of scope.values()) {
      if (pos !== null && !variable.read) {
        this.warnings.push({ message: `「${variable.name}」を作りましたが、一度も使っていません`, pos });
      }
    }
  }

  private checkAssign(statement: AssignStatement): TypedStatement {
    const target = statement.target;
    const line = target.pos.line;
    if (target.kind === "index") {
      if (this.isStringVariable(target.array)) {
        throw new KotobunaError(
          "文字列の「〇番目」の 1 文字だけを書き換えることはできません（まるごと入れ替えるときは「「S」を〜にする」）",
          target.pos,
        );
      }
      const element = this.checkIndex(target);
      if (element.variable.readonly === "parameter") {
        throw new KotobunaError(`「${element.variable.name}」は引数なので、中身も書き換えられません`, target.pos);
      }
      const value = this.checkValueFor(element.type, statement.value, `「${element.variable.name}」の要素`);
      return {
        kind: "assign",
        target: { kind: "index", variable: element.variable, index: element.index, pos: element.pos },
        value,
        line,
      };
    }

    const variable = this.lookup(target.name, target.pos);
    if (variable.readonly === "counter") {
      throw new KotobunaError(
        `「${target.name}」は数えるための変数なので、繰り返しの中では書き換えられません`,
        target.pos,
      );
    }
    if (variable.readonly === "parameter") {
      throw new KotobunaError(`「${target.name}」は引数なので、関数の中では書き換えられません`, target.pos);
    }
    if (typeof variable.type !== "string") {
      throw new KotobunaError("配列をまるごと書き換える方法は、まだ決まっていません", target.pos);
    }
    const value = this.checkValueFor(variable.type, statement.value, `「${target.name}」`);
    return { kind: "assign", target: { kind: "variable", variable }, value, line };
  }

  // 「「A」を小さい順に並べる」。整数・64 ビット整数・小数・文字列の配列を、そのまま書き換える
  private checkSort(statement: SortStatement): TypedStatement {
    const target = statement.target;
    if (target.kind !== "name") {
      throw new KotobunaError("並べられるのは、「」で名前を書いた配列だけです", target.pos);
    }
    const variable = this.lookup(target.name, target.pos);
    if (typeof variable.type === "string") {
      throw new KotobunaError(`「${target.name}」は配列ではないので、並べられません`, target.pos);
    }
    if (variable.readonly === "parameter") {
      throw new KotobunaError(`「${target.name}」は引数なので、中身も書き換えられません`, target.pos);
    }
    if (variable.type.element === "bool") {
      throw new KotobunaError("真偽の配列は並べられません", target.pos);
    }
    variable.read = true;
    return { kind: "sort", variable, descending: statement.descending, line: statement.pos.line };
  }

  private checkCall(statement: CallStatement): TypedStatement {
    if (statement.name === "表示") {
      return this.checkPrint(statement);
    }
    if (statement.name === "変換") {
      this.warnings.push({ message: "「変換」の答えを使っていません", pos: statement.pos });
      const value = this.checkConvert(statement.args, statement.piped, statement.pos);
      return { kind: "evaluate", value, line: statement.pos.line };
    }
    const call = this.resolveCall(statement.name, statement.args, statement.piped, statement.pos);
    if (call.function.returnType !== null) {
      this.warnings.push({ message: `「${statement.name}」の答えを使っていません`, pos: statement.pos });
    }
    return { kind: "call", call, line: statement.pos.line };
  }

  // 助詞を見て、引数に値を当てはめる。「〜して」の答えは、空いている場所に入る
  private resolveCall(name: string, args: Argument[], piped: Expr | null, pos: Position): TypedCall {
    const info = this.functions.get(name);
    if (info === undefined) {
      throw new KotobunaError(`「${name}」という関数はありません`, pos);
    }
    const assigned = new Map<string, Expr>();
    for (const arg of args) {
      if (!info.params.some((param) => param.particle === arg.particle)) {
        throw new KotobunaError(`「${name}」に「${arg.particle}」で渡せるものはありません`, arg.pos);
      }
      if (assigned.has(arg.particle)) {
        throw new KotobunaError(`「${name}」に「${arg.particle}」で渡すものが二つあります`, arg.pos);
      }
      assigned.set(arg.particle, arg.value);
    }
    const missing = info.params.filter((param) => !assigned.has(param.particle));

    const order: { particle: string; expr: Expr }[] = [];
    if (piped !== null) {
      if (missing.length === 0) {
        throw new KotobunaError(`「${name}」には、前の答えを入れる場所がありません`, pos);
      }
      if (missing.length > 1) {
        throw new KotobunaError(`前の答えを「${name}」のどこに入れるのか、二通りに取れます`, pos);
      }
      order.push({ particle: missing[0].particle, expr: piped });
    } else if (missing.length > 0) {
      throw new KotobunaError(`「${name}」には、「${missing[0].particle}」で渡すものも必要です`, pos);
    }
    order.push(...args.map((arg) => ({ particle: arg.particle, expr: arg.value })));

    return {
      function: info,
      args: order.map(({ particle, expr }) => {
        const paramIndex = info.params.findIndex((param) => param.particle === particle);
        const param = info.params[paramIndex];
        return { paramIndex, value: this.checkValueFor(param.type, expr, `「${name}」の引数「${param.name}」`, false) };
      }),
    };
  }

  // 「〜を整数に変換」。「を」が変える値、「に」が変える先の型。「〜して」の答えは「を」に入る
  private checkConvert(args: Argument[], piped: Expr | null, pos: Position): TypedExpr {
    let valueExpr: Expr | null = piped;
    let typeExpr: Expr | null = null;
    for (const arg of args) {
      if (arg.particle === "を" && valueExpr === null) {
        valueExpr = arg.value;
      } else if (arg.particle === "に" && typeExpr === null) {
        typeExpr = arg.value;
      } else {
        throw new KotobunaError(`「変換」に「${arg.particle}」で渡せるものはありません`, arg.pos);
      }
    }
    if (typeExpr === null) {
      throw new KotobunaError("「変換」には、何に変換するか（「整数に」など）が必要です", pos);
    }
    if (typeExpr.kind !== "typeRef") {
      throw new KotobunaError("「変換」の「に」には、型の名前を書いてください（例：整数に変換）", typeExpr.pos);
    }
    if (valueExpr === null) {
      throw new KotobunaError("「変換」には、変換する値を「を」で渡してください", pos);
    }
    const target = this.declarableType(typeExpr.typeName, typeExpr.pos);
    const value = this.checkExpr(valueExpr);
    // 数どうし、数や真偽から文字列、文字列から数へ変換できる
    const convertible =
      value.type === target ||
      (isNumeric(value.type) && isNumeric(target)) ||
      (target === "string" && (isNumeric(value.type) || value.type === "bool")) ||
      (value.type === "string" && isNumeric(target));
    if (!convertible) {
      throw new KotobunaError(`${typeLabel(value.type)}は${typeLabel(target)}に変換できません`, valueExpr.pos);
    }
    return { kind: "convert", type: target, value, pos };
  }

  // 「返す」と「終わる」（value が null）
  private checkReturn(value: Expr | null, word: string, pos: Position): TypedStatement {
    const info = this.currentFunction;
    if (info === null) {
      throw new KotobunaError(`「${word}」は関数の中でだけ使えます`, pos);
    }
    if (value === null) {
      if (info.returnType !== null) {
        throw new KotobunaError(`「${info.name}」は値を返す関数なので、「〜を返す」で終わってください`, pos);
      }
      return { kind: "return", value: null, line: pos.line };
    }
    if (info.returnType === null) {
      throw new KotobunaError(
        `「${info.name}」は値を返さない関数なので、「返す」は使えません（途中で終わるときは「終わる」）`,
        pos,
      );
    }
    const typed = this.checkExpr(value);
    const label = `「${info.name}」の返す値`;
    if (!assignable(typed.type, info.returnType) && !(typed.kind === "int" && info.returnType === "float64")) {
      throw new KotobunaError(
        `「${info.name}」は${typeLabel(info.returnType)}を返す関数なので、${typeLabel(typed.type)}は返せません`,
        value.pos,
      );
    }
    return { kind: "return", value: coerce(typed, info.returnType, value, label), line: pos.line };
  }

  // 「表示」は「を」の場所を一つ持ち、「と」でいくつでもつなげられる。「〜して」で渡された答えは「を」に入る
  // 並べた順に、空白で区切って 1 行に表示する
  private checkPrint(statement: CallStatement): TypedStatement {
    const targets: Expr[] = [];
    let hasTarget = false;
    for (const arg of statement.args) {
      if (arg.particle === "を") {
        if (hasTarget) {
          throw new KotobunaError("「表示」に「を」で渡すものが二つあります", arg.pos);
        }
        hasTarget = true;
      } else if (arg.particle !== "と") {
        throw new KotobunaError(`「表示」に「${arg.particle}」で渡せるものはありません`, arg.pos);
      }
      targets.push(arg.value);
    }
    if (statement.piped !== null) {
      if (hasTarget) {
        throw new KotobunaError("「表示」の「を」の場所がもう埋まっているので、前の答えを入れる場所がありません", statement.pos);
      }
      targets.unshift(statement.piped);
      hasTarget = true;
    }
    if (!hasTarget) {
      throw new KotobunaError("「表示」には、表示するものを「を」で渡してください", statement.pos);
    }
    return { kind: "print", values: targets.map((target) => this.checkExpr(target)), line: statement.pos.line };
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
    if (!isInt(type)) {
      throw new KotobunaError("数えながら繰り返すときの変数は、整数か64ビット整数にしてください", statement.typePos);
    }
    const label = typeLabel(type);
    const from = this.checkInteger(statement.from, `始めの数は${label}で書いてください`, type);
    const to = this.checkInteger(statement.to, `終わりの数は${label}で書いてください`, type);
    const step =
      statement.step === null ? null : this.checkInteger(statement.step, `「ずつ」の数は${label}で書いてください`, type);
    const variable: Variable = { name: statement.name, type, read: false, readonly: "counter" };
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
  private checkValueFor(type: Type, expr: Expr, name: string, allowInput = true): TypedExpr {
    if (allowInput && expr.kind === "input" && type === "bool") {
      throw new KotobunaError("真偽は入力から読めません", expr.pos);
    }
    if (allowInput && expr.kind === "input" && typeof type === "string") {
      return { kind: "input", type, pos: expr.pos };
    }
    return coerce(this.checkExpr(expr), type, expr, name);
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
      case "decimal":
        return { kind: "float", type: "float64", value: expr.value, text: expr.text };
      case "bool":
        return { kind: "bool", type: "bool", value: expr.value };
      case "not": {
        const operand = this.checkExpr(expr.operand);
        if (operand.type !== "bool") {
          throw new KotobunaError(`${typeLabel(operand.type)}は打ち消せません（「でない」は真偽や条件につけます）`, expr.pos);
        }
        return { kind: "not", type: "bool", operand };
      }
      case "name": {
        const variable = this.lookup(expr.name, expr.pos);
        variable.read = true;
        return { kind: "variable", type: variable.type, variable };
      }
      case "index": {
        if (expr.array.kind === "name" && !this.isStringVariable(expr.array)) {
          return this.checkIndex(expr);
        }
        // 文字列の「〇番目」。「「A」の１番目の２番目」のように、文字列の配列の要素にも使える
        const value = this.checkExpr(expr.array);
        if (value.type !== "string") {
          throw new KotobunaError("配列の中に配列を入れる書き方は、まだ使えません", expr.counterPos);
        }
        const name = expr.array.kind === "name" ? expr.array.name : "文字列";
        const index = this.checkInteger(expr.index, "「〇番目」の数は整数で書いてください");
        return { kind: "charAt", type: "string", value, name, index, pos: expr.pos };
      }
      case "slice": {
        const value = this.checkExpr(expr.value);
        if (value.type !== "string") {
          throw new KotobunaError("「〇番目から〇番目まで」で取り出せるのは、文字列の一部だけです", expr.counterPos);
        }
        const name = expr.value.kind === "name" ? expr.value.name : "文字列";
        const from = this.checkInteger(expr.from, "「〇番目」の数は整数で書いてください");
        const to = this.checkInteger(expr.to, "「〇番目」の数は整数で書いてください");
        return { kind: "slice", type: "string", value, name, from, to, pos: expr.pos };
      }
      case "search": {
        const needle = this.checkExpr(expr.needle);
        const haystack = this.checkExpr(expr.haystack);
        if (typeof haystack.type !== "string") {
          throw new KotobunaError("配列の中を「何番目か」で探すことは、まだできません", expr.wordPos);
        }
        if (haystack.type !== "string") {
          throw new KotobunaError(`「何番目か」で探せるのは文字列の中だけです（${typeLabel(haystack.type)}の中は探せません）`, expr.wordPos);
        }
        if (needle.type !== "string") {
          throw new KotobunaError(`探すものは文字列で書いてください（${typeLabel(needle.type)}は探せません）`, expr.pos);
        }
        return { kind: "search", type: "int32", needle, haystack };
      }
      case "typeRef":
        throw new KotobunaError(`型の名前「${expr.typeName}」は、「〜を${expr.typeName}に変換」のときだけ書けます`, expr.pos);
      case "call": {
        if (expr.name === "表示") {
          throw new KotobunaError("「表示」は値を返さないので、答えとして使えません", expr.pos);
        }
        if (expr.name === "変換") {
          return this.checkConvert(expr.args, expr.piped, expr.pos);
        }
        const call = this.resolveCall(expr.name, expr.args, expr.piped, expr.pos);
        if (call.function.returnType === null) {
          throw new KotobunaError(`「${expr.name}」は値を返さないので、答えとして使えません`, expr.pos);
        }
        return { kind: "call", type: call.function.returnType, call };
      }
      case "length": {
        if (expr.array.kind !== "name") {
          // 「「A」の１番目の長さ」のように、文字列の配列の要素の長さ
          const value = this.checkExpr(expr.array);
          if (value.type !== "string") {
            throw new KotobunaError("配列の中に配列を入れる書き方は、まだ使えません", expr.wordPos);
          }
          return { kind: "stringLength", type: "int32", value };
        }
        const variable = this.lookup(expr.array.name, expr.array.pos);
        if (typeof variable.type === "string" && variable.type !== "string") {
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
        if (expr.operand.kind === "decimal") {
          return { kind: "float", type: "float64", value: -expr.operand.value, text: `-${expr.operand.text}` };
        }
      {
        const operand = this.checkNumber(expr.operand);
        return { kind: "negate", type: operand.type, operand: operand.value, pos: expr.pos };
      }
      case "binary": {
        if (expr.op === "つなげる") {
          return {
            kind: "concat",
            type: "string",
            left: this.checkJoinable(expr.left),
            right: this.checkJoinable(expr.right),
            pos: expr.opPos,
          };
        }
        const left = this.checkNumber(expr.left, expr.leftGathered, expr.op);
        const right = this.checkNumber(expr.right, expr.rightGathered, expr.op);
        return {
          kind: "binary",
          type: widerType(left.type, right.type),
          op: expr.op,
          left: left.value,
          right: right.value,
          pos: expr.opPos,
        };
      }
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

  private isStringVariable(expr: Expr): boolean {
    return expr.kind === "name" && this.find(expr.name)?.variable.type === "string";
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
    if (typeof left.type !== "string" || typeof right.type !== "string") {
      throw new KotobunaError("配列をまるごと比べる方法は、まだ決まっていません", pos);
    }
    if (left.type !== right.type && !(isNumeric(left.type) && isNumeric(right.type))) {
      throw new KotobunaError(`${typeLabel(left.type)}と${typeLabel(right.type)}は比べられません`, pos);
    }
    if ((op === "=" || op === "≠") && (left.type === "float64" || right.type === "float64")) {
      this.warnings.push({
        message: `小数を「${op === "=" ? "＝" : "≠"}」で比べると、計算のわずかなずれで等しくならないことがあります`,
        pos,
      });
    }
    if (left.type === "bool" && op !== "=" && op !== "≠") {
      throw new KotobunaError(`${typeLabel(left.type)}は、等しいか等しくないかだけ比べられます`, pos);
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

  // 回数・番号・個数など。整数でも 64 ビット整数でもよい。to を書いたときは、その型に入れられるものだけ
  private checkInteger(expr: Expr, message: string, to: IntType = "int64"): TypedExpr {
    const value = this.checkExpr(expr);
    if (!isInt(value.type) || !assignable(value.type, to)) {
      throw new KotobunaError(message, expr.pos);
    }
    return value;
  }

  // 「つなげる」の値。数と真偽は、表示と同じ形の文字列にしてからつなげる
  private checkJoinable(expr: Expr): TypedExpr {
    const value = this.checkExpr(expr);
    if (value.type === "string") {
      return value;
    }
    if (isNumeric(value.type) || value.type === "bool") {
      return { kind: "convert", type: "string", value, pos: expr.pos };
    }
    throw new KotobunaError(`${typeLabel(value.type)}はつなげられません（つなげられるのは文字列・数・真偽です）`, expr.pos);
  }

  // 計算に使う値。整数、64 ビット整数、小数
  // gathered は、「和」などが「と」でさかのぼって集めた値のとき。見出しの文字列などを入れてしまったときに、かっこを案内する
  private checkNumber(expr: Expr, gathered?: Gathered, op?: ArithmeticOperator): { value: TypedExpr; type: NumericType } {
    const value = this.checkExpr(expr);
    if (!isNumeric(value.type)) {
      if (gathered !== undefined) {
        const [does, cannot] = op === "×" ? ["かけます", "かけられません"] : ["足します", "足せません"];
        throw new KotobunaError(
          `「${gathered.word}」は、前に「と」で並んだ値を全部${does}。ここは${typeLabel(value.type)}なので${cannot}。` +
            `別に使うときは、「”合計：”と（${gathered.example}）を表示」のように、「${gathered.word}」にする値を（）で囲んでください`,
          expr.pos,
        );
      }
      throw new KotobunaError(`${typeLabel(value.type)}は計算に使えません`, expr.pos);
    }
    return { value, type: value.type };
  }

  private find(name: string): ScopeEntry | undefined {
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
    if (entry === undefined && this.currentFunction !== null && this.mainScope.has(name)) {
      throw new KotobunaError(
        `「${name}」は関数の外の変数なので、関数の中では使えません（使いたいときは引数で渡してください）`,
        pos,
      );
    }
    if (entry === undefined) {
      throw new KotobunaError(`「${name}」という変数はありません`, pos);
    }
    return entry.variable;
  }
}

// 必ず「返す」を通るか。最後が「返す」か、「違えば」まであるもしの、どの中身も必ず返すとき
function definitelyReturns(statements: TypedStatement[]): boolean {
  return statements.some((statement) => {
    if (statement.kind === "return") {
      return true;
    }
    if (statement.kind === "if") {
      return (
        statement.elseBody !== null &&
        definitelyReturns(statement.elseBody) &&
        statement.branches.every((branch) => definitelyReturns(branch.body))
      );
    }
    return false;
  });
}

// value を type の場所に入れる。name はエラーで見せる、入れる先の名前
// 整数は 64 ビット整数に自動でそろえる。数そのもの（「３」）は小数にもなれるが、
// 整数で計算した答えは小数に入れない（7÷2 が 3 になるのに気づかないことがあるため）
function coerce(value: TypedExpr, type: Type, expr: Expr, name: string): TypedExpr {
  if (assignable(value.type, type)) {
    return value;
  }
  if (value.kind === "int" && type === "float64") {
    return { kind: "float", type: "float64", value: Number(value.value), text: `${value.value}.0` };
  }
  if (value.kind === "int" && type === "int32") {
    const direction = value.value > 0n ? "大き" : "小さ";
    throw new KotobunaError(`${value.value} は${direction}すぎて整数に入りません`, expr.pos);
  }
  if (type === "float64" && isInt(value.type)) {
    throw new KotobunaError(
      `${name}は小数なので、${typeLabel(value.type)}は入れられません（小数で計算したいときは「「a」÷２．０」のように小数を混ぜてください）`,
      expr.pos,
    );
  }
  throw new KotobunaError(`${name}は${typeLabel(type)}なので、${typeLabel(value.type)}は入れられません`, expr.pos);
}

// 数そのもの。整数に入れば整数、入らなければ 64 ビット整数にする（整数は 64 ビット整数にもそろえられる）
function checkInt(value: bigint, text: string, pos: Position): TypedExpr {
  if (value > INT64_MAX) {
    throw new KotobunaError(`${text} は大きすぎて64ビット整数にも入りません`, pos);
  }
  if (value < INT64_MIN) {
    throw new KotobunaError(`${text} は小さすぎて64ビット整数にも入りません`, pos);
  }
  const type: IntType = value >= INT32_MIN && value <= INT32_MAX ? "int32" : "int64";
  return { kind: "int", type, value };
}
