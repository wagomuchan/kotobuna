// 言葉で書く計算（文字列をつなげるのも含む）と、比べる言葉の一覧

import type { BinaryOperator, CompareOperator } from "./ast.ts";

// 言葉で書く計算。left と right は、計算の左と右になる値の助詞（"" は助詞なし）
export interface CalcPattern {
  left: string;
  right: string;
  rewrites: boolean; // 行の終わりで使ったとき、left の変数を書き換えるか
}

export interface CalcVerb {
  op: BinaryOperator;
  name: string; // エラーで見せる形
  example: string;
  patterns: CalcPattern[];
}

export const CALC_VERBS = new Map<string, CalcVerb>([
  [
    "足す",
    {
      op: "+",
      name: "足す",
      example: "「合計」に５を足す",
      patterns: [
        { left: "に", right: "を", rewrites: true },
        { left: "と", right: "を", rewrites: false },
      ],
    },
  ],
  [
    "加える",
    {
      op: "+",
      name: "加える",
      example: "「合計」に５を加える",
      patterns: [{ left: "に", right: "を", rewrites: true }],
    },
  ],
  [
    "引く",
    {
      op: "-",
      name: "引く",
      example: "「合計」から５を引く",
      patterns: [{ left: "から", right: "を", rewrites: true }],
    },
  ],
  [
    "かける",
    {
      op: "×",
      name: "かける",
      example: "「合計」に２をかける",
      patterns: [
        { left: "に", right: "を", rewrites: true },
        { left: "と", right: "を", rewrites: false },
      ],
    },
  ],
  [
    "割る",
    {
      op: "÷",
      name: "割る",
      example: "「合計」を２で割る",
      patterns: [{ left: "を", right: "で", rewrites: true }],
    },
  ],
  [
    "つなげる",
    {
      op: "つなげる",
      name: "つなげる",
      example: "「S」に”!”をつなげる",
      patterns: [
        { left: "に", right: "を", rewrites: true },
        { left: "と", right: "を", rewrites: false },
      ],
    },
  ],
  [
    "増やす",
    {
      op: "+",
      name: "増やす",
      example: "「回数」を１増やす",
      patterns: [{ left: "を", right: "", rewrites: true }],
    },
  ],
  [
    "減らす",
    {
      op: "-",
      name: "減らす",
      example: "「残り」を１減らす",
      patterns: [{ left: "を", right: "", rewrites: true }],
    },
  ],
]);

// 「〜して」の形と、元の形
export const TE_FORMS = new Map([
  ["足して", "足す"],
  ["加えて", "加える"],
  ["引いて", "引く"],
  ["かけて", "かける"],
  ["割って", "割る"],
  ["つなげて", "つなげる"],
]);

// 「割った余り」「和」のような、値になる言葉
export interface CalcNoun {
  op: BinaryOperator;
  name: string;
  example: string;
  left: string;
  right: string;
}

export const REMAINDER: CalcNoun = {
  op: "%",
  name: "割った余り",
  example: "「N」を１０で割った余り",
  left: "を",
  right: "で",
};
export const QUOTIENT: CalcNoun = {
  op: "÷",
  name: "割った商",
  example: "「N」を１０で割った商",
  left: "を",
  right: "で",
};
export const SUM: CalcNoun = { op: "+", name: "和", example: "「a」と「b」の和", left: "と", right: "の" };
export const PRODUCT: CalcNoun = { op: "×", name: "積", example: "「a」と「b」の積", left: "と", right: "の" };

// 比べる言葉。patterns は [左になる値の助詞, 右になる値の助詞]（"" は助詞なし）
export interface CompareWord {
  op: CompareOperator;
  example: string;
  patterns: [string, string][];
}

export const COMPARE_WORDS = new Map<string, CompareWord>([
  [
    "等しい",
    {
      op: "=",
      example: "「a」が「b」と等しい",
      patterns: [
        ["が", "と"],
        ["が", "に"],
      ],
    },
  ],
  [
    "等しくない",
    {
      op: "≠",
      example: "「a」が「b」と等しくない",
      patterns: [
        ["が", "と"],
        ["が", "に"],
      ],
    },
  ],
  ["同じ", { op: "=", example: "「a」が「b」と同じ", patterns: [["が", "と"]] }],
  ["違う", { op: "≠", example: "「a」が「b」と違う", patterns: [["が", "と"]] }],
  ["でない", { op: "≠", example: "「a」が０でない", patterns: [["が", ""]] }],
  ["大きい", { op: ">", example: "「a」が０より大きい", patterns: [["が", "より"]] }],
  ["小さい", { op: "<", example: "「a」が０より小さい", patterns: [["が", "より"]] }],
  ["超える", { op: ">", example: "「a」が０を超える", patterns: [["が", "を"]] }],
  ["以上", { op: "≥", example: "「a」が０以上", patterns: [["が", ""]] }],
  ["以下", { op: "≤", example: "「a」が０以下", patterns: [["が", ""]] }],
  ["未満", { op: "<", example: "「a」が０未満", patterns: [["が", ""]] }],
]);
