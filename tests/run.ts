// すべてのテストを「.kb → C → gcc → 実行 → 出力を比べる」の流れで確かめる
//
// tests/ok/名前.kb   正しく動くプログラム。名前.in を標準入力に渡し、出力を 名前.out と比べる
//                    警告は 名前.warn と比べる（なければ、警告が出ないことを確かめる）
// tests/err/名前.kb  エラーになるべきプログラム。エラーメッセージを 名前.err と比べる
//                    コンパイルが通った場合は、実行時のエラー（標準エラー出力）を比べる

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile } from "../src/compile.ts";

const GCC_FLAGS = ["-std=c11", "-Wall", "-Wextra", "-pedantic", "-Werror", "-O2"];
const GCC_LIBS = ["-lm"]; // 小数の余りで fmod を使う
const TIMEOUT_MS = 5000;

const testsDir = import.meta.dirname;
const workDir = mkdtempSync(join(tmpdir(), "kotobuna-test-"));

// 失敗したときは理由を、通ったときは null を返す
type Result = string | null;

function readIfExists(path: string): string | null {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

function listCases(kind: "ok" | "err"): string[] {
  const dir = join(testsDir, kind);
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir)
    .filter((file) => file.endsWith(".kb"))
    .map((file) => file.slice(0, -".kb".length))
    .sort();
}

type Built =
  | { ok: true; exe: string; warnings: string[] }
  | { ok: false; compileError: string }
  | { ok: false; gccError: string };

function build(kind: "ok" | "err", name: string): Built {
  const source = readFileSync(join(testsDir, kind, `${name}.kb`), "utf8");
  const result = compile(source, `${name}.kb`);
  if (!result.ok) {
    return { ok: false, compileError: result.error };
  }

  const cFile = join(workDir, `${kind}-${name}.c`);
  const exe = join(workDir, `${kind}-${name}`);
  writeFileSync(cFile, result.c);
  const gcc = spawnSync("gcc", [...GCC_FLAGS, cFile, "-o", exe, ...GCC_LIBS], { encoding: "utf8" });
  if (gcc.status !== 0) {
    return { ok: false, gccError: gcc.stderr };
  }
  return { ok: true, exe, warnings: result.warnings };
}

function run(exe: string, input: string) {
  return spawnSync(exe, [], { input, encoding: "utf8", timeout: TIMEOUT_MS });
}

function runOkCase(name: string): Result {
  const built = build("ok", name);
  if (!built.ok) {
    return "compileError" in built
      ? `コンパイルできませんでした\n${built.compileError}`
      : `gcc が通りませんでした\n${built.gccError}`;
  }

  const expectedWarnings = readIfExists(join(testsDir, "ok", `${name}.warn`)) ?? "";
  const warnings = built.warnings.join("\n");
  if (!sameText(warnings, expectedWarnings)) {
    return `警告が違います\n${showDiff(expectedWarnings, warnings)}`;
  }

  const input = readIfExists(join(testsDir, "ok", `${name}.in`)) ?? "";
  const expected = readIfExists(join(testsDir, "ok", `${name}.out`));
  if (expected === null) {
    return `${name}.out がありません`;
  }

  const result = run(built.exe, input);
  if (result.error !== undefined) {
    return `実行できませんでした（${result.error.message}）`;
  }
  if (result.status !== 0) {
    return `終了コードが ${result.status} でした\n${result.stderr}`;
  }
  if (result.stdout !== expected) {
    return showDiff(expected, result.stdout);
  }
  return null;
}

function runErrCase(name: string): Result {
  const expected = readIfExists(join(testsDir, "err", `${name}.err`));
  if (expected === null) {
    return `${name}.err がありません`;
  }

  const built = build("err", name);
  if (!built.ok) {
    if ("gccError" in built) {
      return `gcc が通りませんでした\n${built.gccError}`;
    }
    return sameText(built.compileError, expected) ? null : showDiff(expected, built.compileError);
  }

  const input = readIfExists(join(testsDir, "err", `${name}.in`)) ?? "";
  const result = run(built.exe, input);
  if (result.error !== undefined) {
    return `実行できませんでした（${result.error.message}）`;
  }
  if (result.status === 0) {
    return "エラーになるはずが、最後まで動きました";
  }
  return sameText(result.stderr, expected) ? null : showDiff(expected, result.stderr);
}

// エラーメッセージは、最後の改行の有無を気にせず比べる
function sameText(actual: string, expected: string): boolean {
  return actual.trimEnd() === expected.trimEnd();
}

function showDiff(expected: string, actual: string): string {
  return `期待：\n${indent(expected)}\n実際：\n${indent(actual)}`;
}

function indent(text: string): string {
  return text
    .split("\n")
    .map((line) => `    | ${line}`)
    .join("\n");
}

function main(): number {
  let passed = 0;
  let failed = 0;

  const cases = [
    ...listCases("ok").map((name) => ({ label: `ok/${name}`, run: () => runOkCase(name) })),
    ...listCases("err").map((name) => ({ label: `err/${name}`, run: () => runErrCase(name) })),
  ];

  for (const testCase of cases) {
    const reason = testCase.run();
    if (reason === null) {
      passed++;
      console.log(`通過  ${testCase.label}`);
    } else {
      failed++;
      console.log(`失敗  ${testCase.label}\n${indent(reason)}`);
    }
  }

  console.log(`\n${cases.length} 個中 ${passed} 個が通過、${failed} 個が失敗`);
  return failed === 0 ? 0 : 1;
}

try {
  process.exitCode = main();
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
