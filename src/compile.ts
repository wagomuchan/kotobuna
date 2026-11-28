import { check } from "./checker.ts";
import { emit } from "./emitter.ts";
import { KotobunaError, formatError, formatWarning } from "./error.ts";
import { tokenize } from "./lexer.ts";
import { parse } from "./parser.ts";

export type CompileResult = { ok: true; c: string; warnings: string[] } | { ok: false; error: string };

// Kotobuna のソースを C に変換する。fileName はエラーと #line に使う
export function compile(source: string, fileName: string): CompileResult {
  try {
    const { program, warnings } = check(parse(tokenize(source)));
    return {
      ok: true,
      c: emit(program, fileName),
      warnings: warnings.map((warning) => formatWarning(fileName, warning)),
    };
  } catch (error) {
    if (error instanceof KotobunaError) {
      return { ok: false, error: formatError(fileName, error) };
    }
    throw error;
  }
}
