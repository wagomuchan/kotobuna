import type { ArithmeticOperator, CompareOperator, LogicOperator } from "./ast.ts";
import type {
  FunctionInfo,
  ScalarType,
  Type,
  TypedCall,
  TypedExpr,
  TypedFunction,
  TypedProgram,
  TypedStatement,
  TypedTarget,
  Variable,
} from "./checker.ts";
import type { Position } from "./error.ts";
import { RUNTIME } from "./runtime.ts";

const HEADERS = [
  "#include <stdint.h>",
  "#include <stdbool.h>",
  "#include <uchar.h>",
  "#include <inttypes.h>",
  "#include <stdio.h>",
  "#include <stdlib.h>",
  "#include <string.h>",
  "#include <math.h>",
];

const C_TYPES: Record<ScalarType, string> = {
  string: "kb_string",
  int32: "int32_t",
  int64: "int64_t",
  float64: "double",
  bool: "bool",
};

// 型ごとに用意してあるランタイムの名前（kb_array_int32 など）。用意していない型は null
function typedRuntime(base: string, type: ScalarType): string | null {
  const name = `${base}_${type}`;
  return RUNTIME.has(name) ? name : null;
}

function requireRuntime(base: string, type: ScalarType): string {
  const name = typedRuntime(base, type);
  if (name === null) {
    throw new Error(`${type} の ${base} はないはず`);
  }
  return name;
}


function scalarOf(type: Type): ScalarType {
  if (typeof type !== "string") {
    throw new Error("配列はここに来ないはず");
  }
  return type;
}

function elementOf(variable: Variable): ScalarType {
  if (typeof variable.type === "string") {
    throw new Error("配列ではないはず");
  }
  return variable.type.element;
}

const BINARY_FUNCTIONS: Record<ArithmeticOperator, string> = {
  "+": "kb_add",
  "-": "kb_sub",
  "×": "kb_mul",
  "÷": "kb_div",
  "%": "kb_mod",
};

const COMPARE_OPERATORS: Record<CompareOperator, string> = {
  "=": "==",
  "≠": "!=",
  "<": "<",
  ">": ">",
  "≤": "<=",
  "≥": ">=",
};

// C の && と || も、左で答えが決まったら右を調べない
const LOGIC_OPERATORS: Record<LogicOperator, string> = {
  かつ: "&&",
  または: "||",
};

const INDENT = "    ";

type CompoundStatement = Extract<TypedStatement, { kind: "if" | "repeat" | "for" | "while" }>;

class Emitter {
  private readonly fileName: string;
  private readonly used = new Set<string>();
  private tempCount = 0; // 繰り返しなどのための変数（kb_n1 など）の番号
  // 字下げのまとまりごとに、そこで作った配列。まとまりの終わりや「抜ける」「返す」で解放する
  private readonly frames: { arrays: string[]; loop: boolean; func: boolean }[] = [];
  // 今の文で使う、左から順に計算するための変数（int32_t kb_t1; など）
  private temps: string[] = [];

  constructor(fileName: string) {
    this.fileName = fileName;
  }

  emitProgram(program: TypedProgram): string {
    // 使う小さな関数（RUNTIME）がわかるように、先に中身を作る
    const prototypes = program.functions.map((fn) => `${this.functionSignature(fn)};\n`);
    const functions = program.functions.map((fn) => this.emitFunction(fn).join("\n") + "\n\n");
    const body = this.emitBlock(program.statements, 1);

    const parts: string[] = [HEADERS.join("\n") + "\n\n"];
    if (this.used.has("kb_runtime_error")) {
      parts.push(`static const char kb_file[] = ${toCString(this.fileName)};\n\n`);
    }
    for (const [name, part] of RUNTIME) {
      if (this.used.has(name)) {
        parts.push(part.code + "\n\n");
      }
    }
    // 関数は定義の前でも呼べるので、先に宣言を出す
    if (prototypes.length > 0) {
      parts.push(...prototypes, "\n");
    }
    parts.push(...functions);
    parts.push("int main(void)\n{\n", ...body.map((line) => line + "\n"), `${INDENT}return 0;\n}\n`);
    return parts.join("");
  }

  private functionSignature(fn: TypedFunction): string {
    const returnType = fn.info.returnType === null ? "void" : C_TYPES[fn.info.returnType];
    const params = fn.params.map((param) => {
      if (typeof param.type !== "string") {
        this.use(requireRuntime("kb_array", param.type.element));
      }
      return `${this.cType(param.type)} ${cName(param)}`;
    });
    return `static ${returnType} ${functionName(fn.info)}(${params.length === 0 ? "void" : params.join(", ")})`;
  }

  private emitFunction(fn: TypedFunction): string[] {
    const unused = fn.params.filter((param) => !param.read).map((param) => `${INDENT}(void)${cName(param)};`);
    const body = this.emitBlock(fn.body, 1, false, true);
    // 「返す」を通らずに終わったら、実行中のエラーで止める
    const end = fn.mayEndWithoutReturn
      ? [`${INDENT}${this.use("kb_no_return")}(${toCString(fn.info.name)}, ${positionArgs(fn.pos)});`]
      : [];
    return [this.functionSignature(fn), "{", ...unused, ...body, ...end, "}"];
  }

  // C の型の名前。文字列や配列のときは、その型の定義も出す
  private cType(type: Type): string {
    if (type === "string") {
      this.use("kb_string");
      return C_TYPES.string;
    }
    if (typeof type !== "string") {
      return this.use(requireRuntime("kb_array", type.element));
    }
    return C_TYPES[type];
  }

  private use(name: string): string {
    const part = RUNTIME.get(name);
    if (part === undefined) {
      throw new Error(`${name} というランタイムはないはず`);
    }
    this.used.add(name);
    for (const dep of part.deps) {
      this.use(dep);
    }
    return name;
  }

  // 文を C の行にする。depth は字下げの深さ。loop は繰り返しの中身か、func は関数の中身か
  private emitBlock(statements: TypedStatement[], depth: number, loop = false, func = false): string[] {
    const frame = { arrays: [], loop, func };
    this.frames.push(frame);
    const lines = statements.flatMap((statement) => this.emitStatement(statement, depth));
    this.frames.pop();
    lines.push(...frame.arrays.toReversed().map((name) => `${INDENT.repeat(depth)}free(${name}.items);`));
    return lines;
  }

  // 「抜ける」「次へ」で繰り返しの中身を出るときや、「返す」で関数を出るときに、それまでに作った配列を解放する
  private freeUntil(boundary: "loop" | "func"): string[] {
    const names: string[] = [];
    for (let i = this.frames.length - 1; i >= 0; i--) {
      names.push(...this.frames[i].arrays.toReversed());
      if (this.frames[i][boundary]) {
        break;
      }
    }
    return names.map((name) => `free(${name}.items); `);
  }

  // 文の前に、その文で使った一時的な変数の宣言を足す
  private withTemps(depth: number, emit: () => string[]): string[] {
    const saved = this.temps;
    this.temps = [];
    const lines = emit();
    const declarations = this.temps;
    this.temps = saved;
    return declarations.length === 0 ? lines : [`${INDENT.repeat(depth)}${declarations.join(" ")}`, ...lines];
  }

  // gcc のエラーが .kb ファイルの行を指すようにする
  private lineDirective(line: number): string {
    return `#line ${line} ${toCString(this.fileName)}`;
  }

  private emitStatement(statement: TypedStatement, depth: number): string[] {
    return this.withTemps(depth, () => this.emitStatementLines(statement, depth));
  }

  private emitStatementLines(statement: TypedStatement, depth: number): string[] {
    switch (statement.kind) {
      case "if":
        return this.emitIf(statement, depth);
      case "repeat":
        return this.emitRepeat(statement, depth);
      case "for":
        return this.emitFor(statement, depth);
      case "while":
        return [
          this.lineDirective(statement.line),
          `${INDENT.repeat(depth)}while ${this.emitCondition(statement.condition)} {`,
          ...this.emitBlock(statement.body, depth + 1, true),
          `${INDENT.repeat(depth)}}`,
        ];
      default:
        return [this.lineDirective(statement.line), INDENT.repeat(depth) + this.emitSimple(statement)];
    }
  }

  private emitSimple(statement: Exclude<TypedStatement, CompoundStatement>): string {
    switch (statement.kind) {
      case "break":
        return `${this.freeUntil("loop").join("")}break;`;
      case "continue":
        return `${this.freeUntil("loop").join("")}continue;`;
      case "call":
        return `${this.emitCall(statement.call)};`;
      case "evaluate":
        return `(void)${this.emitExpr(statement.value)};`;
      case "return": {
        const frees = this.freeUntil("func").join("");
        if (statement.value === null) {
          return `${frees}return;`;
        }
        const value = this.emitExpr(statement.value);
        if (frees === "") {
          return `return ${value};`;
        }
        // 解放する配列から値を読んでいるかもしれないので、先に値を取っておく
        const id = ++this.tempCount;
        return `{ ${this.cType(statement.value.type)} kb_r${id} = ${value}; ${frees}return kb_r${id}; }`;
      }
      case "declareArray": {
        const variable = statement.variable;
        const name = cName(variable);
        const element = elementOf(variable);
        this.use(requireRuntime("kb_array", element));
        this.frames[this.frames.length - 1].arrays.push(name);
        const input = statement.value?.kind === "input" ? statement.value : null;
        const value = statement.value === null || input !== null ? zeroValue(element) : this.emitExpr(statement.value);
        const create = `kb_new_array_${element}(${this.emitExpr(statement.size)}, ${value}, ${positionArgs(statement.pos)})`;
        let declaration = `${this.cType(variable.type)} ${name} = ${create};`;
        if (input !== null) {
          declaration += ` ${this.use(requireRuntime("kb_fill_input", element))}(${name}, ${positionArgs(input.pos)});`;
        }
        return variable.read ? declaration : `${declaration} (void)${name};`;
      }
      case "declare": {
        const name = cName(statement.variable);
        const declaration = `${this.cType(statement.variable.type)} ${name} = ${this.emitExpr(statement.value)};`;
        return statement.variable.read ? declaration : `${declaration} (void)${name};`;
      }
      case "assign":
        return this.emitAssign(statement.target, statement.value);
      case "sort": {
        const sort = this.use(requireRuntime("kb_sort", elementOf(statement.variable)));
        return `${sort}(${cName(statement.variable)}, ${statement.descending});`;
      }
      case "print":
        return this.emitPrint(statement.values);
    }
  }

  // 一つだけなら kb_print_〇〇。いくつかあるときや配列は、空白で区切って書いてから改行する
  private emitPrint(values: TypedExpr[]): string {
    const [first] = values;
    if (values.length === 1 && typeof first.type === "string") {
      return `${this.use(requireRuntime("kb_print", first.type))}(${this.emitExpr(first)});`;
    }
    const parts = values.map((value, i) => {
      const writer =
        typeof value.type === "string"
          ? requireRuntime("kb_write", value.type)
          : requireRuntime("kb_write_array", value.type.element);
      return `${i > 0 ? "putchar(' '); " : ""}${this.use(writer)}(${this.emitExpr(value)});`;
    });
    return `${parts.join(" ")} putchar('\\n');`;
  }

  // 配列の要素に入れるときは、先に場所を確かめてから値を作る
  private emitAssign(target: TypedTarget, value: TypedExpr): string {
    if (target.kind === "variable") {
      return `${cName(target.variable)} = ${this.emitExpr(value)};`;
    }
    const id = ++this.tempCount;
    const element = C_TYPES[elementOf(target.variable)];
    const at = this.emitAt(target.variable, target.index, target.pos);
    return `{ ${element} *kb_p${id} = ${at}; *kb_p${id} = ${this.emitExpr(value)}; }`;
  }

  private emitAt(variable: Variable, index: TypedExpr, pos: Position): string {
    const runtime = requireRuntime("kb_at", elementOf(variable));
    const args = [cName(variable), this.emitExpr(index), toCString(variable.name), positionArgs(pos)];
    return `${this.use(runtime)}(${args.join(", ")})`;
  }

  // 回数は始めに一度だけ見る
  private emitRepeat(statement: Extract<TypedStatement, { kind: "repeat" }>, depth: number): string[] {
    const pad = INDENT.repeat(depth);
    const id = ++this.tempCount;
    const count = `${this.use("kb_check_count")}(${this.emitExpr(statement.count)}, ${positionArgs(statement.pos)})`;
    return [
      this.lineDirective(statement.line),
      `${pad}for (int64_t kb_k${id} = 0, kb_count${id} = ${count}; kb_k${id} < kb_count${id}; kb_k${id}++) {`,
      ...this.emitBlock(statement.body, depth + 1, true),
      `${pad}}`,
    ];
  }

  // 始め・終わり・〇ずつ は始めに一度だけ見る。数える変数は int64_t で数えて、
  // 次へ進むときは、終わりの数を超えないかを先に確かめる（kb_next_up）ので、あふれない
  private emitFor(statement: Extract<TypedStatement, { kind: "for" }>, depth: number): string[] {
    const pad = INDENT.repeat(depth);
    const id = ++this.tempCount;
    const n = `kb_n${id}`;
    const end = `kb_end${id}`;
    const more = `kb_more${id}`;
    const compare = statement.down ? ">=" : "<=";
    const inits = [`int64_t ${n} = ${this.emitExpr(statement.from)}`, `${end} = ${this.emitExpr(statement.to)}`];
    let step = "1";
    if (statement.step !== null && statement.stepPos !== null) {
      step = `kb_step${id}`;
      inits.push(`${step} = ${this.use("kb_check_step")}(${this.emitExpr(statement.step)}, ${positionArgs(statement.stepPos)})`);
    }
    inits.push(`${more} = ${n} ${compare} ${end}`);
    const next = this.use(statement.down ? "kb_next_down" : "kb_next_up");
    const advance = `${more} = ${next}(&${n}, ${end}, ${step})`;

    const variable = statement.variable;
    const name = cName(variable);
    const declare = `const ${this.cType(variable.type)} ${name} = (${this.cType(variable.type)})${n};`;
    return [
      this.lineDirective(statement.line),
      `${pad}for (${inits.join(", ")}; ${more}; ${advance}) {`,
      `${pad}${INDENT}${variable.read ? declare : `${declare} (void)${name};`}`,
      ...this.emitBlock(statement.body, depth + 1, true),
      `${pad}}`,
    ];
  }

  private emitIf(statement: Extract<TypedStatement, { kind: "if" }>, depth: number): string[] {
    const pad = INDENT.repeat(depth);
    const lines: string[] = [];
    statement.branches.forEach((branch, i) => {
      if (i > 0) {
        lines.push(`${pad}}`);
      }
      lines.push(this.lineDirective(branch.line));
      lines.push(`${pad}${i === 0 ? "if" : "else if"} ${this.emitCondition(branch.condition)} {`);
      lines.push(...this.emitBlock(branch.body, depth + 1));
    });
    if (statement.elseBody !== null) {
      lines.push(`${pad}} else {`, ...this.emitBlock(statement.elseBody, depth + 1));
    }
    lines.push(`${pad}}`);
    return lines;
  }

  private emitCall(call: TypedCall): string {
    const { values, prefix } = this.emitOperands(call.args.map((arg) => arg.value));
    return sequenced(prefix, `${functionName(call.function)}(${callArgs(call, values)})`);
  }

  // C は関数の引数や計算の左右を、どちらから計算するか決めていない。
  // 関数を呼ぶ式があるときは、左から順に一時的な変数へ入れて、Kotobuna では左から順に計算されるようにする
  private emitOperands(operands: TypedExpr[]): { values: string[]; prefix: string } {
    const needsOrder = operands.some(containsCall) && operands.filter((operand) => !isPure(operand)).length >= 2;
    if (!needsOrder) {
      return { values: operands.map((operand) => this.emitExpr(operand)), prefix: "" };
    }
    const assigns: string[] = [];
    const values = operands.map((operand) => {
      if (isPure(operand)) {
        return this.emitExpr(operand);
      }
      const name = `kb_t${++this.tempCount}`;
      this.temps.push(`${this.cType(operand.type)} ${name};`);
      assigns.push(`${name} = ${this.emitExpr(operand)}, `);
      return name;
    });
    return { values, prefix: assigns.join("") };
  }

  // 比べる式はかっこつきで出すので、そのまま if (...) に使える
  private emitCondition(expr: TypedExpr): string {
    const text = this.emitExpr(expr);
    return expr.kind === "compare" || expr.kind === "logic" ? text : `(${text})`;
  }

  private emitExpr(expr: TypedExpr): string {
    switch (expr.kind) {
      case "string":
        this.use("kb_string");
        return `((kb_string){ U${toCString(expr.value)}, ${Array.from(expr.value).length}, NULL })`;
      case "int":
        return intLiteral(expr.value, expr.type);
      case "float":
        return expr.text;
      case "bool":
        return expr.value ? "true" : "false";
      case "not":
        return `(!${this.emitExpr(expr.operand)})`;
      case "variable":
        return cName(expr.variable);
      case "index":
        return `(*${this.emitAt(expr.variable, expr.index, expr.pos)})`;
      case "charAt": {
        const args = [this.emitExpr(expr.value), this.emitExpr(expr.index), toCString(expr.name), positionArgs(expr.pos)];
        return `${this.use("kb_char_at")}(${args.join(", ")})`;
      }
      case "slice": {
        const { values, prefix } = this.emitOperands([expr.value, expr.from, expr.to]);
        const args = [...values, toCString(expr.name), positionArgs(expr.pos)];
        return sequenced(prefix, `${this.use("kb_slice_string")}(${args.join(", ")})`);
      }
      case "search": {
        const { values, prefix } = this.emitOperands([expr.needle, expr.haystack]);
        return sequenced(prefix, `${this.use("kb_search_string")}(${values.join(", ")})`);
      }
      case "stringLength":
        return `(${this.emitExpr(expr.value)}).length`;
      case "length":
        return `${cName(expr.variable)}.length`;
      case "negate":
        return `${this.use(requireRuntime("kb_neg", expr.type))}(${this.emitExpr(expr.operand)}, ${positionArgs(expr.pos)})`;
      case "input":
        return `${this.use(requireRuntime("kb_input", expr.type))}(${positionArgs(expr.pos)})`;
      case "call":
        return this.emitCall(expr.call);
      case "convert": {
        const value = this.emitExpr(expr.value);
        const from = scalarOf(expr.value.type);
        // 入りきらないかもしれない変換は、確かめてから変える
        const checked = typedRuntime(`kb_${from}_to`, expr.type);
        if (checked !== null) {
          return `${this.use(checked)}(${value}, ${positionArgs(expr.pos)})`;
        }
        return from === expr.type ? value : `((${C_TYPES[expr.type]})${value})`;
      }
      case "binary": {
        const func = this.use(requireRuntime(BINARY_FUNCTIONS[expr.op], expr.type));
        const { values, prefix } = this.emitOperands([expr.left, expr.right]);
        return sequenced(prefix, `${func}(${values[0]}, ${values[1]}, ${positionArgs(expr.pos)})`);
      }
      case "concat": {
        const { values, prefix } = this.emitOperands([expr.left, expr.right]);
        return sequenced(prefix, `${this.use("kb_concat_string")}(${values[0]}, ${values[1]}, ${positionArgs(expr.pos)})`);
      }
      case "compare": {
        const op = COMPARE_OPERATORS[expr.op];
        const { values, prefix } = this.emitOperands([expr.left, expr.right]);
        if (expr.left.type === "string") {
          return sequenced(prefix, `(${this.use("kb_compare_string")}(${values[0]}, ${values[1]}) ${op} 0)`);
        }
        return sequenced(prefix, `(${values[0]} ${op} ${values[1]})`);
      }
      case "logic":
        return `(${this.emitExpr(expr.left)} ${LOGIC_OPERATORS[expr.op]} ${this.emitExpr(expr.right)})`;
    }
  }
}

// いちばん小さい数は、C では「-2147483648」と書けない（2147483648 に - をつけたことになる）ので名前で書く
function intLiteral(value: bigint, type: ScalarType): string {
  if (type === "int64") {
    return value === -9223372036854775808n ? "INT64_MIN" : `INT64_C(${value})`;
  }
  return value === -2147483648n ? "INT32_MIN" : value.toString();
}

// 配列の最初の中身。値を書かなかったときに使う
function zeroValue(type: ScalarType): string {
  switch (type) {
    case "string":
      return "((kb_string){ NULL, 0, NULL })";
    case "bool":
      return "false";
    case "float64":
      return "0.0";
    default:
      return "0";
  }
}

// 引数は、定義に書いた順に並べ直して渡す
function callArgs(call: TypedCall, values: string[]): string {
  const ordered: string[] = [];
  call.args.forEach((arg, i) => {
    ordered[arg.paramIndex] = values[i];
  });
  return ordered.join(", ");
}

// 関数を呼ぶ式があるかどうか
function containsCall(expr: TypedExpr): boolean {
  switch (expr.kind) {
    case "call":
      return true;
    case "binary":
    case "concat":
    case "compare":
    case "logic":
      return containsCall(expr.left) || containsCall(expr.right);
    case "negate":
    case "not":
      return containsCall(expr.operand);
    case "convert":
      return containsCall(expr.value);
    case "index":
      return containsCall(expr.index);
    case "charAt":
      return containsCall(expr.value) || containsCall(expr.index);
    case "slice":
      return containsCall(expr.value) || containsCall(expr.from) || containsCall(expr.to);
    case "search":
      return containsCall(expr.needle) || containsCall(expr.haystack);
    case "stringLength":
      return containsCall(expr.value);
    default:
      return false;
  }
}

// 計算しても何も起きない（エラーにも表示にもならない）式
function isPure(expr: TypedExpr): boolean {
  return (
    expr.kind === "int" ||
    expr.kind === "float" ||
    expr.kind === "bool" ||
    expr.kind === "string" ||
    expr.kind === "variable" ||
    expr.kind === "length"
  );
}

function sequenced(prefix: string, text: string): string {
  return prefix === "" ? text : `(${prefix}${text})`;
}

function functionName(info: FunctionInfo): string {
  return `f_${mangle(info.name)}`;
}

export function emit(program: TypedProgram, fileName: string): string {
  return new Emitter(fileName).emitProgram(program);
}

// 実行中のエラーで場所を出すために、行と文字を渡す
function positionArgs(pos: Position): string {
  return `${pos.line}, ${pos.column}`;
}

// C の名前に使える文字。日本語の名前は、なるべくそのまま C に残す
const C_NAME_CHAR = /[A-Za-z0-9\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/u;

// 「りんごの数」→ v_りんごの数。関数は f_ をつける
function cName(variable: Variable): string {
  return `v_${mangle(variable.name)}`;
}

// 使えない文字は _16進数_ に、_ は __ にして、名前どうしがぶつからないようにする
function mangle(name: string): string {
  let result = "";
  for (const char of name) {
    if (char === "_") {
      result += "__";
    } else if (C_NAME_CHAR.test(char)) {
      result += char;
    } else {
      result += `_${(char.codePointAt(0) ?? 0).toString(16)}_`;
    }
  }
  return result;
}

// C の文字列リテラルにする。日本語は UTF-8 のまま入れる
export function toCString(text: string): string {
  let result = '"';
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (char === "\\" || char === '"') {
      result += "\\" + char;
    } else if (char === "?") {
      result += "\\?"; // ??= などのトライグラフにならないように
    } else if (code < 0x20 || code === 0x7f) {
      result += "\\" + code.toString(8).padStart(3, "0");
    } else {
      result += char;
    }
  }
  return result + '"';
}
