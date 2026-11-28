import type { BinaryOperator } from "./ast.ts";
import type { Type, TypedExpr, TypedProgram, TypedStatement, Variable } from "./checker.ts";
import type { Position } from "./error.ts";

const HEADERS = [
  "#include <stdint.h>",
  "#include <stdbool.h>",
  "#include <uchar.h>",
  "#include <inttypes.h>",
  "#include <stdio.h>",
  "#include <stdlib.h>",
];

// 変換した C に入れる小さな関数。使ったものだけを、この順番で出す
const RUNTIME_NAMES = [
  "kb_runtime_error",
  "kb_overflow",
  "kb_print_string",
  "kb_print_int32",
  "kb_add_int32",
  "kb_sub_int32",
  "kb_mul_int32",
  "kb_div_int32",
  "kb_mod_int32",
  "kb_neg_int32",
] as const;

type RuntimeName = (typeof RUNTIME_NAMES)[number];

interface RuntimePart {
  deps: RuntimeName[];
  code: string;
}

const RUNTIME: Record<RuntimeName, RuntimePart> = {
  kb_runtime_error: {
    deps: [],
    code: `static _Noreturn void kb_runtime_error(int line, int column, const char *message)
{
    fflush(stdout);
    fprintf(stderr, "%s の %d 行目 %d 文字目：%s\\n", kb_file, line, column, message);
    exit(1);
}`,
  },
  kb_overflow: {
    deps: ["kb_runtime_error"],
    code: `static _Noreturn void kb_overflow(int line, int column, bool too_big)
{
    kb_runtime_error(line, column, too_big
        ? "計算の答えが大きすぎて、整数に入りません"
        : "計算の答えが小さすぎて、整数に入りません");
}`,
  },
  kb_print_string: {
    deps: [],
    code: `static void kb_print_string(const char *s)
{
    fputs(s, stdout);
    putchar('\\n');
}`,
  },
  kb_print_int32: {
    deps: [],
    code: `static void kb_print_int32(int32_t x)
{
    printf("%" PRId32 "\\n", x);
}`,
  },
  kb_add_int32: {
    deps: ["kb_overflow"],
    code: `static int32_t kb_add_int32(int32_t a, int32_t b, int line, int column)
{
    int32_t result;
    if (__builtin_add_overflow(a, b, &result)) {
        kb_overflow(line, column, b > 0);
    }
    return result;
}`,
  },
  kb_sub_int32: {
    deps: ["kb_overflow"],
    code: `static int32_t kb_sub_int32(int32_t a, int32_t b, int line, int column)
{
    int32_t result;
    if (__builtin_sub_overflow(a, b, &result)) {
        kb_overflow(line, column, b < 0);
    }
    return result;
}`,
  },
  kb_mul_int32: {
    deps: ["kb_overflow"],
    code: `static int32_t kb_mul_int32(int32_t a, int32_t b, int line, int column)
{
    int32_t result;
    if (__builtin_mul_overflow(a, b, &result)) {
        kb_overflow(line, column, (a < 0) == (b < 0));
    }
    return result;
}`,
  },
  kb_div_int32: {
    deps: ["kb_runtime_error", "kb_overflow"],
    code: `static int32_t kb_div_int32(int32_t a, int32_t b, int line, int column)
{
    if (b == 0) {
        kb_runtime_error(line, column, "0 で割ろうとしました");
    }
    if (a == INT32_MIN && b == -1) {
        kb_overflow(line, column, true);
    }
    return a / b;
}`,
  },
  kb_mod_int32: {
    deps: ["kb_runtime_error"],
    code: `static int32_t kb_mod_int32(int32_t a, int32_t b, int line, int column)
{
    if (b == 0) {
        kb_runtime_error(line, column, "0 で割ろうとしました");
    }
    if (b == -1) {
        return 0; /* INT32_MIN % -1 は C では動きが決まっていないので、先に答えを返す */
    }
    return a % b;
}`,
  },
  kb_neg_int32: {
    deps: ["kb_overflow"],
    code: `static int32_t kb_neg_int32(int32_t a, int line, int column)
{
    if (a == INT32_MIN) {
        kb_overflow(line, column, true);
    }
    return -a;
}`,
  },
};

const C_TYPES: Record<Type, string> = {
  string: "const char *",
  int32: "int32_t",
};

// 「表示」で使う関数。型ごとに違う
const PRINTERS: Record<Type, RuntimeName> = {
  string: "kb_print_string",
  int32: "kb_print_int32",
};

const BINARY_FUNCTIONS: Record<BinaryOperator, RuntimeName> = {
  "+": "kb_add_int32",
  "-": "kb_sub_int32",
  "×": "kb_mul_int32",
  "÷": "kb_div_int32",
  "%": "kb_mod_int32",
};

class Emitter {
  private readonly fileName: string;
  private readonly used = new Set<RuntimeName>();

  constructor(fileName: string) {
    this.fileName = fileName;
  }

  emitProgram(program: TypedProgram): string {
    const body: string[] = [];
    for (const statement of program.statements) {
      // gcc のエラーが .kb ファイルの行を指すようにする
      body.push(`#line ${statement.line} ${toCString(this.fileName)}`);
      body.push(`    ${this.emitStatement(statement)}`);
    }

    const parts: string[] = [HEADERS.join("\n") + "\n\n"];
    if (this.used.has("kb_runtime_error")) {
      parts.push(`static const char kb_file[] = ${toCString(this.fileName)};\n\n`);
    }
    for (const name of RUNTIME_NAMES) {
      if (this.used.has(name)) {
        parts.push(RUNTIME[name].code + "\n\n");
      }
    }
    parts.push("int main(void)\n{\n", ...body.map((line) => line + "\n"), "    return 0;\n}\n");
    return parts.join("");
  }

  private use(name: RuntimeName): string {
    this.used.add(name);
    for (const dep of RUNTIME[name].deps) {
      this.use(dep);
    }
    return name;
  }

  private emitStatement(statement: TypedStatement): string {
    switch (statement.kind) {
      case "declare": {
        const name = cName(statement.variable);
        const declaration = `${C_TYPES[statement.variable.type]} ${name} = ${this.emitExpr(statement.value)};`;
        return statement.variable.read ? declaration : `${declaration} (void)${name};`;
      }
      case "assign":
        return `${cName(statement.variable)} = ${this.emitExpr(statement.value)};`;
      case "print":
        return `${this.use(PRINTERS[statement.value.type])}(${this.emitExpr(statement.value)});`;
    }
  }

  private emitExpr(expr: TypedExpr): string {
    switch (expr.kind) {
      case "string":
        return toCString(expr.value);
      case "int":
        return expr.value === -2147483648n ? "INT32_MIN" : expr.value.toString();
      case "variable":
        return cName(expr.variable);
      case "negate":
        return `${this.use("kb_neg_int32")}(${this.emitExpr(expr.operand)}, ${positionArgs(expr.pos)})`;
      case "binary": {
        const func = this.use(BINARY_FUNCTIONS[expr.op]);
        return `${func}(${this.emitExpr(expr.left)}, ${this.emitExpr(expr.right)}, ${positionArgs(expr.pos)})`;
      }
    }
  }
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

// 「りんごの数」→ v_りんごの数。使えない文字は _16進数_ に、_ は __ にして、名前どうしがぶつからないようにする
function cName(variable: Variable): string {
  let result = "v_";
  for (const char of variable.name) {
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
