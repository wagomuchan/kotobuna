import type { TypedExpr, TypedProgram, TypedStatement } from "./checker.ts";

const HEADERS = [
  "#include <stdint.h>",
  "#include <stdbool.h>",
  "#include <uchar.h>",
  "#include <stdio.h>",
  "#include <stdlib.h>",
];

// 変換した C に入れる小さな関数。使ったものだけを出す
const RUNTIME = {
  printString: `static void kb_print_string(const char *s)
{
    fputs(s, stdout);
    putchar('\\n');
}`,
};

type RuntimeName = keyof typeof RUNTIME;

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
      case "print":
        return this.emitPrint(statement.value);
    }
  }

  private emitPrint(value: TypedExpr): string {
    this.used.add("printString");
    return `kb_print_string(${this.emitExpr(value)});`;
  }

  private emitExpr(expr: TypedExpr): string {
    switch (expr.kind) {
      case "string":
        return toCString(expr.value);
    }
  }
}

export function emit(program: TypedProgram, fileName: string): string {
  return new Emitter(fileName).emitProgram(program);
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
