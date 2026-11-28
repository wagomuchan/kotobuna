// 変換した C に入れる小さな関数。使ったものだけを、ここで定義した順番で出す
// 整数（int32）と 64 ビット整数（int64）で同じものが要るときは、同じ書き方から作る

export type IntType = "int32" | "int64";
export const INT_TYPES: IntType[] = ["int32", "int64"];

interface IntInfo {
  c: string;
  min: string;
  max: string;
  format: string;
  label: string; // エラーで見せる型の名前
}

export const INT_INFO: Record<IntType, IntInfo> = {
  int32: { c: "int32_t", min: "INT32_MIN", max: "INT32_MAX", format: "PRId32", label: "整数" },
  int64: { c: "int64_t", min: "INT64_MIN", max: "INT64_MAX", format: "PRId64", label: "64ビット整数" },
};

interface RuntimePart {
  deps: string[];
  code: string;
}

const parts = new Map<string, RuntimePart>();

function define(name: string, deps: string[], code: string): void {
  parts.set(name, { deps, code });
}

export const RUNTIME: ReadonlyMap<string, RuntimePart> = parts;

define(
  "kb_runtime_error",
  [],
  `static _Noreturn void kb_runtime_error(int line, int column, const char *message)
{
    fflush(stdout);
    fprintf(stderr, "%s の %d 行目 %d 文字目：%s\\n", kb_file, line, column, message);
    exit(1);
}`,
);

define(
  "kb_overflow",
  ["kb_runtime_error"],
  `static _Noreturn void kb_overflow(int line, int column, bool too_big, const char *type)
{
    char message[256];
    snprintf(message, sizeof message, "計算の答えが%sすぎて、%sに入りません", too_big ? "大き" : "小さ", type);
    kb_runtime_error(line, column, message);
}`,
);

define(
  "kb_no_return",
  ["kb_runtime_error"],
  `static _Noreturn void kb_no_return(const char *name, int line, int column)
{
    char message[512];
    snprintf(message, sizeof message, "「%s」が、値を返さずに終わりました", name);
    kb_runtime_error(line, column, message);
}`,
);

define(
  "kb_check_count",
  ["kb_runtime_error"],
  `static int64_t kb_check_count(int64_t count, int line, int column)
{
    if (count < 0) {
        char message[256];
        snprintf(message, sizeof message, "繰り返す回数が %" PRId64 " になっています。回数は 0 以上にしてください", count);
        kb_runtime_error(line, column, message);
    }
    return count;
}`,
);

define(
  "kb_check_step",
  ["kb_runtime_error"],
  `static int64_t kb_check_step(int64_t step, int line, int column)
{
    if (step <= 0) {
        char message[256];
        snprintf(message, sizeof message, "「ずつ」の数が %" PRId64 " になっています。1 以上にしてください", step);
        kb_runtime_error(line, column, message);
    }
    return step;
}`,
);

// 数えながら繰り返すとき、次の数へ進める。終わりの数を超えるなら進めずに false を返す
// 64 ビット整数のいちばん端でもあふれないように、足す前に符号なしの引き算で確かめる
define(
  "kb_next_up",
  [],
  `static bool kb_next_up(int64_t *n, int64_t end, int64_t step)
{
    if ((uint64_t)end - (uint64_t)*n < (uint64_t)step) {
        return false;
    }
    *n += step;
    return true;
}`,
);

define(
  "kb_next_down",
  [],
  `static bool kb_next_down(int64_t *n, int64_t end, int64_t step)
{
    if ((uint64_t)*n - (uint64_t)end < (uint64_t)step) {
        return false;
    }
    *n -= step;
    return true;
}`,
);

define(
  "kb_check_length",
  ["kb_runtime_error"],
  `static int32_t kb_check_length(int64_t length, int line, int column)
{
    char message[256];
    if (length < 0) {
        snprintf(message, sizeof message, "配列の個数が %" PRId64 " になっています。個数は 0 以上にしてください", length);
        kb_runtime_error(line, column, message);
    }
    if (length > INT32_MAX) {
        snprintf(message, sizeof message, "配列の個数が %" PRId64 " で、大きすぎて作れません", length);
        kb_runtime_error(line, column, message);
    }
    return (int32_t)length;
}`,
);

define(
  "kb_index_error",
  ["kb_runtime_error"],
  `/* 番号は 1 から数える */
static _Noreturn void kb_index_error(int64_t index, int32_t length, const char *name, int line, int column)
{
    char message[512];
    if (index < 1) {
        snprintf(message, sizeof message, "「%s」の %" PRId64 " 番目はありません。番号は 1 から数えます", name, index);
    } else {
        snprintf(message, sizeof message, "「%s」の %" PRId64 " 番目はありません。「%s」は %" PRId32 " 個です",
            name, index, name, length);
    }
    kb_runtime_error(line, column, message);
}`,
);

for (const t of INT_TYPES) {
  const { c } = INT_INFO[t];
  define(
    `kb_array_${t}`,
    ["kb_runtime_error", "kb_check_length"],
    `typedef struct {
    ${c} *items;
    int32_t length;
} kb_array_${t};

static kb_array_${t} kb_new_array_${t}(int64_t length, ${c} value, int line, int column)
{
    kb_array_${t} array = { NULL, kb_check_length(length, line, column) };
    if (array.length > 0) {
        array.items = calloc((size_t)array.length, sizeof(${c}));
        if (array.items == NULL) {
            kb_runtime_error(line, column, "配列を作るためのメモリが足りません");
        }
        if (value != 0) {
            for (int32_t i = 0; i < array.length; i++) {
                array.items[i] = value;
            }
        }
    }
    return array;
}`,
  );
  define(
    `kb_at_${t}`,
    [`kb_array_${t}`, "kb_index_error"],
    `/* 「〇番目」の場所。範囲の外なら止める */
static ${c} *kb_at_${t}(kb_array_${t} array, int64_t index, const char *name, int line, int column)
{
    if (index < 1 || index > array.length) {
        kb_index_error(index, array.length, name, line, column);
    }
    return &array.items[index - 1];
}`,
  );
}

define(
  "kb_read_word",
  [],
  `#define KB_WORD_SIZE 256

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
);

define(
  "kb_input_error",
  ["kb_runtime_error", "kb_read_word"],
  `static _Noreturn void kb_input_error(int line, int column, const kb_word *word, const char *reason)
{
    char message[KB_WORD_SIZE + 128];
    snprintf(message, sizeof message, "入力の「%s%s」%s", word->shown, word->too_long ? "…" : "", reason);
    kb_runtime_error(line, column, message);
}`,
);

for (const t of INT_TYPES) {
  const { c, min, max, label } = INT_INFO[t];
  define(
    `kb_input_${t}`,
    ["kb_read_word", "kb_input_error"],
    `static ${c} kb_input_${t}(int line, int column)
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
        kb_input_error(line, column, &word, "は${label}として読めません");
    }
    /* 符号なしで数えて、入りきらなくなったら数えるのをやめる */
    uint64_t limit = negative ? (uint64_t)${max} + 1 : (uint64_t)${max};
    uint64_t value = 0;
    bool too_big = word.too_long;
    for (; *p != '\\0'; p++) {
        if (*p < '0' || *p > '9') {
            kb_input_error(line, column, &word, "は${label}として読めません");
        }
        uint64_t digit = (uint64_t)(*p - '0');
        if (too_big || value > (limit - digit) / 10) {
            too_big = true;
        } else {
            value = value * 10 + digit;
        }
    }
    if (too_big) {
        kb_input_error(line, column, &word, negative ? "は小さすぎて${label}に入りません" : "は大きすぎて${label}に入りません");
    }
    if (negative) {
        return value == (uint64_t)${max} + 1 ? ${min} : -(${c})value;
    }
    return (${c})value;
}`,
  );
  define(
    `kb_fill_input_${t}`,
    [`kb_array_${t}`, `kb_input_${t}`],
    `/* 「「N」個の${label}の「A」は入力」。入力から一つずつ、個数分読む */
static void kb_fill_input_${t}(kb_array_${t} array, int line, int column)
{
    for (int32_t i = 0; i < array.length; i++) {
        array.items[i] = kb_input_${t}(line, column);
    }
}`,
  );
}

define(
  "kb_print_string",
  [],
  `static void kb_print_string(const char *s)
{
    fputs(s, stdout);
    putchar('\\n');
}`,
);

for (const t of INT_TYPES) {
  const { c, format } = INT_INFO[t];
  define(
    `kb_print_${t}`,
    [],
    `static void kb_print_${t}(${c} x)
{
    printf("%" ${format} "\\n", x);
}`,
  );
}

// 計算。あふれたときと 0 で割ったときは止める
for (const t of INT_TYPES) {
  const { c, min, label } = INT_INFO[t];
  const overflowing = (name: string, builtin: string, tooBig: string) =>
    define(
      `kb_${name}_${t}`,
      ["kb_overflow"],
      `static ${c} kb_${name}_${t}(${c} a, ${c} b, int line, int column)
{
    ${c} result;
    if (${builtin}(a, b, &result)) {
        kb_overflow(line, column, ${tooBig}, "${label}");
    }
    return result;
}`,
    );
  overflowing("add", "__builtin_add_overflow", "b > 0");
  overflowing("sub", "__builtin_sub_overflow", "b < 0");
  overflowing("mul", "__builtin_mul_overflow", "(a < 0) == (b < 0)");
  define(
    `kb_div_${t}`,
    ["kb_runtime_error", "kb_overflow"],
    `static ${c} kb_div_${t}(${c} a, ${c} b, int line, int column)
{
    if (b == 0) {
        kb_runtime_error(line, column, "0 で割ろうとしました");
    }
    if (a == ${min} && b == -1) {
        kb_overflow(line, column, true, "${label}");
    }
    return a / b;
}`,
  );
  define(
    `kb_mod_${t}`,
    ["kb_runtime_error"],
    `static ${c} kb_mod_${t}(${c} a, ${c} b, int line, int column)
{
    if (b == 0) {
        kb_runtime_error(line, column, "0 で割ろうとしました");
    }
    if (b == -1) {
        return 0; /* ${min} % -1 は C では動きが決まっていないので、先に答えを返す */
    }
    return a % b;
}`,
  );
  define(
    `kb_neg_${t}`,
    ["kb_overflow"],
    `static ${c} kb_neg_${t}(${c} a, int line, int column)
{
    if (a == ${min}) {
        kb_overflow(line, column, true, "${label}");
    }
    return -a;
}`,
  );
}

// 型の変換。入りきらなければ止める
define(
  "kb_int64_to_int32",
  ["kb_runtime_error"],
  `static int32_t kb_int64_to_int32(int64_t value, int line, int column)
{
    if (value < INT32_MIN || value > INT32_MAX) {
        char message[256];
        snprintf(message, sizeof message, "変換した答え（%" PRId64 "）が%sすぎて、整数に入りません", value,
            value > 0 ? "大き" : "小さ");
        kb_runtime_error(line, column, message);
    }
    return (int32_t)value;
}`,
);
