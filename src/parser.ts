import type { Argument, AssignStatement, DeclareStatement, Expr, Program, Statement } from "./ast.ts";
import { KotobunaError } from "./error.ts";
import type { Line, Token } from "./lexer.ts";

const TYPE_NAMES = new Set(["整数", "64ビット整数", "小数", "真偽", "文字"]);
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

function parseStatement(tokens: Token[]): Statement {
  const first = tokens[0];
  if (first.kind === "word" && TYPE_NAMES.has(first.text) && isKana(tokens.at(1), "の")) {
    return parseDeclaration(tokens);
  }
  return parseAction(tokens);
}

// 型の「名前」は値
function parseDeclaration(tokens: Token[]): DeclareStatement {
  const [typeToken, noToken] = tokens;
  const nameToken = tokens.at(2);
  if (nameToken === undefined || nameToken.kind !== "name") {
    throw new KotobunaError(
      `「${typeToken.text}の」のあとに、「」で囲んだ変数の名前が必要です`,
      nameToken?.pos ?? noToken.pos,
    );
  }

  const isToken = tokens.at(3);
  const valueToken = tokens.at(4);
  if (!isKana(isToken, "は") || valueToken === undefined) {
    throw new KotobunaError(
      `変数を作るときは、最初の値も書いてください（例：${typeToken.text}の「${nameToken.text}」は０）`,
      isToken?.pos ?? nameToken.pos,
    );
  }
  if (!isValueStart(valueToken)) {
    throw new KotobunaError("「は」のあとに値が必要です", valueToken.pos);
  }

  const extra = tokens.at(5);
  if (extra !== undefined) {
    throw new KotobunaError("値のあとには何も書けません", extra.pos);
  }
  return {
    kind: "declare",
    typeName: typeToken.text,
    typePos: typeToken.pos,
    name: nameToken.text,
    namePos: nameToken.pos,
    value: parseValue(valueToken),
  };
}

// 「値＋助詞」がいくつか続いて、最後に関数の名前か「にする」が来る
function parseAction(tokens: Token[]): Statement {
  const args: Argument[] = [];
  let i = 0;

  while (i < tokens.length && isValueStart(tokens[i])) {
    const value = parseValue(tokens[i]);
    i++;
    const particle = tokens.at(i);
    if (particle === undefined) {
      throw new KotobunaError("値のあとに「を」などの助詞が必要です", value.pos);
    }
    if (isKana(particle, "にする")) {
      return parseAssignment(args, value, particle, tokens.at(i + 1));
    }
    if (particle.kind !== "kana" || !PARTICLES.has(particle.text)) {
      throw new KotobunaError("ここに「を」などの助詞が必要です", particle.pos);
    }
    args.push({ particle: particle.text, value, pos: particle.pos });
    i++;
  }

  const verb = tokens.at(i);
  if (verb === undefined) {
    const last = tokens[tokens.length - 1];
    throw new KotobunaError(`「${last.text}」のあとに、何をするか（「表示」など）が必要です`, last.pos);
  }
  if (verb.kind !== "word") {
    throw new KotobunaError(`「${verb.text}」の前に値が必要です`, verb.pos);
  }
  const extra = tokens.at(i + 1);
  if (extra !== undefined) {
    throw new KotobunaError(`「${verb.text}」のあとには何も書けません`, extra.pos);
  }
  return { kind: "call", name: verb.text, args, pos: verb.pos };
}

// 「名前」を値にする
function parseAssignment(
  args: Argument[],
  value: Expr,
  suru: Token,
  extra: Token | undefined,
): AssignStatement {
  if (extra !== undefined) {
    throw new KotobunaError("「にする」のあとには何も書けません", extra.pos);
  }
  const target = args.length === 1 && args[0].particle === "を" ? args[0].value : null;
  if (target === null) {
    throw new KotobunaError("何を書き換えるのかがありません（例：「個数」を５にする）", suru.pos);
  }
  if (target.kind !== "name") {
    throw new KotobunaError("書き換えられるのは「」で囲んだ変数だけです", target.pos);
  }
  return { kind: "assign", name: target.name, namePos: target.pos, value };
}

function isKana(token: Token | undefined, text: string): boolean {
  return token !== undefined && token.kind === "kana" && token.text === text;
}

function isValueStart(token: Token): boolean {
  return token.kind === "string" || token.kind === "number" || token.kind === "name";
}

function parseValue(token: Token): Expr {
  switch (token.kind) {
    case "string":
      return { kind: "string", value: token.text, pos: token.pos };
    case "number":
      return { kind: "number", text: token.text, value: BigInt(token.text), pos: token.pos };
    case "name":
      return { kind: "name", name: token.text, pos: token.pos };
    default:
      throw new KotobunaError("ここに値が必要です", token.pos);
  }
}
