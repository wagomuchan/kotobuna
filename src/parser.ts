import type { Argument, Expr, Program, Statement } from "./ast.ts";
import { KotobunaError } from "./error.ts";
import type { Line, Token } from "./lexer.ts";

const PARTICLES = new Set(["を"]);

export function parse(lines: Line[]): Program {
  const statements: Statement[] = [];
  for (const line of lines) {
    if (line.indent > 0) {
      throw new KotobunaError("ここで字下げはできません", { line: line.lineNumber, column: 1 });
    }
    statements.push(parseStatement(line.tokens));
  }
  return { statements };
}

// 「値＋助詞」がいくつか続いて、最後に関数の名前が来る
function parseStatement(tokens: Token[]): Statement {
  const args: Argument[] = [];
  let i = 0;

  while (i < tokens.length && isValueStart(tokens[i])) {
    const value = parseValue(tokens[i]);
    i++;
    if (i >= tokens.length) {
      throw new KotobunaError("値のあとに「を」などの助詞が必要です", value.pos);
    }
    const particle = tokens[i];
    if (particle.kind !== "kana" || !PARTICLES.has(particle.text)) {
      throw new KotobunaError("ここに「を」などの助詞が必要です", particle.pos);
    }
    args.push({ particle: particle.text, value, pos: particle.pos });
    i++;
  }

  if (i >= tokens.length) {
    const last = tokens[tokens.length - 1];
    throw new KotobunaError(`「${last.text}」のあとに、何をするか（「表示」など）が必要です`, last.pos);
  }
  const verb = tokens[i];
  if (verb.kind !== "word") {
    throw new KotobunaError(`「${verb.text}」の前に値が必要です`, verb.pos);
  }
  if (i + 1 < tokens.length) {
    throw new KotobunaError(`「${verb.text}」のあとには何も書けません`, tokens[i + 1].pos);
  }
  return { kind: "call", name: verb.text, args, pos: verb.pos };
}

function isValueStart(token: Token): boolean {
  return token.kind === "string" || token.kind === "name";
}

function parseValue(token: Token): Expr {
  if (token.kind === "string") {
    return { kind: "string", value: token.text, pos: token.pos };
  }
  return { kind: "name", name: token.text, pos: token.pos };
}
