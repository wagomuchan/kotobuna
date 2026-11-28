import { readFileSync, writeFileSync } from "node:fs";
import { compile } from "./compile.ts";

const USAGE = "使い方：node src/main.ts 入力.kb [-o 出力.c]";

function main(args: string[]): number {
  let input: string | null = null;
  let output: string | null = null;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "-o") {
      if (i + 1 >= args.length) {
        console.error(USAGE);
        return 2;
      }
      output = args[i + 1];
      i++;
    } else if (input === null) {
      input = args[i];
    } else {
      console.error(USAGE);
      return 2;
    }
  }
  if (input === null) {
    console.error(USAGE);
    return 2;
  }

  let source: string;
  try {
    source = readFileSync(input, "utf8");
  } catch {
    console.error(`ファイル「${input}」を読めませんでした`);
    return 1;
  }

  const result = compile(source, input);
  if (!result.ok) {
    console.error(result.error);
    return 1;
  }
  for (const warning of result.warnings) {
    console.error(warning);
  }
  if (output === null) {
    process.stdout.write(result.c);
  } else {
    writeFileSync(output, result.c);
  }
  return 0;
}

process.exitCode = main(process.argv.slice(2));
