# Kotobuna（ことぶな）

**人間と AI の分担を明示し、記録に残せる日本語のプログラミング言語**

> 状態：開発中。おまかせ（AI の部分）なしで、Kotobuna を C に変換する部分を作っています（作る順番の 1.）。おまかせはまだ使えません。2026年11月28日に構想を公開しました。

[English version is below.](#english)

---

## Kotobuna とは

Kotobuna は、難しいところだけを AI に任せられる日本語のプログラミング言語です。プログラムの中で「ここは難しい」と思った関数に AI ボックスを置くと、その中身だけを AI が C 言語で書きます。

人間が書いた部分と AI が書いた部分は、別々のファイルに分けて保存されます。AI が書いた中身とその経緯はコンパイラが記録し、人間が書いた部分は書いた本人の宣言として記録します。そのため、どこまでを人間が書き、どこからを AI に任せたのかを、はっきり示すことができます。

## 目的と強み

### 1. 人間と AI の境界がわかる

ソースファイルは、人間が書くものです。AI が書いた中身は専用のファイルにだけ置かれます。ボックスを数えれば、プログラムのどれだけを AI が書いたのかもコンパイラが示せます。

### 2. 残るのは「AI に頼んだ内容」

普通の AI によるコード補完では、AI が書いたコードがソースに貼り付けられ、何を頼んだかは消えてしまいます。Kotobuna では逆に、ソースに残るのはお願いの文章で、AI が書いた中身はビルド成果物として扱います。C のプログラマーがアセンブリではなく C を直すように、直したいときはお願いの文章を直します。

### 3. 人間と AI の認識のずれを防ぐ

AI に任せる部分ほど、人間が約束を固めておくべきだと考えて設計しています。

- 関数の型は人間が厳密に決め、AI は関数の中身しか書けない
- ボックスに例を添えると、AI が書いた中身でコンパイラが実際に確かめる
- 判断が分かれる点（例：0 を自然数に含めるか）は、コンパイル中に AI が人間に質問する

### 4. 全角モードのまま最後まで書ける

日本語入力の全角モードと半角モードを一度も切り替えずに、プログラムを最初から最後まで書けることを目指しています。

### 5. 日本語の文章に近い書き心地

「漢字・カタカナは名前、ひらがなは文法」というルールで、文章に近い書き方とコンパイラの作りやすさを両立させます。

## 書き心地の例

```
＃ 税込の値段を計算する
小数の「値段」を税込計算して小数を返すとは
　「値段」に１．１をかけて返す

＃ 難しいところは AI におまかせ
整数の「数」を素数判定して真偽を返すとは
　（おまかせ：数が素数なら真を返す）
　例：２なら真、１なら偽、０なら偽

＃ 入力された数が素数かどうかを表示する
整数の「N」は入力
もし「N」を素数判定して真なら
　”素数です”を表示
違えば
　”素数ではありません”を表示
```

## 先行事例との違い

AI が型付きの穴を埋めるという考え方自体は、Kotobuna が最初ではありません。調べた範囲では、次のような先行事例があります。

- [SLOP](https://github.com/rhinoman/slop)：型付きホールを LLM が埋め、型や例で生成を縛る。C に変換する
- [JibL](https://github.com/jib63/JibL)：`@ai "..."` と書くと関数の本体を AI が生成してキャッシュする
- [lengua](https://github.com/laughing-hermit/lengua)：自然言語の仕様と生成コードを、署名付きのロックファイルで同期させる
- [Statically Contextualizing Large Language Models with Typed Holes](https://arxiv.org/abs/2409.00921)：型付きホールの環境 Hazel に LLM のコード生成を組み込んだ研究（OOPSLA 2024）

Kotobuna の独自性は、次の組み合わせにあると考えています。2026年11月28日の時点で、同じ組み合わせの言語は見つかりませんでした。

- 日本語で書け、全角モードだけで完結する
- 人間の書いた部分、AI の書いた部分、AI との相談の経緯を、三つのファイルに分けて残す
- 「人間と AI の分担を明示し、記録に残すこと」を、言語の目的そのものにしている

## 言語の設計

### 文字と入力

- 全角と半角の英数字・記号は同じものとして読む（Unicode の NFKC 正規化）。「」で囲んだ名前の中も同じように読むので、「Ｎ」と「N」は同じ名前になる。大文字と小文字は区別する
- ” で囲んだ文字列の中は変換せず、書いたとおりに残す
- 全角モードで「-」キーを押すと出る長音記号「ー」は、カタカナのすぐあと以外ではマイナス「－」として読む（「５ー３」は 5－3。「コーヒー」の「ー」は長音記号のまま）
- 全角モードのまま打てるように、「＊」は ×、「／」は ÷ として読む（「・」は割り算としては読まない）
- ＋－％＝＜＞ はそのまま使え、× と ÷ も使える。計算は「足す」「引く」「かける」「割る」「割った余り」のように言葉でも書ける
- 字下げは全角スペースで行う。一段につき全角スペース一つ。半角スペースやタブで字下げするとエラーにする（見た目が同じなのに深さが違う、ということが起きないように）
- 「、」と「。」は書いてもよいが、意味は持たない（書いても書かなくても同じ）。「。」は行の終わりにだけ書ける
- 変数の名前は「」で囲む
- 文字列は ” で囲む。IME によって出る「”」「＂」や、エディタが直した「“」「”」は、すべて同じ記号として読む。文字列の中で ” を使うときは「￥”」と書く。￥ は全角の「￥」、半角の「¥」、「\」のどれでもよい。「￥￥」は ￥ 一つになる。ほかの ￥ は、そのまま ￥ として残る

### 単語の切り方

日本語はスペースで単語を区切らないため、次のルールで単語を切ります。

- 「」で囲んだものは変数の名前。中にはひらがなも含めて何でも書ける（「もしもし」「りんごの数」も名前にできる）
- ” で囲んだものは文字列
- それ以外で、漢字・カタカナが続いている塊は、関数の名前・型・予約語として扱う。関数の名前は「」で囲まない
- 数字のすぐ後の「個」「番目」「回」は、数を数える言葉（助数詞）として読む
- ひらがなの部分は、助詞と予約語の一覧から一番長く一致するもので切る（「をかけて」は「を」と「かけて」）
- 漢字のある予約語は、ふつうの日本語でもひらがなで書くことがあるものだけ、ひらがなでも書ける。りんご／林檎はどちらも書くが、時計を「とけい」とはまず書かない、という考え方。今ひらがなでも書けるのは、かける、わる（わって、わった）、あまり、こえる、くり返す・くりかえす、かつ、または
- 塊ごと比べるので、「真」が予約語でも「真理判定」という関数名は使える

### 予約語

予約語はできるだけ少なくします。

| 種類 | 予約語 |
|---|---|
| 制御 | もし、なら、違えば、繰り返す（くり返す、くりかえす）、間、抜ける、飛ばす、次へ、続ける、ずつ、増やしながら、減らしながら、にする |
| 関数 | とは、して、する、した、返す、終わる、答え、結果、値、配列 |
| 計算 | 足す、加える、引く、かける（掛ける）、割る（わる）、増やす、減らす、余り（あまり）、つなげる |
| 比べる | 等しい、同じ、違う、大きい、小さい、超える（こえる）、以上、以下、未満、でない、ではない、かつ（且つ）、または（又は）、もしくは |
| 配列 | 並べる（並べ替える） |
| 文字列 | 何番目か |
| 助数詞 | 個、番目、回 |
| 型 | 整数、６４ビット整数、小数、真偽、文字列 |
| 値 | 真、偽 |
| ボックス | おまかせ、例、時間 |

「返す」のように漢字に送り仮名がつく予約語は、「漢字＋送り仮名」の形で一覧に登録して区別します。「表示」や「入力」のような機能は予約語にせず、最初から用意された関数や値にします。

### コメント

```
＃ 一行のコメント

＃＃＃
まとめて
コメントにする
＃＃＃
```

コメントは人間向けのメモで、AI には渡しません。AI へのお願いはボックスにだけ書きます。

「＃＃＃」で始めたコメントが閉じないままファイルが終わったら、エラーにします。閉じ忘れると、そのあとのプログラムが全部コメントになって、気づかないことがあるためです。

### 型

型は厳密に書きます。C の `int` のように環境で大きさが変わる型は使わず、ビット数の決まった型に対応させます。

| Kotobuna | C |
|---|---|
| 整数 | `int32_t` |
| ６４ビット整数 | `int64_t` |
| 小数 | `double` |
| 真偽 | `bool` |
| 文字列 | `kb_string`（`char32_t` の並びと長さ。1 文字ずつ持つので、長さは文字数になる） |

符号なし整数は第一版には入れません。符号ありとの比較や引き算で間違えやすく、認識のずれを防ぐという方針と合わないためです。

- 整数と６４ビット整数を混ぜて計算したり、整数を６４ビット整数の変数に入れたりすると、整数は自動で６４ビット整数にそろえる。値が変わることがないため。逆向き（６４ビット整数を整数に）は自動ではしない
- `１００` のような数そのものは、どちらの型にもなれる（`６４ビット整数の「x」は３００００００００００` のように、整数に入らない数も書ける）
- 整数（６４ビット整数も）と小数を混ぜて計算したり比べたりすると、整数は自動で小数にそろえる（「「a」÷２．０」は小数の計算）
- ただし、整数だけで計算した答えを小数の変数に入れるとエラーにする（「小数の「x」は「a」÷２」）。「a」÷２ は整数どうしの割り算で、3.5 ではなく 3 になるので、思った答えとずれないように。小数で計算したいときは「「a」÷２．０」のように小数を混ぜる。数そのもの（「小数の「x」は３」）はそのまま入れられる
- 小数は、ソースには「１．５」のように「数字．数字」の形で書く。入力からは「1e-5」のような指数の形も読む
- 小数は、元の値に戻せるいちばん短い形で表示する（3.5 は「3.5」、1÷3 は「0.3333333333333333」）。整数と見分けがつくように、3.0 は「3.0」と表示する
- 小数を 0 で割ったときと、計算の答えが大きくなりすぎたとき（C では inf や nan になるとき）は、日本語のエラーで止める
- 小数でも余り（％）を使える。答えの符号は、整数と同じく割られる数に合わせる（C の fmod と同じ）
- 小数を ＝ や ≠ で比べると警告を出す。0.1＋0.2 が 0.3 と等しくならないような、わずかなずれがあるため
- 小数を整数に変換するときは、0 に近いほうへ切り捨てる（3.7 は 3、−3.7 は −3）
- 真偽は「真」「偽」と書き、表示も「真」「偽」と出す。比べた答えを入れられる（「真偽の「合格」は「点数」≧６０」）
- 型を変えるときは「「合計」を整数に変換して表示」「整数の「x」は「合計」を整数に変換した答え」のように書く。変換先の型に入りきらない値なら、実行中に日本語のエラーで止める。「変換」は最初から用意された言葉なので、自分で作る関数の名前には使えない
- 数や真偽は文字列に、文字列は数に変換できる。数を文字列にするときは「表示」と同じ形にする（12 は「12」、3.5 は「3.5」、真は「真」）。文字列を数にするときは、入力から数を読むときと同じ決まりで読み（全角の数字も読む）、読めない・入りきらないときは実行中に日本語のエラーで止める

### 文字列

- 文字だけの型（C の `char` のようなもの）は作らない。1 文字も「長さ 1 の文字列」として扱う。C の中では文字の並びにするが、Kotobuna の側では全部「文字列」として書ける
- 文字列の型は第一版から使える。変数に入れる・入力から読む・表示する・比べる・長さを数える・「〇番目」の 1 文字を取り出す、から作る
- 長さは必ず文字数で数える。Unicode の文字の番号（コードポイント）一つを 1 文字として数える
- 入力から読むときは、数と同じく空白か改行までを一つとして読む。全角・半角は変換せず、書いてあったとおりに読む
- ＝ ≠ に加えて、＜ ＞ ≦ ≧ でも比べられる。1 文字目から順に、文字の番号（Unicode の番号）で比べる。英字は辞書の順、ひらがな・カタカナはほぼ五十音順になるが、漢字は読みの順にはならない
- 「〇番目」の 1 文字だけを書き換えることはできない。まるごと別の文字列に入れ替えること（「「S」を”banana”にする」）はできる。書き換えられないので、「文字列の「T」は「S」」のあとで「S」が変わっても「T」は変わらない
- 文字列は「つなげる」でつなげる。書き換えるのか、答えを渡すだけなのかは、計算の「足す」と同じ決まりにする
- 「繋げる」と漢字で書くことはあまりないので、ひらがなの「つなげる」で書く

```
文字列の「S」は”ABC”
「S」に”DEF”をつなげる                       ＃ 行が「つなげる」で終わる → 「S」が「ABCDEF」に書き換わる
「S」と”!”をつなげて表示                     ＃ 「つなげて」→ 答えを渡すだけ。「S」は書き換わらない
文字列の「T」は「S」と「S」をつなげた答え     ＃ 値として使う
```

- 「A と B をつなげる」で行を終えると、A と B のどちらを書き換えるか二通りに取れるので、エラーにする（「足す」と同じ）
- 「「時」と”:”と「分」をつなげて表示」のように、「と」で三つ以上並べてもつなげられる。書いた順につなげる
- 数や真偽をつなげるときは、「表示」と同じ形の文字列にしてからつなげる（「”ABC”と１２３をつなげて表示」は「ABC123」）。「つなげる」は文字列をつなげる意味しかないので、数として計算したいのかと迷うことがないため。変数の型は変わらないので、整数の変数に文字列をつなげて書き換えようとするとエラーにする
- 文字列の ＋ は使えない。「”1”＋”2”」が「3」ではなく「12」になるのは、算数の感覚とずれるため

```
文字列の「S」は”ABCDEF”
「S」の２番目から４番目までを表示                     ＃ BCD
文字列の「T」は「S」の「i」番目から「S」の長さ番目まで  ＃ i 文字目から最後まで
```

- 「「S」の２番目から４番目まで」で、文字列の一部を取り出す。両はしを含む（2・3・4 番目の 3 文字）。「１から５まで繰り返す」で 5 も含むのと同じ
- 数え方は「〇番目」と同じで 1 から数え、文字列の外を指したら実行中に日本語のエラーで止める。始めが終わりより後ろ（「４番目から３番目まで」）なら空の文字列にする。「４から３まで繰り返す」が一回も回らないのと同じ
- 取り出せるのは文字列の一部だけ。配列の一部を取り出すことは、まだできない

```
文字列の「英字」は”ABCDEFGHIJKLMNOPQRSTUVWXYZ”
整数の「番号」は”C”が「英字」の何番目か        ＃ 3
”C”が”ABCABC”の何番目かを表示                ＃ 3（いちばん前の場所）
```

- 「「文字」が「英字」の何番目か」で、文字が文字列の中の前から何番目にあるかがわかる。「C はアルファベットの何番目？」と人に聞くときと同じ言い方にした
- 番号は「〇番目」と同じく 1 から数えるので、そのまま「「英字」の「番号」番目」に使える
- 何回も出てくるときは、いちばん前の番号。見つからないときは 0（「もし「文字」が「英字」の何番目かが０なら」で、入っていないかを調べられる）
- 1 文字だけでなく、”ABC” のような文字列も探せる（始まりの番号を答える）。空の文字列を探すと 1
- 探せるのは文字列の中だけ。探すものも文字列で書く。配列の中を探すことは、まだできない

### 変数

```
整数の「個数」は３
「個数」を５にする
```

- 最初に値を入れるときは「型の「名前」は値」と書く
- 書き換えるときは「「名前」を値にする」と書く
- 値を入れずに変数を作ることはできない。最初の値を必ず書く（配列は別。「入力と配列」を参照）
- 「もし」などの字下げした中で作った変数は、その中だけで使える（C と同じ）。中に入らなかったときに、値のない変数ができないようにするため
- 作ったのに一度も値を読まない変数があると、警告を出す（書き忘れや消し忘れに気づけるように）。引数と、繰り返しで数えるための変数は知らせない
- 外にある変数と同じ名前の変数は作れない。どちらの変数のことか取り違えないようにするため。別々の字下げの中で同じ名前を作るのはかまわない

### 表示

```
”こんにちは”を表示
”さようなら”を表示
```

- 「表示」は、値を表示したあとに改行する
- 「と」でつなげると、空白で区切って 1 行に表示する（「「a」と「b」と「c」を表示」は「1 2 3」）
- 配列をまるごと表示すると、要素を空白で区切って 1 行に表示する

### 計算と書き換え

行の終わりの活用の形で、変数を書き換えるのか、計算した結果を次に渡すのかを区別します。

```
「合計」に２をかける          ＃ 行が「かける」で終わる → 「合計」を２倍に書き換える
「値段」に１．１をかけて返す  ＃ 「かけて」と続く → 計算した結果を次に渡す
```

- 記号の計算は、算数と同じ順番で行う。× ÷ ％ は ＋ － より先に計算し、かっこ（）の中をいちばん先に計算する
- 整数どうしの計算の答えは整数になる。型は型の中で閉じている
- 整数の割り算は、小数点以下を切り捨てる。マイナスの数は 0 に近いほうへ切り捨てる（C と同じ。－７÷２ は -3）
- 余りは ％ で書く。マイナスの数の余りも C と同じ（－７％２ は -1）。「割った答え × 割る数 ＋ 余り ＝ 元の数」がいつも成り立つ
- 0 で割ったときと、計算の答えが型に入らないとき（あふれ）は、日本語のエラーで止める
- 記号の計算だけを書いた行（「「a」＋「b」」）はエラーにする。記号の計算では変数は書き換わらない

計算は言葉でも書けます。書く人によって言い方が違うので、できるだけ多くの言い方を受け付けます。ただし、二通りに取れる書き方はエラーにして、はっきりした書き方を案内します。

| 書き方 | 意味 | 行の終わりで使ったとき書き換わるもの |
|---|---|---|
| A に B を足す、A に B を加える | A ＋ B | A |
| A と B を足す | A ＋ B | 書き換えには使えない（A と B のどちらを書き換えるか、二通りに取れる） |
| A から B を引く | A － B | A |
| A に B をかける | A × B | A |
| A と B をかける | A × B | 書き換えには使えない |
| A を B で割る | A ÷ B | A |
| A を B 増やす | A ＋ B | A（書き換えだけに使う） |
| A を B 減らす | A － B | A（書き換えだけに使う） |
| A を B で割った余り、A を B で割ったときの余り | A ％ B | 値になるだけ |
| A と B の和 | A ＋ B | 値になるだけ |
| A と B の積 | A × B | 値になるだけ |
| A を B で割った商 | A ÷ B | 値になるだけ |
| A に B を足した答え、A から B を引いた答え、A を B で割った答え など | その計算 | 値になるだけ |

- 順番を入れ替えても同じ意味になる（「B を A に足す」は「A に B を足す」と同じ）
- 「かける」「割る」「余り」は、ひらがなでも漢字でも書ける（かける／掛ける、割る／わる、余り／あまり）。ほかは漢字で書く
- 和・積・商は最初から用意された言葉なので、自分で作る関数の名前には使えない
- 「足す」「加える」「引く」「かける」「割る」は、「足した答え」「加えた答え」「引いた答え」「かけた答え」「割った答え」の形にすると値になる。助詞の組み合わせは、上の表のそれぞれの言葉と同じ（「A と B を足した答え」も書ける）。「答え」のかわりに「結果」「値」と書いてもよい。関数の「〜した答え」と同じ形なので、覚える決まりが増えない
- 「〜した答え」は値になるだけで、変数は書き換えない。「増やす」「減らす」は書き換えるためだけの言葉なので、「増やした答え」は作らない

```
「a」に「b」を足す              ＃ 「a」が書き換わる
「a」に「b」を足して２をかけて表示  ＃ （a＋b）×２ を表示する。「a」も「b」も書き換わらない
```

- 「足して」「かけて」のような「〜して」の形は、計算した答えを次の言葉に渡すだけで、変数は書き換えない。変数が書き換わるのは、行が「足す」「かける」などの形で終わったときだけ
- 「足して」「かけて」「つなげて」には、「と」で三つ以上並べて渡せる。書いた順に全部計算する（「「a」と「b」と「c」を足して表示」は a＋b＋c を表示する）。行の終わりで「「a」と「b」と「c」を足す」と書くと、どれを書き換えるか決まらないのでエラーにする
- 「和」「積」「〜した答え」も、前に「と」で並んだ値を全部使う（「１と２と３の和」は 6）。ただし、「〜の和」「〜した答え」のようにまとまった値のあとの「と」で区切る（「１と２の和と３と４の積を表示」は「3」と「12」を表示する）。値が二つそろわないときは、まとまった値も使う（「１と２の和と３の積」は (1＋2)×3 で 9）
- かっこで囲んだ値は、まとまった値ではなく、ふつうの値として扱う。まとまった値もいっしょに計算したいときや、見出しの文字列をつけて表示したいときは、かっこを使う（「（１と２の和）と３と４の積」は 36。「”合計：”と（「a」と「b」の和）を表示」は「合計： 3」）。「”合計：”と「a」と「b」の和を表示」は、”合計：”まで足そうとするので、エラーにしてかっこを案内する
- 渡した答えは、次の言葉でまだ書かれていない場所（空いている場所）に入る。空いている場所が二つ以上あるときは、どこに入るか二通りに取れるのでエラーにする
- 言葉の計算の最初の値に、かっこで囲んでいない記号の計算を書くとエラーにする。「１＋「N」を１０で割った余り」は、先に足すのか先に余りを出すのか二通りに取れるため。「（１＋「N」）を１０で割った余り」のように、先に計算したいほうをかっこで囲む

### 条件で分ける

```
もし「点数」≧８０なら
　”A”を表示
違えばもし「点数」≧６０なら
　”B”を表示
違えば
　”C”を表示
```

- 「もし 条件 なら」のあとに、字下げして中身を書く。上から順に調べて、最初に当てはまったところだけを実行する
- 「違えばもし」で条件を続けられる。「違えば」には、どれにも当てはまらなかったときの中身を書く
- 「もし」の代わりに「もしも」とも書ける。「より」の代わりに「よりも」とも書ける（「「a」が「b」よりも大きい」）

比べるときは、記号でも言葉でも書けます。

| 記号 | 意味 |
|---|---|
| ＝（＝＝） | 等しい |
| ≠（！＝） | 等しくない |
| ＜ | より小さい |
| ＞ | より大きい |
| ≦（＜＝） | 以下 |
| ≧（＞＝） | 以上 |

- 値を入れるときは「は」と「にする」を使うので、＝ は「等しい」の意味だけに使う
- かっこの中の二文字の書き方は、全角モードのまま打てるように受け付ける

| 言葉 | 意味 |
|---|---|
| A が B と等しい、A が B に等しい、A と B が等しい、A が B と同じ、A と B が同じ、A が B | A ＝ B |
| A が B と違う、A と B が違う、A が B と等しくない、A と B が等しくない、A が B でない、A が B ではない | A ≠ B |
| A が B より大きい、A が B を超える | A ＞ B |
| A が B より小さい、A が B 未満 | A ＜ B |
| A が B 以上 | A ≧ B |
| A が B 以下 | A ≦ B |

- 順番を入れ替えても同じ意味になる（「０より「N」が大きい」は「「N」が０より大きい」と同じ）
- 「超える」は「こえる」とも書ける。ほかは漢字で書く
- 条件は「かつ（且つ）」「または（又は、もしくは）」でつなげられる
- 真偽や条件に「でない」「ではない」をつけると、打ち消しになる（「もし「合格」でないなら」「もし（「a」＞０かつ「b」＞０）ではないなら」）
- 「かつ」と「または」をかっこなしで混ぜるとエラーにする。どちらを先にまとめるか二通りに取れるため。先にまとめたいほうをかっこで囲む
- 「かつ」「または」は左から順に調べ、答えが決まったらその先は調べない（C の `&&` `||` と同じ）。「「b」≠０かつ「a」÷「b」＞２」は、「b」が 0 なら割り算をしない

### 入力と配列

```
整数の「N」は入力
２０００００個の整数の「A」
「A」の１番目を入力にする
```

- 「入力」を値として使うと、標準入力から一つ読む。何として読むかは変数の型で決まる
- 入力は、空白と改行のどちらでも区切って一つずつ読む（C の scanf と同じ読み方）。「3 5」のように 1 行に並んでいても、行が分かれていても同じように読める
- 実行中に入力がうまく読めなかったとき（入力がもうない、数として読めない、型に入らない）は、日本語のエラーで止める。場所は、ソースの「入力」と書いたところを指す
- 入力でも、全角の数字・符号・スペースは半角と同じものとして読む
- 「入力」は、変数に入れるとき（「整数の「N」は入力」「「N」を入力にする」）だけ書ける。何として読むか、どの順番で読むかで迷わないようにするため
- 「〇個の型の「名前」」で、長さの決まった配列を作る
- 配列は、値を書かなければ全部 0 で始まる。「５個の整数の「A」は３」のように値を書けば、全部その値で始まる
- 個数は変数でも書ける（「「N」個の整数の「A」」）。実行したときに個数が決まり、そのあとは変わらない。個数が 0 なら空の配列になり、マイナスなら実行中に日本語のエラーで止める
- 「「N」個の整数の「A」は入力」と書くと、入力から一つずつ、個数分読んで入れる（一つだけ読んで全部をその値にするのではない）
- 「「A」の個数」「「A」の長さ」「「A」のサイズ」で、配列の個数を取り出せる。個数・長さ・サイズは最初から用意された言葉なので、自分で作る関数の名前には使えない
- 「「A」の１番目」で要素を取り出す。番号は日本語の「１番目」に合わせて **1 から数える**
- 範囲の外を読み書きしたら、日本語のエラーで止める
- 「「A」を小さい順に並べる」「「A」を大きい順に並べる」で、配列を並べ替える。「並べ替える」と書いてもよい。行の終わりで使い、配列「A」そのものを書き換える
- 並べられるのは、整数・64ビット整数・小数・文字列の配列。文字列は、比べるときと同じく文字の番号の順に並べる（英字なら辞書の順）。速い方法で並べるので、20 万個でもすぐに終わる
- 並べた答えを次に渡す「並べて」の形はない。先に「並べる」で並べてから使う。引数の配列は書き換えられないので、関数の中では並べられない
- おまかせに配列を渡すときは、「Kotobuna の n 番目は C の [n-1]」とコンパイラが必ず AI に伝える

### 繰り返し

```
＃ 決まった回数
５回繰り返す
　”こんにちは”を表示

＃ 数えながら（C の for）
整数の「i」を１から「N」まで繰り返す
　「A」の「i」番目を入力にする

＃ 条件が続く間（C の while）
「合計」が１００より小さい間
　「合計」に２をかける
```

- 数えながらの形では、宣言と同じく「整数の「i」」と型を書く
- 「〇回繰り返す」の回数が 0 なら、一度も実行しない。マイナスなら、意味をなさないので実行中に日本語のエラーで止める
- 「整数の「i」を A から B まで繰り返す」は、「i」を A から 1 ずつ増やしながら、B まで（B も含めて）繰り返す。A が B より大きければ一度も実行しない（「２から「N」まで」が、N が 1 のとき一度も実行されないように）
- 「〇ずつ増やしながら」「〇ずつ減らしながら」を「繰り返す」の前に書くと、進み方を変えられる。「〇ずつ」だけなら増やしながら。「減らしながら」のときは、A が B より小さければ一度も実行しない。終わりの数をちょうど踏まなくても、超えたところで止まる（「１から９まで３ずつ」は 1、4、7）。「〇ずつ」の数が 0 以下なら、実行中に日本語のエラーで止める
- 数えるための変数（「i」）は、繰り返しの中では書き換えられない。言語によって書き換えたときの動きが違い、受け取り方がずれやすいため。ほかの変数は書き換えられる
- 回数・始め・終わり・「〇ずつ」の数は、繰り返しを始めるときに一度だけ見る。中で書き換えても、回る回数は変わらない（行を見ただけで回る回数がわかるように）。途中で終わり方を変えたいときは、条件が続く間の形を使う
- 条件が続く間の形は、「〜間」でも「〜の間」でも書ける（「小さいの間」のような書き方も許す）
- 繰り返しを途中でやめるときは「抜ける」と書く。入れ子のときは、いちばん内側の繰り返しをやめる
- 今の回の残りを飛ばして次の回へ進むときは、「飛ばす」「次へ」「続ける」のどれかを書く

### 関数

関数は「〜とは」で定義します。辞書で言葉を説明するときの形です。

```
小数の「値段」を税込計算して小数を返すとは
　「値段」に１．１をかけて返す

５００を税込計算して表示
```

- 引数と戻り値の型は定義の文の中に書く
- 関数の名前は、漢字かカタカナだけでつける（「税込計算」「素数判定」）。送り仮名のある言葉（求める、探す、選ぶ）は使う場所によって形が変わり（求めて、探した、選んで）、決まりが複雑になるので使わない。「最大値計算」「整列」のような「〇〇する」の形の言葉で名前をつける
- 助詞が引数の名前になる。「「値段」に「税率」をかける」と「「税率」を「値段」にかける」は同じ意味になる
- 「〜して」で、結果を次の処理に渡せる
- 関数が返した値は、「〜した答え」「〜した結果」「〜した値」で値として使える（「小数の「税込」は５００を税込計算した答え」）
- 値を返さない関数は「〜するとは」で作る（「整数の「N」を順番表示するとは」）。呼ぶときは「５を順番表示」と書く
- 関数を呼ぶとき、最後に「する」をつけてもつけなくてもよい（「５を順番表示する」「”a”を表示する」）
- 引数に使える助詞は、を、に、と、から、で、まで、より。一つの関数の中で、同じ助詞は一度しか使えない。が・の・は は、ほかの決まりで使っているので使えない
- 関数の中からは、関数の外で作った変数を使えない。使えるのは引数と、関数の中で作った変数だけ。定義の行を見れば、何を受け取って何を返すかが全部わかるようにするため
- 引数は、関数の中では書き換えられない。配列も渡せる（「整数の配列の「A」」）が、中身も書き換えられない
- 関数は、いちばん外（字下げしていないところ）でだけ作れる。定義の前でもあとでも呼べ、自分自身を呼ぶこと（再帰）もできる
- 値を返す関数に、「返す」を通らずに終わる道があると、コンパイルのときに警告を出す（変換は続ける）。実際に「返す」を通らずに終わったら、実行中に日本語のエラーで止める
- 値を返す関数を、答えを使わずに呼ぶと警告を出す。関数の中で表示しているかもしれないので、エラーにはしない
- 値を返さない関数は、「終わる」で途中で終われる
- 式の中で関数を二つ以上呼ぶときは、ソースに書いた順（左から）に呼ぶ。C はどちらを先に計算するか決めていないので、コンパイラが順番を守るようにする

## AI ボックス

### 書き方

関数の本体を（おまかせ：…）にすると、その中身を AI が書きます。「おまかせ」はひらがなだけなので、全角モードのまま変換せずに打てます。

```
整数の「数」を素数判定して真偽を返すとは
　（おまかせ：数が素数なら真を返す）
　例：２なら真、１なら偽、０なら偽
　時間：１０秒
```

### AI が書けるもの・書けないもの

- AI はボックスの関数の中身だけを C で書く。関数の名前・引数・戻り値の型は人間の書いた定義から変換され、AI は変えられない
- ボックスの中では計算だけができる。`#include` と外部の関数の呼び出しはコンパイラが弾く

### 例による確認

- 「例：」に書いた入力で、AI が書いた中身をコンパイラが実際に動かし、答えが合うかを確かめる
- 動かす時間は基本 2 秒で打ち切る。重い計算をするボックスだけ、「時間：」で人間が明示的に延ばす
- 打ち切ったときは、「例と答えが違う」のか「時間切れ」なのかを区別して伝え、記録にも残す

### 中身ができるまで

1. AI が中身を書く
2. gcc に通し、エラーが出たら AI が書き直す
3. 例を動かして確かめる
4. 人間に中身を見せ、OK をもらってから固定する（書き直しのときは、前の中身との違いを見せる）

## 三つのファイル

| ファイル | 中身 | 書く人 |
|---|---|---|
| ソース | Kotobuna のプログラム | 人間だけ |
| 固定ファイル | 関数名、お願いの文章、AI が書いた中身 | AI |
| 記録 | いつ、どのモデルで、どのボックスを作り直したか。AI に何を聞かれて何と答えたか。どの中身に OK を出したか。ソースを自分で書いたという宣言 | コンパイラ |

- お願いの文章が保存済みのものと同じなら、固定された中身をそのまま使う。少しでも変わったら、そのボックスだけ作り直す
- 相談で人間が答えた内容はソースに書き足さず、記録に残す。次のコンパイルでは記録の答えを AI に渡すので、同じことを二度聞かれない
- 使ったモデルの名前も残すので、中身が変わったときに理由がわかる
- ソースと固定ファイルを Git で共有すれば、他の人は AI を呼ばずに同じプログラムを動かせる

## 使うときのお約束

Kotobuna では、次のお約束を守って使ってもらいます。

- **ソースは人間が書く**：AI に書いてもらうのは、おまかせの中だけにする
- **AI が Kotobuna を手伝うときは、ソースを代わりに書かず、おまかせを使うよう案内する**

テキストファイルは、人間が打ったのか AI が書いたのかを後から見分けられません。そこで Kotobuna は、技術で証明できないところを宣言で補います。初めてコンパイルするときに「このソースは自分で書きましたか？」と一度だけ聞き、その答えを記録に残します。お約束に反して AI にソースを書かせ、自分で書いたと宣言した場合、その責任は宣言した本人にあります。

これは、Linux などの開発で使われている DCO（Developer Certificate of Origin）と同じ考え方です。DCO では、コードを送る人が「これは自分が書いた、または出す権利がある」と署名し、その内容に責任を持ちます。

## コンパイルの二つのモード

- **相談モード**：AI が迷った点を人間に質問しながらコンパイルする
- **黙ってコンパイルするモード**：自動ビルドのように人がいない場面のために、固定ファイルと記録だけを使って質問せずにコンパイルする

## エラー

- Kotobuna のエラーは日本語で出す。場所も「hello.kb の 3 行目 5 文字目：〜」のように日本語で示す。全角も半角も 1 文字と数える
- 実行中のエラー（0 で割る、あふれ、範囲の外の読み書き）も、同じ形の日本語で出して止める
- 警告は「hello.kb の 3 行目 5 文字目：警告：〜」の形で出す。警告のときは、変換はそのまま続ける
- gcc のエラーは英語のまま出す。ただし変換した C に `#line` を入れ、行番号が Kotobuna のソースか固定ファイルを指すようにする。どちらを指すかで、人間の書いた部分と AI の書いた部分のどちらで起きたかがわかる
- 型のチェックを Kotobuna 側で済ませ、AI が中身を書いた時点で gcc に通すことで、gcc のエラーが出る場面をできるだけ減らす

## 仕組み

```
ソース → kotobuna コマンド → サーバー（日本語から C への変換、AI の呼び出し）
                                          ↓
         手元の gcc / clang ←―――――― C のコード
```

- **ソースファイル**：拡張子は `.kb`
- **使う人**：C 言語を使える人。gcc か clang が入っている前提
- **コマンド**：npm で配布する小さなコマンド。ソースをサーバーに送り、C のコードを受け取って手元でビルドする
- **サーバー**：Cloudflare Workers。AI の API キーはサーバーだけが持ち、回数制限をかける
- **コンパイラ**：TypeScript で書く
- **AI**：Claude API
- **将来**：ブラウザで試せるプレイグラウンド（C を WebAssembly に変換）

## 第一版のゴール

標準入出力だけを使う、競技プログラミングのような問題が解けること。目安として、AtCoder の過去問（ABC の A・B 問題）を練習として解いてみます。コンテスト本番では生成 AI の利用規定に反するため、Kotobuna は使いません。

そのために、第一版には標準入力を読む機能と、長さの決まった配列が必要です。

## 作る順番

1. おまかせなしで、Kotobuna から C への変換を完成させる（字句解析、構文解析、型チェック、C の出力）
2. 標準入出力の問題が解けることを確かめる
3. おまかせと AI の部分（固定ファイル、記録、相談モード）を足す
4. サーバーと npm のコマンドで、誰でも使える形にする

## まだ決まっていないこと

- 固定ファイルと記録の形式
- 空白も含めて一行まるごと読む入力。第一版では作らず、問題を解いていて必要になったら決める
- 表のような二次元の配列（「３行３列の整数の「マス」」「「マス」の「i」行「j」列目」のような書き方が候補）。いまは一列の配列で「（行－１）×列の数＋列 番目」と計算して書く。何度も必要になったら決める

## 開発体制

Kotobuna は人間と AI の分担を明示する言語なので、Kotobuna 自身の作り方も明記しておきます。

- **設計**：作者（wagomuchan）が Claude と話し合い、作者が決めています
- **この README**：話し合って決めた内容を、Claude がまとめています
- **コンパイラ本体**：作者と Claude Code で一緒に作ります。Claude が関わったコミットには `Co-Authored-By` を残します

## 名前の由来

こと（ことば）と Buna（エチオピアの言葉でコーヒー）を合わせた名前です。作者の数式処理ライブラリ [SymBuna](https://github.com/wagomuchan/symbuna) の兄弟にあたります。

## ライセンス

[MIT License](LICENSE)

---

<a id="english"></a>

# Kotobuna (English)

**A Japanese programming language that makes the division of work between human and AI explicit and keeps a record of it**

> Status: in development. The compiler from Kotobuna to C, without AI boxes, is being built (step 1 of the development order). AI boxes are not available yet. The concept was published on November 28, 2026.

## What is Kotobuna?

Kotobuna is a programming language written in Japanese that lets you hand only the hard parts to AI. When you place an AI box in a function you find difficult, AI writes only the body of that function, in C.

The parts written by humans and the parts written by AI are stored in separate files. The compiler records what AI wrote and how it came about, and the human-written part is recorded as its author's own declaration. This makes it clear where the human's work ends and the AI's work begins.

## Goals and strengths

1. **The boundary between human and AI is visible.** The source file is written by humans. Everything AI wrote lives in a separate file, and the compiler can report how much of a program was written by AI.
2. **What remains is the request, not the generated code.** With ordinary AI code completion, generated code is pasted into the source and the request is lost. In Kotobuna, the source keeps the request, and the AI-written body is treated as a build artifact. Just as a C programmer edits C rather than the generated assembly, you edit the request rather than the generated code.
3. **Preventing mismatches between human and AI.** The more you leave to AI, the more firmly the human should fix the contract. Function types are defined strictly by the human, and AI can only write the body. Examples attached to a box are actually run against the AI-written body. When a decision could go either way (for example, whether 0 is a natural number), AI asks the human during compilation.
4. **Written entirely in full-width (Japanese IME) mode.** The goal is to write a whole program without ever switching between full-width and half-width input modes.
5. **Reads like Japanese prose.** Kanji and katakana are names; hiragana is grammar. This keeps the language close to natural Japanese while keeping the compiler simple.

## Example

```
＃ Calculate a price including tax
小数の「値段」を税込計算して小数を返すとは
　「値段」に１．１をかけて返す

＃ Leave the hard part to AI
整数の「数」を素数判定して真偽を返すとは
　（おまかせ：数が素数なら真を返す）
　例：２なら真、１なら偽、０なら偽

＃ Read a number and print whether it is prime
整数の「N」は入力
もし「N」を素数判定して真なら
　”素数です”を表示
違えば
　”素数ではありません”を表示
```

## Prior work and what is different

The idea of AI filling typed holes is not new. Related work includes [SLOP](https://github.com/rhinoman/slop) (LLM-filled typed holes, transpiles to C), [JibL](https://github.com/jib63/JibL) (`@ai` generates and caches function bodies), [lengua](https://github.com/laughing-hermit/lengua) (natural-language specs kept in sync with generated code via a signed lock file), and [research integrating LLMs with typed holes in Hazel](https://arxiv.org/abs/2409.00921) (OOPSLA 2024).

Kotobuna's originality lies in this combination, which we could not find elsewhere as of November 28, 2026:

- It is written in Japanese and can be typed entirely in full-width mode.
- It keeps three separate files: what the human wrote, what AI wrote, and the record of the human–AI consultation.
- Making the division of work between human and AI explicit, and recording it, is the purpose of the language itself.

## Language design

- **Input**: Full-width and half-width letters, digits and symbols are treated as the same (Unicode NFKC normalization). This also applies inside variable names, so 「Ｎ」 and 「N」 are the same name (upper and lower case are still distinct). The contents of strings are kept exactly as written. 「＊」 and 「／」 are read as × and ÷. The long-vowel mark 「ー」, which the minus key types in full-width mode, is read as minus except right after katakana (「５ー３」 is 5 − 3, while 「コーヒー」 keeps its 「ー」). Indentation uses one full-width space per level; indenting with half-width spaces or tabs is an error. 「、」 and 「。」 may be written but carry no meaning; 「。」 may appear only at the end of a line. Variable names are enclosed in 「」. Strings are enclosed in ” (all variants such as ＂, “ and ” are treated as the same; write ￥” for a quote inside a string and ￥￥ for ￥ itself; ￥, ¥ and \ all work, and any other ￥ is kept as it is).
- **Tokenizing**: Anything in 「」 is a variable name and may contain any characters, including hiragana. A bare run of kanji and katakana is a function name, a type or a reserved word; function names are not enclosed. 個, 番目 and 回 right after a number are counters. Hiragana is split by longest match against particles and reserved words. A reserved word with kanji may also be written in hiragana only when ordinary Japanese also writes it that way (currently かける, わる, あまり, こえる, くり返す／くりかえす, かつ and または).
- **Reserved words**: kept to a minimum — control (もし, なら, 違えば, 繰り返す, 間, 抜ける, 飛ばす, 次へ, 続ける, ずつ, 増やしながら, 減らしながら, にする), functions (とは, して, する, した, 返す, 終わる, 答え, 結果, 値, 配列), arithmetic (足す, 加える, 引く, かける, 割る, 増やす, 減らす, 余り, つなげる), comparison (等しい, 同じ, 違う, 大きい, 小さい, 超える, 以上, 以下, 未満, でない, ではない, かつ, または, もしくは), arrays (並べる, 並べ替える), counters (個, 番目, 回), types (整数, ６４ビット整数, 小数, 真偽, 文字列), values (真, 偽), and AI box words (おまかせ, 例, 時間). Features like 表示 (print), 入力 (input), 和・積・商 (sum, product, quotient) and 個数・長さ・サイズ (length of an array) are built-in, not reserved words.
- **Comments**: `＃` for a line, and lines of `＃＃＃` to enclose a block. Comments are for humans and are never sent to AI. A 「＃＃＃」 block left open at the end of the file is an error.
- **Types**: strict and fixed-width — 整数 = `int32_t`, ６４ビット整数 = `int64_t`, 小数 = `double`, 真偽 = `bool`, 文字列 = `kb_string` (a sequence of `char32_t` with its length). There is no separate character type; one character is a string of length 1. Unsigned integers are left out of the first version because they invite mistakes. 整数 is widened to ６４ビット整数 automatically when they are mixed (never the other way); number literals fit either type. Mixing an integer with 小数 in a calculation or comparison makes it 小数, but an integer-only result cannot be stored in a 小数 variable (「小数の「x」は「a」÷２」 is an error, because 7÷2 would silently be 3); write 「「a」÷２．０」 instead. 小数 literals are written as 「１．５」 (input may also use exponents such as 1e-5); 小数 is printed in the shortest form that reads back as the same value, with 3.0 shown as 「3.0」; division by zero and results too large for 小数 stop with a Japanese error; ％ works on 小数 like C's fmod; comparing 小数 with ＝ or ≠ gives a warning; converting 小数 to an integer truncates toward zero. 真偽 values are written and printed as 真 and 偽; 「でない」 or 「ではない」 after a 真偽 value or a condition negates it. Conversions are written 「「合計」を整数に変換して表示」 or 「〜を整数に変換した答え」, and a value that does not fit stops the program with a Japanese error. Numbers and 真偽 convert to 文字列 in the same form as 表示 prints them, and 文字列 converts to numbers by the same rules as reading input.
- **Strings**: the 文字列 type is available from the first version: variables, input, printing, comparison, length and taking the n-th character (as a string of length 1). Length is always counted in characters (Unicode code points). Input strings are read up to a space or newline, as written (no normalization). Strings compare with ＝ ≠ and, by code point order, ＜ ＞ ≦ ≧. A single character of a string cannot be changed; a variable can only be given a whole new string. Strings are joined with the word つなげる (written in hiragana), following the same rules as 足す: 「「S」に”!”をつなげる」 updates 「S」, 「「S」と”!”をつなげて表示」 only passes the result on, and 「「S」と「T」をつなげた答え」 is a value. Three or more strings can be joined in the order written (「「時」と”:”と「分」をつなげて表示」). Numbers and 真偽 values are turned into the same text 表示 prints before joining (「”ABC”と１２３をつなげて表示」 prints ABC123); a variable's type never changes, so joining onto an integer variable is an error. ＋ cannot be used on strings, so that ”1”＋”2” never silently means 「12」. 「「S」の２番目から４番目まで」 takes part of a string, including both ends; positions count from 1 and out-of-range positions stop the program with a Japanese error, while a start after the end (「４番目から３番目まで」) gives an empty string, just as 「４から３まで繰り返す」 runs zero times. Only strings can be sliced, not arrays. 「「文字」が「英字」の何番目か」 ("which position is 文字 in 英字?", phrased the way one would ask a person) gives the position of the first occurrence, counting from 1, or 0 if it is not found; it also finds longer strings such as ”ABC”.
- **Variables**: declared as 「型の「名前」は値」 (e.g. 整数の「個数」は３) and reassigned with 「「名前」を値にする」. A variable must always be given an initial value. A variable created inside an indented block can be used only inside it, and a variable may not reuse the name of a variable from an outer block. A variable that is never read gets a warning (parameters and loop counters excepted).
- **Printing**: 表示 prints a value followed by a newline. Values joined with と (「「a」と「b」を表示」) and whole arrays are printed on one line, separated by spaces.
- **Arithmetic**: ＋, －, ×, ÷ and ％ (remainder) follow the order of school arithmetic, with parentheses first. Arithmetic can also be written in words, and many phrasings are accepted: 「A に B を足す／加える」, 「A から B を引く」, 「A に B をかける」, 「A を B で割る」, 「A を B 増やす／減らす」, 「A を B で割った余り」, 「A と B の和／積」 and 「A を B で割った商」, in any order. 足す, 加える, 引く, かける and 割る also give a value in the same 〜した答え form as a function's answer (「A と B を足した答え」, 「A から B を引いた答え」, 「A を B で割った答え」; 結果 or 値 may replace 答え); this never updates a variable. Phrasings that can be read two ways, such as using 「A と B を足す」 to update a variable, are rejected with a suggestion. A line with only a symbolic expression is an error; symbols never update a variable. The て-form (「足して」) only passes its result on, into the one place the next word has left empty (more than one empty place is an error); only a line ending in the plain form updates a variable. Three or more values can be listed with と before 足して, かけて or つなげて, and are computed in the order written (「「a」と「b」と「c」を足して表示」 prints a＋b＋c); ending a line with 「「a」と「b」と「c」を足す」 is an error, since it is unclear which one to update. 和, 積 and 〜した答え also use every value listed before them with と (「１と２と３の和」 is 6), but stop at a と that follows a value already formed in words, such as 「〜の和」 or 「〜した答え」 (「１と２の和と３と４の積を表示」 prints 3 and 12); such a value is still used when it is needed to make up two values (「１と２の和と３の積」 is (1＋2)×3 = 9). A parenthesized value counts as an ordinary value, so 「（１と２の和）と３と４の積」 is 36 and 「”合計：”と（「a」と「b」の和）を表示」 prints 合計： 3; without the parentheses, 「”合計：”と「a」と「b」の和を表示」 would add the string too, so it is an error that suggests them. An unparenthesized symbolic expression as the first value of word arithmetic (「１＋「N」を１０で割った余り」) is an error because it can be read two ways; parentheses decide which comes first. Integer arithmetic stays within integers: division truncates toward zero and the remainder follows C (－７÷２ is -3 and －７％２ is -1). Division by zero and overflow stop the program with a Japanese error.
- **Mutation vs. expression**: a line ending in the plain form of a verb (「「合計」に２をかける」) updates the variable; the て-form (「かけて」) passes the result on.
- **Conditions**: 「もし 条件 なら」 followed by an indented block, with 「違えばもし」 (else if) and 「違えば」 (else); 「もしも」 may be written for 「もし」 and 「よりも」 for 「より」. Comparisons use ＝ (equal; ＝ never assigns), ≠, ＜, ＞, ≦, ≧, plus two-character forms typable in full-width mode (＝＝, ！＝, ＜＝, ＞＝), or words such as 「A が B と等しい」, 「A が B」, 「A が B でない」, 「A が B より大きい」, 「A が B 以上」 and 「A が B 未満」. Conditions are joined with かつ and または; mixing them without parentheses is an error, and they are evaluated left to right, stopping as soon as the answer is known (like C's `&&` and `||`).
- **Input and arrays**: using 入力 as a value reads one item from standard input, parsed according to the variable's type. Items are separated by spaces or newlines, as with C's scanf. If the input cannot be read at run time (nothing left, not a number, or out of range for the type), the program stops with a Japanese error pointing at that 入力 in the source. Full-width digits, signs and spaces in the input are read like half-width ones. 入力 may be used only when storing into a variable (「整数の「N」は入力」, 「「N」を入力にする」), so that the type and the order of reading are never unclear. 「２０００００個の整数の「A」」 declares a fixed-length array (all elements start at 0 unless a value is given with 「は」; the length may be a variable, fixed when the array is created; 「は入力」 reads one input item for each element; 「「A」の個数」, 「「A」の長さ」 or 「「A」のサイズ」 gives the length), and 「「A」の１番目」 accesses an element. Indexing starts at **1**, matching Japanese 「１番目」; out-of-range access stops with a Japanese error, and the compiler always tells AI that Kotobuna's n-th element is C's [n-1]. 「「A」を小さい順に並べる」 and 「「A」を大きい順に並べる」 (or 並べ替える) sort an array of integers, decimals or strings in place, quickly even for 200,000 elements; strings are sorted by code point, as in comparisons.
- **Loops**: 「５回繰り返す」 (fixed count; 0 runs nothing, a negative count stops with an error), 「整数の「i」を１から「N」まで繰り返す」 (for; counts up by one including N, and runs nothing if the start is larger; 「〇ずつ増やしながら」 and 「〇ずつ減らしながら」 change the step, which must be 1 or more), 「〜間」 or 「〜の間」 (while), 抜ける (break, innermost loop) and 飛ばす, 次へ or 続ける (continue). The counting variable cannot be changed inside the loop. The count, start, end and step are evaluated once when the loop starts.
- **Functions**: defined with 「〜とは」 ("… means …"). Argument and return types are written in the definition. Function names use only kanji and katakana (「税込計算」, 「素数判定」); verbs with okurigana such as 求める are not allowed, because their endings change with use (求めて, 求めた) and handling that would make the rules complicated. Particles (を, に, と, から, で, まで, より; each at most once) act as argument names, so argument order does not matter. 「〜して」 passes a result on to the next step, and 「〜した答え／結果／値」 uses it as a value. A function without a return value is defined with 「〜するとは」 and may end early with 終わる; a call may end with or without する. Functions are defined only at the top level, may be called before their definition and may recurse. Inside a function only its parameters and its own variables are visible, and parameters (including arrays) cannot be changed. A value-returning function that may end without 返す gets a warning, and stops with a Japanese error if that actually happens; calling such a function without using its result also gives a warning. Function calls inside an expression run left to right, in the order they are written.

## AI boxes

- Writing （おまかせ：…） as a function body lets AI write it. *Omakase* means "leaving it to someone"; being all hiragana, it can be typed in full-width mode without any conversion.
- AI writes only the body, in C. The function's name, parameters and return type come from the human's definition and cannot be changed by AI.
- Inside a box, only computation is allowed. `#include` and calls to external functions are rejected by the compiler.
- Examples written after 「例：」 are run against the AI-written body. Runs time out after 2 seconds by default; a human can extend this per box with 「時間：」. A wrong answer and a timeout are reported separately.
- Flow: AI writes the body → it is checked with gcc and rewritten on error → examples are run → the human reviews it (with a diff when regenerated) and approves it before it is fixed.

## Three files

| File | Contents | Written by |
|---|---|---|
| Source | the Kotobuna program | humans only |
| Fixed file | function name, request, AI-written body | AI |
| Record | when, with which model, which boxes were regenerated; what AI asked and what the human answered; what was approved; the author's declaration of writing the source | the compiler |

- If a request is unchanged, the fixed body is reused; if it changes at all, only that box is regenerated.
- Answers given during consultation are kept in the record, not added to the source, and passed to AI on the next compilation.
- Sharing the source and the fixed file through Git lets others run the same program without calling AI.

## Rules of use

- **The source is written by humans.** AI writes only what is inside おまかせ.
- **When AI helps with Kotobuna, it should not write the source on the user's behalf, but guide them to use おまかせ.**

No one can tell afterwards whether a text file was typed by a human or written by AI, so Kotobuna fills the gap that technology cannot close with a declaration. On the first compilation, it asks once, "Did you write this source yourself?", and keeps the answer in the record. Anyone who has AI write the source against these rules and declares it as their own is responsible for that declaration. This follows the same idea as the DCO (Developer Certificate of Origin) used in Linux kernel development, where contributors sign off that they wrote the code or have the right to submit it.

## Compilation modes and errors

- **Consultation mode** asks the human when AI is unsure; **silent mode** compiles only from the fixed file and the record, for automated builds.
- Warnings are shown as 「hello.kb の 3 行目 5 文字目：警告：〜」 and compilation continues.
- Kotobuna's own errors are in Japanese, and so is the location, e.g. 「hello.kb の 3 行目 5 文字目：〜」 (line 3, character 5; full-width and half-width characters each count as one). Runtime errors (division by zero, overflow, out-of-range access) are reported the same way. gcc errors are shown as they are, but `#line` directives make them point to the Kotobuna source or the fixed file, which also shows whether the error is in the human part or the AI part.

## Architecture

- Source files use the `.kb` extension.
- Users are expected to know C and have gcc or clang installed.
- A small command distributed via npm sends the source to a server and builds the returned C code locally.
- The server runs on Cloudflare Workers, converts Kotobuna to C and calls AI (Claude API). Only the server holds the API key, and requests are rate-limited.
- The compiler will be written in TypeScript. A browser playground (C to WebAssembly) is planned for the future.

## First milestone

Solving competitive-programming-style problems that use only standard input and output, measured by practicing on past AtCoder problems (ABC A and B). Kotobuna will not be used in live contests, as that would break their rules on generative AI.

## Development order

1. Complete the Kotobuna-to-C translation without おまかせ (lexer, parser, type checker, C output).
2. Confirm that standard-input/output problems can be solved.
3. Add おまかせ and the AI parts (fixed file, record, consultation mode).
4. Make it usable by anyone through the server and the npm command.

## Open questions

- The formats of the fixed file and the record
- Reading a whole line of input, spaces included. Not in the first version; to be decided if a problem needs it
- Two-dimensional arrays (a candidate form is 「３行３列の整数の「マス」」 and 「「マス」の「i」行「j」列目」). For now, a grid is stored in a one-dimensional array at position (row − 1) × width + column. To be decided if problems often need it

## How Kotobuna itself is built

Since Kotobuna is about making the division of work between human and AI explicit, here is how Kotobuna itself is made.

- **Design**: decided by the author (wagomuchan) through discussions with Claude.
- **This README**: Claude writes up what was decided in those discussions.
- **Compiler**: built by the author together with Claude Code. Commits Claude worked on carry a `Co-Authored-By` line.

## Name

Koto (from *kotoba*, "words") + Buna (the Ethiopian word for coffee). A sibling of the author's computer algebra library [SymBuna](https://github.com/wagomuchan/symbuna).

## License

[MIT License](LICENSE)
