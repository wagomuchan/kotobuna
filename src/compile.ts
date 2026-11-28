import { check } from "./checker.ts";
import { emit } from "./emitter.ts";
import { KotobunaError, formatError } from "./error.ts";
import { tokenize } from "./lexer.ts";
import { parse } from "./parser.ts";

export type CompileResult = { ok: true; c: string } | { ok: false; error: string };

// Kotobuna のソースを C に変換する。fileName はエラーと #line に使う
export function compile(source: string, fileName: string): CompileResult {
  try {
    const program = check(parse(tokenize(source)));
    return { ok: true, c: emit(program, fileName) };
  } catch (error) {
    if (error instanceof KotobunaError) {
      return { ok: false, error: formatError(fileName, error) };
    }
    throw error;
  }
}
