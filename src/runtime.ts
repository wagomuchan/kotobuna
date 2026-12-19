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

// 文字列。char32_t の並びと、その長さ（文字数）。書き換えないので、「〇番目」は元の並びの一部を指すだけで作れる
// つなげて作った文字列は、後ろに空きのある入れ物（kb_buffer）に入っている。入れ物を持たない文字列は buffer が NULL
define(
  "kb_string",
  [],
  `typedef struct {
    size_t used; /* 前から何文字まで使っているか */
    size_t capacity;
    char32_t chars[];
} kb_buffer;

typedef struct {
    const char32_t *chars;
    int32_t length;
    kb_buffer *buffer;
} kb_string;`,
);

// 入力から読んだ文字列など、プログラムの終わりまで使うものを覚えておき、終わるときに解放する
define(
  "kb_keep",
  ["kb_runtime_error"],
  `static void **kb_kept = NULL;
static size_t kb_kept_count = 0;
static size_t kb_kept_capacity = 0;

static void kb_free_kept(void)
{
    for (size_t i = 0; i < kb_kept_count; i++) {
        free(kb_kept[i]);
    }
    free(kb_kept);
}

static void kb_keep(void *pointer)
{
    if (kb_kept_count == kb_kept_capacity) {
        if (kb_kept_capacity == 0) {
            atexit(kb_free_kept);
        }
        size_t capacity = kb_kept_capacity == 0 ? 16 : kb_kept_capacity * 2;
        void **grown = realloc(kb_kept, capacity * sizeof(void *));
        if (grown == NULL) {
            kb_runtime_error(0, 0, "メモリが足りません");
        }
        kb_kept = grown;
        kb_kept_capacity = capacity;
    }
    kb_kept[kb_kept_count] = pointer;
    kb_kept_count++;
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
  `/* 番号は 1 から数える。unit は「個」（配列）か「文字」（文字列） */
static _Noreturn void kb_index_error(int64_t index, int32_t length, const char *name, const char *unit, int line, int column)
{
    char message[512];
    if (index < 1) {
        snprintf(message, sizeof message, "「%s」の %" PRId64 " 番目はありません。番号は 1 から数えます", name, index);
    } else {
        snprintf(message, sizeof message, "「%s」の %" PRId64 " 番目はありません。「%s」は %" PRId32 " %sです",
            name, index, name, length, unit);
    }
    kb_runtime_error(line, column, message);
}`,
);

// 配列は、要素の型ごとに同じ書き方で作る
// [型, C の型, 0 でない値かを調べる式]
const ARRAY_ELEMENTS: [string, string, string][] = [
  ["int32", "int32_t", "value != 0"],
  ["int64", "int64_t", "value != 0"],
  ["float64", "double", "value != 0"],
  ["bool", "bool", "value"],
  ["string", "kb_string", "value.length != 0"],
];

for (const [t, c, nonZero] of ARRAY_ELEMENTS) {
  define(
    `kb_array_${t}`,
    t === "string" ? ["kb_runtime_error", "kb_check_length", "kb_string"] : ["kb_runtime_error", "kb_check_length"],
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
        if (${nonZero}) {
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
        kb_index_error(index, array.length, name, "個", line, column);
    }
    return &array.items[index - 1];
}`,
  );
}

// 小数を、元の値に戻せるいちばん短い形にする（Python の表示と同じ考え方）
// 3.0 は「3.0」、とても大きい数と小さい数は指数の形（1e+20、1.5e-07）にする
define(
  "kb_format_float64",
  [],
  `static void kb_format_float64(double x, char *out, size_t size)
{
    if (x == 0) {
        snprintf(out, size, "%s", signbit(x) ? "-0.0" : "0.0");
        return;
    }
    /* 桁数を増やしながら、元の値に戻る最初の形を探す */
    char scientific[40];
    for (int precision = 1; precision <= 17; precision++) {
        snprintf(scientific, sizeof scientific, "%.*e", precision - 1, x);
        if (strtod(scientific, NULL) == x) {
            break;
        }
    }
    /* scientific は「-1.2345e+05」の形。数字の並びと、10 の何乗かに分ける */
    const char *p = scientific;
    bool negative = *p == '-';
    if (negative) {
        p++;
    }
    char digits[32] = { 0 };
    size_t count = 0;
    for (; *p != 'e'; p++) {
        if (*p != '.') {
            digits[count] = *p;
            count++;
        }
    }
    int exponent = atoi(p + 1);

    char result[64];
    size_t n = 0;
    if (negative) {
        result[n++] = '-';
    }
    if (exponent < -4 || exponent >= 16) {
        result[n++] = digits[0];
        if (count > 1) {
            result[n++] = '.';
            for (size_t i = 1; i < count; i++) {
                result[n++] = digits[i];
            }
        }
        snprintf(result + n, sizeof result - n, "e%c%02d", exponent < 0 ? '-' : '+', exponent < 0 ? -exponent : exponent);
    } else if (exponent >= 0) {
        for (int i = 0; i <= exponent; i++) {
            result[n++] = (size_t)i < count ? digits[i] : '0';
        }
        result[n++] = '.';
        if ((size_t)exponent + 1 < count) {
            for (size_t i = (size_t)exponent + 1; i < count; i++) {
                result[n++] = digits[i];
            }
        } else {
            result[n++] = '0';
        }
        result[n] = '\\0';
    } else {
        result[n++] = '0';
        result[n++] = '.';
        for (int i = 0; i < -exponent - 1; i++) {
            result[n++] = '0';
        }
        for (size_t i = 0; i < count; i++) {
            result[n++] = digits[i];
        }
        result[n] = '\\0';
    }
    snprintf(out, size, "%s", result);
}`,
);

// 入力を 1 文字ずつ読む
define(
  "kb_read_char",
  [],
  `static bool kb_is_space(long code)
{
    return code == ' ' || code == '\\t' || code == '\\n' || code == '\\r' || code == '\\v' || code == '\\f'
        || code == 0x3000;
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
}`,
);

// 数として読む一つ。入力から読んだものと、数に変換する文字列のどちらにも使う
define(
  "kb_word",
  [],
  `#define KB_WORD_SIZE 256

/* 数として読む一つ */
typedef struct {
    char shown[KB_WORD_SIZE]; /* 書いてあったとおりの形。エラーで見せる */
    char ascii[KB_WORD_SIZE]; /* 全角を半角にそろえた形 */
    bool too_long;
} kb_word;

/* 全角の英数字・記号（U+FF01 から U+FF5E）と、数学のマイナス（U+2212）を半角にそろえる */
static char kb_ascii_of(long code)
{
    if (code >= 0xff01 && code <= 0xff5e) {
        return (char)(code - 0xfee0);
    }
    if (code == 0x2212) {
        return '-';
    }
    if (code > 0 && code < 0x80) { /* 0 は文字列の終わりと見分けられないので読めない文字にする */
        return (char)code;
    }
    return '?';
}`,
);

// 入力から、空白と改行で区切った一つ（数を読むとき）を読む
define(
  "kb_read_word",
  ["kb_read_char", "kb_word"],
  `/* 空白と改行で区切った一つを読む。全角スペースも区切りとして読む。入力がもうなければ false */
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

// 読んだ一つ（kb_word）が数として読めなかったとき。subject は何を読んでいたか（「入力の」「変換する文字列」）
define(
  "kb_word_error",
  ["kb_runtime_error", "kb_word"],
  `static _Noreturn void kb_word_error(int line, int column, const char *subject, const kb_word *word, const char *reason)
{
    char message[KB_WORD_SIZE + 128];
    snprintf(message, sizeof message, "%s「%s%s」%s", subject, word->shown, word->too_long ? "…" : "", reason);
    kb_runtime_error(line, column, message);
}`,
);

for (const t of INT_TYPES) {
  const { c, min, max, label } = INT_INFO[t];
  define(
    `kb_parse_${t}`,
    ["kb_word", "kb_word_error"],
    `static ${c} kb_parse_${t}(const kb_word *word, const char *subject, int line, int column)
{
    const char *p = word->ascii;
    bool negative = false;
    if (*p == '+' || *p == '-') {
        negative = *p == '-';
        p++;
    }
    if (*p == '\\0') {
        kb_word_error(line, column, subject, word, "は${label}として読めません");
    }
    /* 符号なしで数えて、入りきらなくなったら数えるのをやめる */
    uint64_t limit = negative ? (uint64_t)${max} + 1 : (uint64_t)${max};
    uint64_t value = 0;
    bool too_big = word->too_long;
    for (; *p != '\\0'; p++) {
        if (*p < '0' || *p > '9') {
            kb_word_error(line, column, subject, word, "は${label}として読めません");
        }
        uint64_t digit = (uint64_t)(*p - '0');
        if (too_big || value > (limit - digit) / 10) {
            too_big = true;
        } else {
            value = value * 10 + digit;
        }
    }
    if (too_big) {
        kb_word_error(line, column, subject, word, negative ? "は小さすぎて${label}に入りません" : "は大きすぎて${label}に入りません");
    }
    if (negative) {
        return value == (uint64_t)${max} + 1 ? ${min} : -(${c})value;
    }
    return (${c})value;
}`,
  );
  define(
    `kb_input_${t}`,
    ["kb_read_word", `kb_parse_${t}`],
    `static ${c} kb_input_${t}(int line, int column)
{
    kb_word word;
    if (!kb_read_word(&word)) {
        kb_runtime_error(line, column, "入力がもうありません");
    }
    return kb_parse_${t}(&word, "入力の", line, column);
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
  "kb_parse_float64",
  ["kb_word", "kb_word_error"],
  `/* 「-1.5」「3」「1e-5」の形か。「.5」「5.」や inf、nan は読まない */
static bool kb_is_decimal(const char *p)
{
    if (*p == '+' || *p == '-') {
        p++;
    }
    if (*p < '0' || *p > '9') {
        return false;
    }
    while (*p >= '0' && *p <= '9') {
        p++;
    }
    if (*p == '.') {
        p++;
        if (*p < '0' || *p > '9') {
            return false;
        }
        while (*p >= '0' && *p <= '9') {
            p++;
        }
    }
    if (*p == 'e' || *p == 'E') {
        p++;
        if (*p == '+' || *p == '-') {
            p++;
        }
        if (*p < '0' || *p > '9') {
            return false;
        }
        while (*p >= '0' && *p <= '9') {
            p++;
        }
    }
    return *p == '\\0';
}

static double kb_parse_float64(const kb_word *word, const char *subject, int line, int column)
{
    if (word->too_long || !kb_is_decimal(word->ascii)) {
        kb_word_error(line, column, subject, word, "は小数として読めません");
    }
    double value = strtod(word->ascii, NULL);
    if (!isfinite(value)) {
        kb_word_error(line, column, subject, word, "は大きすぎて小数に入りません");
    }
    return value;
}`,
);

define(
  "kb_input_float64",
  ["kb_read_word", "kb_parse_float64"],
  `static double kb_input_float64(int line, int column)
{
    kb_word word;
    if (!kb_read_word(&word)) {
        kb_runtime_error(line, column, "入力がもうありません");
    }
    return kb_parse_float64(&word, "入力の", line, column);
}`,
);

define(
  "kb_fill_input_float64",
  ["kb_array_float64", "kb_input_float64"],
  `/* 「「N」個の小数の「A」は入力」。入力から一つずつ、個数分読む */
static void kb_fill_input_float64(kb_array_float64 array, int line, int column)
{
    for (int32_t i = 0; i < array.length; i++) {
        array.items[i] = kb_input_float64(line, column);
    }
}`,
);

// 文字列を書く（改行しない）。char32_t を UTF-8 にして出す
define(
  "kb_write_string",
  ["kb_string"],
  `static void kb_put_utf8(char32_t c)
{
    if (c < 0x80) {
        putchar((int)c);
    } else if (c < 0x800) {
        putchar((int)(0xc0 | (c >> 6)));
        putchar((int)(0x80 | (c & 0x3f)));
    } else if (c < 0x10000) {
        putchar((int)(0xe0 | (c >> 12)));
        putchar((int)(0x80 | ((c >> 6) & 0x3f)));
        putchar((int)(0x80 | (c & 0x3f)));
    } else {
        putchar((int)(0xf0 | (c >> 18)));
        putchar((int)(0x80 | ((c >> 12) & 0x3f)));
        putchar((int)(0x80 | ((c >> 6) & 0x3f)));
        putchar((int)(0x80 | (c & 0x3f)));
    }
}

static void kb_write_string(kb_string s)
{
    for (int32_t i = 0; i < s.length; i++) {
        kb_put_utf8(s.chars[i]);
    }
}`,
);

// 1 文字目から順に、文字の番号で比べる。a が先なら負、同じなら 0、あとなら正
define(
  "kb_compare_string",
  ["kb_string"],
  `static int kb_compare_string(kb_string a, kb_string b)
{
    int32_t n = a.length < b.length ? a.length : b.length;
    for (int32_t i = 0; i < n; i++) {
        if (a.chars[i] != b.chars[i]) {
            return a.chars[i] < b.chars[i] ? -1 : 1;
        }
    }
    return a.length < b.length ? -1 : a.length > b.length ? 1 : 0;
}`,
);

// 文字列の「〇番目」。元の並びの一部を指すだけなので、写さない
define(
  "kb_char_at",
  ["kb_string", "kb_index_error"],
  `static kb_string kb_char_at(kb_string s, int64_t index, const char *name, int line, int column)
{
    if (index < 1 || index > s.length) {
        kb_index_error(index, s.length, name, "文字", line, column);
    }
    return (kb_string){ s.chars + (index - 1), 1, NULL };
}`,
);

// 「「S」の２番目から４番目まで」。両はしを含む。始めが終わりより後ろなら空の文字列（「４から３まで繰り返す」が一回も回らないのと同じ）
define(
  "kb_slice_string",
  ["kb_string", "kb_index_error"],
  `static kb_string kb_slice_string(kb_string s, int64_t from, int64_t to, const char *name, int line, int column)
{
    if (from > to) {
        return (kb_string){ U"", 0, NULL };
    }
    if (from < 1 || from > s.length) {
        kb_index_error(from, s.length, name, "文字", line, column);
    }
    if (to > s.length) {
        kb_index_error(to, s.length, name, "文字", line, column);
    }
    return (kb_string){ s.chars + (from - 1), (int32_t)(to - from + 1), s.buffer };
}`,
);

// 「「文字」が「英字」の何番目か」。前から探して、いちばん前に見つかった場所（1 から数える）。見つからなければ 0
define(
  "kb_search_string",
  ["kb_string"],
  `static int32_t kb_search_string(kb_string needle, kb_string haystack)
{
    if (needle.length == 0) {
        return 1; /* 空の文字列は、いちばん前で見つかったことにする */
    }
    if (needle.length > haystack.length) {
        return 0;
    }
    for (int32_t start = 0; start <= haystack.length - needle.length; start++) {
        if (memcmp(haystack.chars + start, needle.chars, (size_t)needle.length * sizeof(char32_t)) == 0) {
            return start + 1;
        }
    }
    return 0;
}`,
);

// 入力から文字列を一つ読む。長さに上限はない。読んだ文字列はプログラムの終わりまで使える
define(
  "kb_input_string",
  ["kb_string", "kb_read_char", "kb_keep"],
  `static kb_string kb_input_string(int line, int column)
{
    char bytes[4];
    int length;
    long code;
    do {
        code = kb_read_char(bytes, &length);
        if (code < 0) {
            kb_runtime_error(line, column, "入力がもうありません");
        }
    } while (kb_is_space(code));

    size_t capacity = 16;
    size_t count = 0;
    char32_t *chars = malloc(capacity * sizeof(char32_t));
    if (chars == NULL) {
        kb_runtime_error(line, column, "入力を読むためのメモリが足りません");
    }
    while (code >= 0 && !kb_is_space(code)) {
        if (count == capacity) {
            capacity *= 2;
            char32_t *grown = realloc(chars, capacity * sizeof(char32_t));
            if (grown == NULL || capacity > INT32_MAX) {
                kb_runtime_error(line, column, "入力の文字列が長すぎます");
            }
            chars = grown;
        }
        chars[count] = (char32_t)code;
        count++;
        code = kb_read_char(bytes, &length);
    }
    kb_keep(chars);
    return (kb_string){ chars, (int32_t)count, NULL };
}`,
);

define(
  "kb_fill_input_string",
  ["kb_array_string", "kb_input_string"],
  `/* 「「N」個の文字列の「A」は入力」。入力から一つずつ、個数分読む */
static void kb_fill_input_string(kb_array_string array, int line, int column)
{
    for (int32_t i = 0; i < array.length; i++) {
        array.items[i] = kb_input_string(line, column);
    }
}`,
);

// 値を書く（改行しない）。「表示」は、これを空白で区切って並べ、最後に改行する
for (const t of INT_TYPES) {
  const { c, format } = INT_INFO[t];
  define(
    `kb_write_${t}`,
    [],
    `static void kb_write_${t}(${c} x)
{
    printf("%" ${format}, x);
}`,
  );
}

define(
  "kb_write_float64",
  ["kb_format_float64"],
  `static void kb_write_float64(double x)
{
    char text[64];
    kb_format_float64(x, text, sizeof text);
    fputs(text, stdout);
}`,
);

define(
  "kb_write_bool",
  [],
  `static void kb_write_bool(bool x)
{
    fputs(x ? "真" : "偽", stdout);
}`,
);

// 一つだけ表示するときは、書いて改行する。配列は、要素を空白で区切って書く
for (const [t, c] of ARRAY_ELEMENTS) {
  define(
    `kb_print_${t}`,
    [`kb_write_${t}`],
    `static void kb_print_${t}(${c} x)
{
    kb_write_${t}(x);
    putchar('\\n');
}`,
  );
  define(
    `kb_write_array_${t}`,
    [`kb_array_${t}`, `kb_write_${t}`],
    `static void kb_write_array_${t}(kb_array_${t} array)
{
    for (int32_t i = 0; i < array.length; i++) {
        if (i > 0) {
            putchar(' ');
        }
        kb_write_${t}(array.items[i]);
    }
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

// 小数の計算。答えが大きすぎて inf になったら止める（もとの値は inf や nan にならないので、nan にはならない）
define(
  "kb_check_float64",
  ["kb_runtime_error"],
  `static double kb_check_float64(double result, int line, int column)
{
    if (!isfinite(result)) {
        kb_runtime_error(line, column, result > 0 ? "計算の答えが大きすぎて、小数に入りません" : "計算の答えが小さすぎて、小数に入りません");
    }
    return result;
}`,
);

for (const [name, op] of [
  ["add", "+"],
  ["sub", "-"],
  ["mul", "*"],
]) {
  define(
    `kb_${name}_float64`,
    ["kb_check_float64"],
    `static double kb_${name}_float64(double a, double b, int line, int column)
{
    return kb_check_float64(a ${op} b, line, column);
}`,
  );
}

define(
  "kb_div_float64",
  ["kb_runtime_error", "kb_check_float64"],
  `static double kb_div_float64(double a, double b, int line, int column)
{
    if (b == 0) {
        kb_runtime_error(line, column, "0 で割ろうとしました");
    }
    return kb_check_float64(a / b, line, column);
}`,
);

define(
  "kb_mod_float64",
  ["kb_runtime_error"],
  `/* 答えの符号は、割られる数に合わせる（C の fmod と同じ） */
static double kb_mod_float64(double a, double b, int line, int column)
{
    if (b == 0) {
        kb_runtime_error(line, column, "0 で割ろうとしました");
    }
    return fmod(a, b);
}`,
);

define(
  "kb_neg_float64",
  [],
  `static double kb_neg_float64(double a, int line, int column)
{
    (void)line;
    (void)column;
    return -a;
}`,
);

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

// 小数を整数に変換するときは、0 に近いほうへ切り捨てる（C の (int32_t)x と同じ）
// この範囲の小数なら、切り捨てたあとに入りきる
const FLOAT_RANGES: Record<IntType, string> = {
  int32: "value > -2147483649.0 && value < 2147483648.0",
  int64: "value >= -9223372036854775808.0 && value < 9223372036854775808.0",
};

for (const t of INT_TYPES) {
  const { c, label } = INT_INFO[t];
  define(
    `kb_float64_to_${t}`,
    ["kb_runtime_error", "kb_format_float64"],
    `static ${c} kb_float64_to_${t}(double value, int line, int column)
{
    if (!(${FLOAT_RANGES[t]})) {
        char text[64];
        char message[256];
        kb_format_float64(value, text, sizeof text);
        snprintf(message, sizeof message, "変換した答え（%s）が%sすぎて、${label}に入りません", text, value > 0 ? "大き" : "小さ");
        kb_runtime_error(line, column, message);
    }
    return (${c})value;
}`,
  );
}

// 文字列と数の変換。文字列を数にするときは、入力から数を読むときと同じ決まりで読む
define(
  "kb_word_from_string",
  ["kb_word", "kb_string"],
  `/* 文字列を、入力から読んだ一つと同じ形（kb_word）にする。全角の英数字は半角にそろえる */
static void kb_word_from_string(kb_string s, kb_word *word)
{
    size_t shown = 0;
    size_t ascii = 0;
    word->too_long = false;
    for (int32_t i = 0; i < s.length; i++) {
        char32_t c = s.chars[i];
        char bytes[4];
        size_t length = 0;
        if (c < 0x80) {
            bytes[length++] = (char)c;
        } else if (c < 0x800) {
            bytes[length++] = (char)(0xc0 | (c >> 6));
            bytes[length++] = (char)(0x80 | (c & 0x3f));
        } else if (c < 0x10000) {
            bytes[length++] = (char)(0xe0 | (c >> 12));
            bytes[length++] = (char)(0x80 | ((c >> 6) & 0x3f));
            bytes[length++] = (char)(0x80 | (c & 0x3f));
        } else {
            bytes[length++] = (char)(0xf0 | (c >> 18));
            bytes[length++] = (char)(0x80 | ((c >> 12) & 0x3f));
            bytes[length++] = (char)(0x80 | ((c >> 6) & 0x3f));
            bytes[length++] = (char)(0x80 | (c & 0x3f));
        }
        if (shown + length < KB_WORD_SIZE && ascii + 1 < KB_WORD_SIZE) {
            memcpy(word->shown + shown, bytes, length);
            shown += length;
            word->ascii[ascii] = kb_ascii_of((long)c);
            ascii++;
        } else {
            word->too_long = true;
        }
    }
    word->shown[shown] = '\\0';
    word->ascii[ascii] = '\\0';
}`,
);

for (const t of ["int32", "int64", "float64"]) {
  const c = t === "float64" ? "double" : INT_INFO[t as IntType].c;
  define(
    `kb_string_to_${t}`,
    ["kb_word_from_string", `kb_parse_${t}`],
    `static ${c} kb_string_to_${t}(kb_string s, int line, int column)
{
    kb_word word;
    kb_word_from_string(s, &word);
    return kb_parse_${t}(&word, "変換する文字列", line, column);
}`,
  );
}

define(
  "kb_string_from_ascii",
  ["kb_string", "kb_keep"],
  `/* 半角の文字だけの文字列から kb_string を作る。作った文字列はプログラムの終わりまで使える */
static kb_string kb_string_from_ascii(const char *text, int line, int column)
{
    size_t length = strlen(text);
    char32_t *chars = malloc((length == 0 ? 1 : length) * sizeof(char32_t));
    if (chars == NULL) {
        kb_runtime_error(line, column, "文字列を作るためのメモリが足りません");
    }
    for (size_t i = 0; i < length; i++) {
        chars[i] = (unsigned char)text[i];
    }
    kb_keep(chars);
    return (kb_string){ chars, (int32_t)length, NULL };
}`,
);

for (const t of INT_TYPES) {
  const { c, format } = INT_INFO[t];
  define(
    `kb_${t}_to_string`,
    ["kb_string_from_ascii"],
    `/* 表示と同じ形にする */
static kb_string kb_${t}_to_string(${c} x, int line, int column)
{
    char text[32];
    snprintf(text, sizeof text, "%" ${format}, x);
    return kb_string_from_ascii(text, line, column);
}`,
  );
}

define(
  "kb_float64_to_string",
  ["kb_string_from_ascii", "kb_format_float64"],
  `/* 表示と同じ形にする */
static kb_string kb_float64_to_string(double x, int line, int column)
{
    char text[64];
    kb_format_float64(x, text, sizeof text);
    return kb_string_from_ascii(text, line, column);
}`,
);

define(
  "kb_bool_to_string",
  ["kb_string"],
  `static kb_string kb_bool_to_string(bool x, int line, int column)
{
    (void)line;
    (void)column;
    return (kb_string){ x ? U"真" : U"偽", 1, NULL };
}`,
);

// 「「S」に「T」をつなげる」
// 「S」が入れ物の使っているところの最後で終わっていて、後ろに空きがあれば、そこに書き足す（何度もつなげても速い）
// ほかの文字列が同じ入れ物を指していても、その文字列の範囲は書き換えないので、見え方は変わらない
define(
  "kb_concat_string",
  ["kb_string", "kb_keep", "kb_runtime_error"],
  `static kb_string kb_concat_string(kb_string a, kb_string b, int line, int column)
{
    if (b.length > INT32_MAX - a.length) {
        kb_runtime_error(line, column, "つなげた文字列が長すぎます");
    }
    size_t length = (size_t)a.length + (size_t)b.length;
    kb_buffer *buffer = a.buffer;
    bool at_end = buffer != NULL && a.chars + a.length == buffer->chars + buffer->used;
    if (at_end && (size_t)b.length <= buffer->capacity - buffer->used) {
        memcpy(buffer->chars + buffer->used, b.chars, (size_t)b.length * sizeof(char32_t));
        buffer->used += (size_t)b.length;
        return (kb_string){ a.chars, (int32_t)length, buffer };
    }
    /* 新しい入れ物を、長さの倍の大きさで作る */
    size_t capacity = length < 8 ? 16 : length * 2;
    buffer = malloc(sizeof(kb_buffer) + capacity * sizeof(char32_t));
    if (buffer == NULL) {
        kb_runtime_error(line, column, "文字列をつなげるためのメモリが足りません");
    }
    kb_keep(buffer);
    if (a.length > 0) {
        memcpy(buffer->chars, a.chars, (size_t)a.length * sizeof(char32_t));
    }
    if (b.length > 0) {
        memcpy(buffer->chars + a.length, b.chars, (size_t)b.length * sizeof(char32_t));
    }
    buffer->used = length;
    buffer->capacity = capacity;
    return (kb_string){ buffer->chars, (int32_t)length, buffer };
}`,
);

// 「「A」を小さい順に並べる」「「A」を大きい順に並べる」。C の qsort で並べる
for (const [t, c] of [
  ["int32", "int32_t"],
  ["int64", "int64_t"],
  ["float64", "double"],
  ["string", "kb_string"],
]) {
  const compare =
    t === "string"
      ? "return kb_compare_string(*(const kb_string *)a, *(const kb_string *)b);"
      : `${c} x = *(const ${c} *)a;
    ${c} y = *(const ${c} *)b;
    return (x > y) - (x < y);`;
  define(
    `kb_sort_${t}`,
    t === "string" ? [`kb_array_${t}`, "kb_compare_string"] : [`kb_array_${t}`],
    `static int kb_up_${t}(const void *a, const void *b)
{
    ${compare}
}

static int kb_down_${t}(const void *a, const void *b)
{
    return kb_up_${t}(b, a);
}

static void kb_sort_${t}(kb_array_${t} array, bool descending)
{
    if (array.length > 1) {
        qsort(array.items, (size_t)array.length, sizeof(${c}), descending ? kb_down_${t} : kb_up_${t});
    }
}`,
  );
}
