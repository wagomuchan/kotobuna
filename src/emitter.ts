import type { BinaryOperator, CompareOperator, LogicOperator } from "./ast.ts";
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

const HEADERS = [
  "#include <stdint.h>",
  "#include <stdbool.h>",
  "#include <uchar.h>",
  "#include <inttypes.h>",
  "#include <stdio.h>",
  "#include <stdlib.h>",
  "#include <string.h>",
];

// 変換した C に入れる小さな関数。使ったものだけを、この順番で出す
const RUNTIME_NAMES = [
  "kb_runtime_error",
  "kb_overflow",
  "kb_no_return",
  "kb_check_count",
  "kb_check_step",
  "kb_check_length",
  "kb_index_error",
  "kb_array_int32",
  "kb_at_int32",
  "kb_read_word",
  "kb_input_error",
  "kb_input_int32",
  "kb_fill_input_int32",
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
  kb_no_return: {
    deps: ["kb_runtime_error"],
    code: `static _Noreturn void kb_no_return(const char *name, int line, int column)
{
    char message[512];
    snprintf(message, sizeof message, "「%s」が、値を返さずに終わりました", name);
    kb_runtime_error(line, column, message);
}`,
  },
  kb_check_count: {
    deps: ["kb_runtime_error"],
    code: `static int32_t kb_check_count(int32_t count, int line, int column)
{
    if (count < 0) {
        char message[256];
        snprintf(message, sizeof message, "繰り返す回数が %" PRId32 " になっています。回数は 0 以上にしてください", count);
        kb_runtime_error(line, column, message);
    }
    return count;
}`,
  },
  kb_check_step: {
    deps: ["kb_runtime_error"],
    code: `static int32_t kb_check_step(int32_t step, int line, int column)
{
    if (step <= 0) {
        char message[256];
        snprintf(message, sizeof message, "「ずつ」の数が %" PRId32 " になっています。1 以上にしてください", step);
        kb_runtime_error(line, column, message);
    }
    return step;
}`,
  },
  kb_check_length: {
    deps: ["kb_runtime_error"],
    code: `static void kb_check_length(int32_t length, int line, int column)
{
    if (length < 0) {
        char message[256];
        snprintf(message, sizeof message, "配列の個数が %" PRId32 " になっています。個数は 0 以上にしてください", length);
        kb_runtime_error(line, column, message);
    }
}`,
  },
  kb_index_error: {
    deps: ["kb_runtime_error"],
    code: `/* 番号は 1 から数える */
static _Noreturn void kb_index_error(int32_t index, int32_t length, const char *name, int line, int column)
{
    char message[512];
    if (index < 1) {
        snprintf(message, sizeof message, "「%s」の %" PRId32 " 番目はありません。番号は 1 から数えます", name, index);
    } else {
        snprintf(message, sizeof message, "「%s」の %" PRId32 " 番目はありません。「%s」は %" PRId32 " 個です",
            name, index, name, length);
    }
    kb_runtime_error(line, column, message);
}`,
  },
  kb_array_int32: {
    deps: ["kb_runtime_error", "kb_check_length"],
    code: `typedef struct {
    int32_t *items;
    int32_t length;
} kb_array_int32;

static kb_array_int32 kb_new_array_int32(int32_t length, int32_t value, int line, int column)
{
    kb_check_length(length, line, column);
    kb_array_int32 array = { NULL, length };
    if (length > 0) {
        array.items = calloc((size_t)length, sizeof(int32_t));
        if (array.items == NULL) {
            kb_runtime_error(line, column, "配列を作るためのメモリが足りません");
        }
        if (value != 0) {
            for (int32_t i = 0; i < length; i++) {
                array.items[i] = value;
            }
        }
    }
    return array;
}`,
  },
  kb_at_int32: {
    deps: ["kb_array_int32", "kb_index_error"],
    code: `/* 「〇番目」の場所。範囲の外なら止める */
static int32_t *kb_at_int32(kb_array_int32 array, int32_t index, const char *name, int line, int column)
{
    if (index < 1 || index > array.length) {
        kb_index_error(index, array.length, name, line, column);
    }
    return &array.items[index - 1];
}`,
  },
  kb_read_word: {
    deps: [],
    code: `#define KB_WORD_SIZE 256

/* 入力から読んだ一つ */
typedef struct {
    char shown[KB_WORD_SIZE]; /* 入力に書いてあったとおりの形。エラーで見せる */
    char ascii[KB_WORD_SIZE]; /* 全角を半角にそろえた形 */
    bool too_long;
} kb_word;

static bool kb_is_space(long code)
{
    return code == ' ' || code == '\\t' || code == '\\n' || code == '\\r' || code == '\\v' || code == '\\f'
        || code == 0x3000;
}

/* 全角の英数字・記号（U+FF01 から U+FF5E）と、数学のマイナス（U+2212）を半角にそろえる */
static char kb_ascii_of(long code)
{
    if (code >= 0xff01 && code <= 0xff5e) {
        return (char)(code - 0xfee0);
    }
    if (code == 0x2212) {
        return '-';
    }
    if (code < 0x80) {
        return (char)code;
    }
    return '?';
}

/* UTF-8 の 1 文字を読んで、文字の番号を返す。bytes には読んだとおりのバイトを入れる。入力の終わりなら -1 */
static long kb_read_char(char bytes[4], int *length)
{
    int c = getchar();
    if (c == EOF) {
        return -1;
    }
    bytes[0] = (char)c;
    *length = 1;
    if (c < 0x80) {
        return c;
    }
    int extra = c >= 0xf0 ? 3 : c >= 0xe0 ? 2 : c >= 0xc0 ? 1 : 0;
    if (extra == 0) {
        return 0xfffd; /* 壊れた UTF-8 */
    }
    long code = c & (extra == 1 ? 0x1f : extra == 2 ? 0x0f : 0x07);
    for (int i = 0; i < extra; i++) {
        int next = getchar();
        if (next == EOF || (next & 0xc0) != 0x80) {
            if (next != EOF) {
                ungetc(next, stdin);
            }
            return 0xfffd; /* 壊れた UTF-8 */
        }
        bytes[*length] = (char)next;
        (*length)++;
        code = (code << 6) | (next & 0x3f);
    }
    return code;
}

/* 空白と改行で区切った一つを読む。全角スペースも区切りとして読む。入力がもうなければ false */
static bool kb_read_word(kb_word *word)
{
    char bytes[4];
    int length;
    long code;
    do {
        code = kb_read_char(bytes, &length);
        if (code < 0) {
            return false;
        }
    } while (kb_is_space(code));

    size_t shown = 0;
    size_t ascii = 0;
    word->too_long = false;
    while (code >= 0 && !kb_is_space(code)) {
        if (shown + (size_t)length < KB_WORD_SIZE && ascii + 1 < KB_WORD_SIZE) {
            memcpy(word->shown + shown, bytes, (size_t)length);
            shown += (size_t)length;
            word->ascii[ascii] = kb_ascii_of(code);
            ascii++;
        } else {
            word->too_long = true;
        }
        code = kb_read_char(bytes, &length);
    }
    word->shown[shown] = '\\0';
    word->ascii[ascii] = '\\0';
    return true;
}`,
  },
  kb_input_error: {
    deps: ["kb_runtime_error", "kb_read_word"],
    code: `static _Noreturn void kb_input_error(int line, int column, const kb_word *word, const char *reason)
{
    char message[KB_WORD_SIZE + 128];
    snprintf(message, sizeof message, "入力の「%s%s」%s", word->shown, word->too_long ? "…" : "", reason);
    kb_runtime_error(line, column, message);
}`,
  },
  kb_input_int32: {
    deps: ["kb_read_word", "kb_input_error"],
    code: `static int32_t kb_input_int32(int line, int column)
{
    kb_word word;
    if (!kb_read_word(&word)) {
        kb_runtime_error(line, column, "入力がもうありません");
    }
    const char *p = word.ascii;
    bool negative = false;
    if (*p == '+' || *p == '-') {
        negative = *p == '-';
        p++;
    }
    if (*p == '\\0') {
        kb_input_error(line, column, &word, "は整数として読めません");
    }
    int64_t value = 0;
    for (; *p != '\\0'; p++) {
        if (*p < '0' || *p > '9') {
            kb_input_error(line, column, &word, "は整数として読めません");
        }
        if (value <= INT32_MAX + 1LL) { /* これ以上大きくなっても結果は同じなので、あふれないように止める */
            value = value * 10 + (*p - '0');
        }
    }
    if (word.too_long || value > (negative ? INT32_MAX + 1LL : INT32_MAX)) {
        kb_input_error(line, column, &word, negative ? "は小さすぎて整数に入りません" : "は大きすぎて整数に入りません");
    }
    return (int32_t)(negative ? -value : value);
}`,
  },
  kb_fill_input_int32: {
    deps: ["kb_array_int32", "kb_input_int32"],
    code: `/* 「「N」個の整数の「A」は入力」。入力から一つずつ、個数分読む */
static void kb_fill_input_int32(kb_array_int32 array, int line, int column)
{
    for (int32_t i = 0; i < array.length; i++) {
        array.items[i] = kb_input_int32(line, column);
    }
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

const C_TYPES: Record<ScalarType, string> = {
  string: "const char *",
  int32: "int32_t",
  bool: "bool",
};

// 配列は、要素の型ごとに kb_array_int32 のような構造体にする
const ARRAY_RUNTIME: Record<ScalarType, RuntimeName | null> = {
  string: null,
  int32: "kb_array_int32",
  bool: null,
};

// 配列に「入力」で個数分読む関数
const FILL_INPUT_RUNTIME: Record<ScalarType, RuntimeName | null> = {
  string: null,
  int32: "kb_fill_input_int32",
  bool: null,
};

// 配列の「〇番目」を取り出す関数
const AT_RUNTIME: Record<ScalarType, RuntimeName | null> = {
  string: null,
  int32: "kb_at_int32",
  bool: null,
};

function cType(type: Type): string {
  return typeof type === "string" ? C_TYPES[type] : `kb_array_${type.element}`;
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

// 「表示」で使う関数。型ごとに違う（null の型は、型チェックで表示できないことにしてある）
const PRINTERS: Record<ScalarType, RuntimeName | null> = {
  string: "kb_print_string",
  int32: "kb_print_int32",
  bool: null,
};

// 「入力」で使う関数。型ごとに違う
const INPUT_FUNCTIONS: Record<ScalarType, RuntimeName | null> = {
  string: null,
  int32: "kb_input_int32",
  bool: null,
};

const BINARY_FUNCTIONS: Record<BinaryOperator, RuntimeName> = {
  "+": "kb_add_int32",
  "-": "kb_sub_int32",
  "×": "kb_mul_int32",
  "÷": "kb_div_int32",
  "%": "kb_mod_int32",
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
  private readonly used = new Set<RuntimeName>();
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
    for (const name of RUNTIME_NAMES) {
      if (this.used.has(name)) {
        parts.push(RUNTIME[name].code + "\n\n");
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
        const runtime = ARRAY_RUNTIME[param.type.element];
        if (runtime !== null) {
          this.use(runtime);
        }
      }
      return `${cType(param.type)} ${cName(param)}`;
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

  private use(name: RuntimeName): string {
    this.used.add(name);
    for (const dep of RUNTIME[name].deps) {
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
        return `{ ${cType(statement.value.type)} kb_r${id} = ${value}; ${frees}return kb_r${id}; }`;
      }
      case "declareArray": {
        const variable = statement.variable;
        const name = cName(variable);
        const element = elementOf(variable);
        const runtime = ARRAY_RUNTIME[element];
        if (runtime === null) {
          throw new Error(`${element} の配列はまだ作れないはず`);
        }
        this.use(runtime);
        this.frames[this.frames.length - 1].arrays.push(name);
        const input = statement.value?.kind === "input" ? statement.value : null;
        const value = statement.value === null || input !== null ? "0" : this.emitExpr(statement.value);
        const create = `kb_new_array_${element}(${this.emitExpr(statement.size)}, ${value}, ${positionArgs(statement.pos)})`;
        let declaration = `${cType(variable.type)} ${name} = ${create};`;
        if (input !== null) {
          const fill = FILL_INPUT_RUNTIME[element];
          if (fill === null) {
            throw new Error(`${element} の配列は入力で読めないはず`);
          }
          declaration += ` ${this.use(fill)}(${name}, ${positionArgs(input.pos)});`;
        }
        return variable.read ? declaration : `${declaration} (void)${name};`;
      }
      case "declare": {
        const name = cName(statement.variable);
        const declaration = `${cType(statement.variable.type)} ${name} = ${this.emitExpr(statement.value)};`;
        return statement.variable.read ? declaration : `${declaration} (void)${name};`;
      }
      case "assign":
        return this.emitAssign(statement.target, statement.value);
      case "print": {
        const printer = PRINTERS[scalarOf(statement.value.type)];
        if (printer === null) {
          throw new Error(`${statement.value.type} は表示できないはず`);
        }
        return `${this.use(printer)}(${this.emitExpr(statement.value)});`;
      }
    }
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
    const element = elementOf(variable);
    const runtime = AT_RUNTIME[element];
    if (runtime === null) {
      throw new Error(`${element} の配列はまだ作れないはず`);
    }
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
      `${pad}for (int32_t kb_k${id} = 0, kb_count${id} = ${count}; kb_k${id} < kb_count${id}; kb_k${id}++) {`,
      ...this.emitBlock(statement.body, depth + 1, true),
      `${pad}}`,
    ];
  }

  // 始め・終わり・〇ずつ は始めに一度だけ見る。数える変数は int64_t で数えて、あふれないようにする
  private emitFor(statement: Extract<TypedStatement, { kind: "for" }>, depth: number): string[] {
    const pad = INDENT.repeat(depth);
    const id = ++this.tempCount;
    const n = `kb_n${id}`;
    const end = `kb_end${id}`;
    const inits = [`int64_t ${n} = ${this.emitExpr(statement.from)}`, `${end} = ${this.emitExpr(statement.to)}`];
    let advance = statement.down ? `${n}--` : `${n}++`;
    if (statement.step !== null && statement.stepPos !== null) {
      const step = `kb_step${id}`;
      inits.push(`${step} = ${this.use("kb_check_step")}(${this.emitExpr(statement.step)}, ${positionArgs(statement.stepPos)})`);
      advance = statement.down ? `${n} -= ${step}` : `${n} += ${step}`;
    }
    const compare = statement.down ? ">=" : "<=";

    const variable = statement.variable;
    const name = cName(variable);
    const declare = `const ${cType(variable.type)} ${name} = (${cType(variable.type)})${n};`;
    return [
      this.lineDirective(statement.line),
      `${pad}for (${inits.join(", ")}; ${n} ${compare} ${end}; ${advance}) {`,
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
      this.temps.push(`${cType(operand.type)} ${name};`);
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
        return toCString(expr.value);
      case "int":
        return expr.value === -2147483648n ? "INT32_MIN" : expr.value.toString();
      case "variable":
        return cName(expr.variable);
      case "index":
        return `(*${this.emitAt(expr.variable, expr.index, expr.pos)})`;
      case "length":
        return `${cName(expr.variable)}.length`;
      case "negate":
        return `${this.use("kb_neg_int32")}(${this.emitExpr(expr.operand)}, ${positionArgs(expr.pos)})`;
      case "input": {
        const func = INPUT_FUNCTIONS[expr.type];
        if (func === null) {
          throw new Error(`${expr.type} は入力で読めないはず`);
        }
        return `${this.use(func)}(${positionArgs(expr.pos)})`;
      }
      case "call":
        return this.emitCall(expr.call);
      case "binary": {
        const func = this.use(BINARY_FUNCTIONS[expr.op]);
        const { values, prefix } = this.emitOperands([expr.left, expr.right]);
        return sequenced(prefix, `${func}(${values[0]}, ${values[1]}, ${positionArgs(expr.pos)})`);
      }
      case "compare": {
        const op = COMPARE_OPERATORS[expr.op];
        const { values, prefix } = this.emitOperands([expr.left, expr.right]);
        if (expr.left.type === "string") {
          return sequenced(prefix, `(strcmp(${values[0]}, ${values[1]}) ${op} 0)`);
        }
        return sequenced(prefix, `(${values[0]} ${op} ${values[1]})`);
      }
      case "logic":
        return `(${this.emitExpr(expr.left)} ${LOGIC_OPERATORS[expr.op]} ${this.emitExpr(expr.right)})`;
    }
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
    case "compare":
    case "logic":
      return containsCall(expr.left) || containsCall(expr.right);
    case "negate":
      return containsCall(expr.operand);
    case "index":
      return containsCall(expr.index);
    default:
      return false;
  }
}

// 計算しても何も起きない（エラーにも表示にもならない）式
function isPure(expr: TypedExpr): boolean {
  return expr.kind === "int" || expr.kind === "string" || expr.kind === "variable" || expr.kind === "length";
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
