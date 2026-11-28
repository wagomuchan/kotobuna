import type { Type, TypedExpr, TypedProgram, TypedStatement, Variable } from "./checker.ts";

const HEADERS = [
  "#include <stdint.h>",
  "#include <stdbool.h>",
  "#include <uchar.h>",
  "#include <inttypes.h>",
  "#include <stdio.h>",
  "#include <stdlib.h>",
];

// 変換した C に入れる小さな関数。使ったものだけを出す
const RUNTIME = {
  kb_print_string: `static void kb_print_string(const char *s)
{
    fputs(s, stdout);
    putchar('\\n');
}`,
  kb_print_int32: `static void kb_print_int32(int32_t x)
{
    printf("%" PRId32 "\\n", x);
}`,
};

type RuntimeName = keyof typeof RUNTIME;

const C_TYPES: Record<Type, string> = {
  string: "const char *",
  int32: "int32_t",
};

// 「表示」で使う関数。型ごとに違う
const PRINTERS: Record<Type, RuntimeName> = {
  string: "kb_print_string",
  int32: "kb_print_int32",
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

    const runtime = (Object.keys(RUNTIME) as RuntimeName[])
      .filter((name) => this.used.has(name))
      .map((name) => RUNTIME[name] + "\n\n");

    return [
      HEADERS.join("\n") + "\n\n",
      ...runtime,
      "int main(void)\n{\n",
      ...body.map((line) => line + "\n"),
      "    return 0;\n}\n",
    ].join("");
  }

  private emitStatement(statement: TypedStatement): string {
    switch (statement.kind) {
      case "declare":
        return `${C_TYPES[statement.variable.type]} ${cName(statement.variable)} = ${this.emitExpr(statement.value)};`;
      case "assign":
        return `${cName(statement.variable)} = ${this.emitExpr(statement.value)};`;
      case "print":
        return this.emitPrint(statement.value);
    }
  }

  private emitPrint(value: TypedExpr): string {
    const printer = PRINTERS[value.type];
    this.used.add(printer);
    return `${printer}(${this.emitExpr(value)});`;
  }

  private emitExpr(expr: TypedExpr): string {
    switch (expr.kind) {
      case "string":
        return toCString(expr.value);
      case "int":
        return expr.value.toString();
      case "variable":
        return cName(expr.variable);
    }
  }
}

export function emit(program: TypedProgram, fileName: string): string {
  return new Emitter(fileName).emitProgram(program);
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
