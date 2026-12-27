/**
 * dom アダプターの「要件を作る」部分。describe・arrange の結果と、値と、フォームの様子から、「何が要るか」の木を作る。
 * HTML も、Lit も、部品も、スタイルも知らない。受け取ったものを読んで、ただのデータを返す、純粋な関数。
 * どの要件にどの部品を当てるかは dom.style.js が、部品の中身は dom.parts.js が、組み立ては dom.js が持つ。
 *
 * 要件の種類は、ここが決めた閉じた集合（KINDS）。種類ごとに、部品が受け取るもの（値・子）が、下の型で決まっている。
 * 対応の左辺（条件）が読めるのは、この木に書かれた事実だけ。
 *
 * もの（名前の付いた形）の操作は、そのものが出る所すべてに付く。値を読むときに、ものの形の所で、操作のフォームと一緒に、ものの要件（thing）にする。
 * 押せるか（指すものの条件も）と、押せない理由と、ものを選ぶ入力の選択肢は、コアに聞いた答え（can・refusal・candidates）を写すだけで、ここでは確かめない。
 * 文言は作らない。押せない理由の文は、コアの文言のまま。先に済ませる操作は、名前と表示名を、合わなかった条件は、コアが返したものを、事実として写す。
 * 試し書き（語の一式・段 1）: 外から読む状態（describe の状態の表現が external を持つもの）は、状態の要件に、読むこと（reading）を持つ。
 * 相、引数の入力と初めから読む口（操作のフォームと同じ要件）、向きごとの続きの有無と読む口、先頭の手前に届いて溜めた数と出す口。
 * 値は、セッションの覚え（loaded）を写す。読みには行かない（いつ読むかは、組み立てる側が決める）。同じものの別の形を読む状態は、そのものの所に、読む口として付く。
 * 語を足していない定義の木は、前と同じ（足した項目は、どれも、要るときだけ鍵を持つ）。
 * 試し書き（語の一式・段 2）: 操作の重み（フォームと実行の weight）、実行の前の確かめ（フォームの confirm。問いの文は、利用者に問うているあいだだけ持つ）、
 * 同じ事実についての、排他な操作の組（ものの exclusive。コアが表現から導いた組に、いまの側を添える）、この種類には無い操作（ものの操作から外す）。
 * どのページにも残る面の回: 面の置かれる所（面の place）と名前、数の入力のきざみ（step）、入力の、いまの値の出どころ（x-current。ものの所のフォームの入力の initial になり、
 * その項目を持たない形の所には、その操作を付けない）、値を埋めた文の短い形（組の shortValueText）。
 * ものに添える面の回: 指された 1 つの「もの」だけの木（facts の pointed。面の子は、そのものの要件 1 つ。見えていなければ、子の無い面）、面の置かれる所 attached と、ホストの置き場所の名前（面の site）。
 * NOTE: 種類の名前も、項目の名前も、仮。種類の変数は、ここで1度だけ作る
 */
import { FIRST, ITEM_OF, changedNames, entityFields, exclusiveSetsOf, filledValueText, holdersOf, instancesOf, narrowingsOf, rereadNames, resultOf, shapeOf, subjectOf, unwrap } from '../core/index.js'

/**
 * @typedef {import('../core/app.js').Element} ResultElement
 * @typedef {import('../core/app.js').OperationView} OperationView
 * @typedef {import('../core/app.js').StateView} StateView
 * @typedef {import('../core/app.js').View} View
 * @typedef {import('../core/app.js').ReadResult} ReadResult
 * @typedef {import('../core/app.js').ElementError} ElementError
 * @typedef {import('../core/app.js').ErrorCode} ErrorCode
 * @typedef {import('../core/app.js').Unmet} Unmet
 * @typedef {import('../core/app.js').Snapshot} Snapshot
 * @typedef {import('../core/app.js').Wanted} Wanted
 * @typedef {import('../core/app.js').Phase} Phase
 * @typedef {import('../core/app.js').Toward} Toward
 * @typedef {import('../core/arrangement.js').Zone} Zone
 * @typedef {import('../core/arrangement.js').Placement} Placement
 * @typedef {import('../core/standard.js').Issue} Issue
 * @typedef {import('../core/shape.js').Shape} Shape
 * @typedef {import('../core/shape.js').Field} Field
 */

/**
 * @typedef {{ busy: boolean, element: ResultElement | null, issues: readonly Issue[], downloadUrl: string | null, asking?: string }} FormState
 *   一つのフォームの、直近の実行の様子。element は最後に受け取った要素、issues は入力の項目に結び付く不正、
 *   downloadUrl はファイルとして渡せる結果の URL。asking は、実行の前の確かめを、利用者に問うているあいだの、問いの文（問うていなければ、鍵ごと無い）
 * @typedef {{ view: OperationView, index: number, fields: Field[], yields: Shape | null }} Operation
 *   操作と、その JSON Schema を読んだ形。index は describe の中の位置、fields は入力の項目、yields は結果の形
 * @typedef {{ operation: Operation, field: string }} ThingOperation
 *   ものの操作として描く操作。field は、そのものを指す入力の名前
 * @typedef {{ field: string, id: string, describedBy: string, shown?: readonly string[], name?: string | null, values?: Readonly<Record<string, unknown>> }} ThingBinding
 *   ものに結び付けたフォーム。field はものを指す入力の名前、id はものの見分ける値、describedBy はものの要件の id。
 *   values は、そのものの、いまの値（項目の名前から。入力の、いまの値の出どころ = x-current を、読むために渡す。無ければ、どの入力も、既定の値から）。
 *   shown は、ものの中身に出ている項目の名前（別の形を読む口が、同じ項目を、結果に繰り返さないために渡す。無ければ、何も出ていないものとして扱う）
 * @typedef {{ state: string, id: unknown }} ListedResult
 *   一覧の項目として、いま画面に見えている結果。state はその一覧状態の名前、id は項目の key の値
 */

/**
 * 値の中身。形に合わせて読んだ、入れ子のデータ。部品は、これを写すだけで、形（スキーマ）を読み直さない。
 * @typedef {{ form: 'empty' }
 *   | { form: 'plain', text: string }
 *   | { form: 'text', text: string }
 *   | { form: 'dateTime', text: string }
 *   | { form: 'image', url: string, alt: string }
 *   | { form: 'link', url: string, text: string }
 *   | { form: 'richText', parts: readonly (string | { image: string, alt: string })[] }
 *   | { form: 'boolean', label: string, value: boolean }
 *   | { form: 'pairs', pairs: readonly Pair[] }
 *   | { form: 'list', items: readonly Content[] }
 *   | { form: 'case', label: string, rest: Content | null }
 *   | { form: 'thing', thing: ThingRequirement }} Content
 *   empty は値が無い。plain は飾らない文字、text は改行を保つ文字、richText は文字と画像（認証情報を含まない https: の URL だけ）の並び。
 *   dateTime は時刻（スキーマの format が date-time の文字列）。text は、値のまま（ISO 8601 の文字）で、言語や時刻の帯での整形は、していない。
 *   image は絵（項目の役が image の、URI の文字列。値が、認証情報を含まない https: か、data: の絵の URL のときだけ。ほかは、文字のまま）。
 *   alt は、その項目の表示名。
 *   link は場所（項目の役が url の、URI の文字列。値が、認証情報を含まない http: か https: の URL のときだけ。ほかは、文字のまま）。text は、値のまま。
 *   boolean は真偽（label は、その値の表示名）。pairs は表示名と値の組、list は並び、case は variant のどのパターンか（rest は、残りの項目）。
 *   thing は、操作の付いたもの。値の中身の中で、ここだけが要件で、部品が選ばれる
 * @typedef {{ term: string, content: Content, itemprop?: import('../core/shape.js').Itemprop, valueText?: string, shortValueText?: string, tone?: import('../core/shape.js').Tone, extensions?: Extensions, edited?: true }} Pair
 *   表示名と値の組。edited は、ものの所で、この項目をいまの値にする入力（x-current）を持つ操作が添えられていること。itemprop は、項目の役。valueText は、値を埋めた文（値を埋める文言を宣言した項目で、値が在るときだけ）。tone は、項目の調子。
 *   shortValueText は、値を埋めた文の、短い形（場所の狭い所で、valueText の代わりに見せる。宣言した項目で、値が在るときだけ）。
 *   extensions は、レンダラーの語彙の印（語彙の名前 → 鍵 → 値）。どれも、宣言に書いた項目だけが持つ（書いていなければ、鍵ごと無い）
 * @typedef {import('../core/app.js').Extensions} Extensions
 */

/**
 * 入力のしかた。形から決めた、意味の上の種類。HTML の属性（type や inputmode）は、部品が決める。
 * @typedef {{ form: 'reference', many: boolean, options: readonly string[], initial: readonly string[], names?: Readonly<Record<string, string>> }
 *   | { form: 'choice', optional: boolean, choices: readonly { value: string, label: string }[], initial: string | null }
 *   | { form: 'boolean', initial: boolean }
 *   | { form: 'multiline', minLength: number | null, maxLength: number | null, initial: string | null }
 *   | { form: 'line', input: 'text' | 'integer' | 'number' | 'secret' | 'uri', min: number | null, max: number | null,
 *     minLength: number | null, maxLength: number | null, pattern: string | null, initial: string | null, step?: number, current?: true }} Control
 *   reference は、ものを選ぶ。options は、コアが答えた、いま指せるもの（見えていて、その入力の条件に合うもの）の見分ける値。
 *   many が偽なら1つ（何も選んでいない状態から始める）、真なら、いくつでも選ぶ（フォームの値には、選んだ数だけ加わる）。
 *   names は、見分ける値から、ものの呼び名へ（コアが文字にしたもの。呼び名を宣言したもので、いま見えているものの分だけ。1つも無ければ、鍵ごと無い）。
 *   choice は選択肢から選ぶ（value は元の値の文字列表記）。boolean は真偽、multiline は複数行の文字（JSON として受ける形も）、line は一行。
 *   minLength・maxLength は、文字の長さの下限と上限（スキーマの minLength・maxLength。数え方は JSON Schema のもので、Unicode の符号位置の数）。
 *   pattern は、正規表現（スキーマの pattern。JSON Schema の読み方で、値のどこかに合えばよい）。どれも、書かれていなければ null。
 *   initial は、既定の値（スキーマの default）を、その入力のしかたの、フォームの値の書き方にしたもの。reference は見分ける値の並び、choice は選択肢の value、
 *   boolean は真偽、multiline と line は文字（JSON として受ける形は JSON の文字）。既定の値が無ければ、空の並び・null・偽。秘密の入力（secret）は、いつも null。
 *   いまの値の出どころ（x-current）を宣言した入力が、ものの所のフォームに在るときは、既定の値より、そのものの、その項目の、いまの値が、initial になる。
 *   step は、数の入力の、きざみ（スキーマの multipleOf。書かれていなければ、鍵ごと無い）。
 *   current は、数の入力の initial が、指したものの、いまの値か（いまの値の出どころを宣言した入力で、そのものが、その値を持つときだけ、真。ほかは、鍵ごと無い）
 */

/**
 * どこに置かれるフォームか。block は面や区画にじかに、beside は状態の見出しの行に、thing はものの所に。
 * apart は、実行の口が、この面の外（ホストのメニューなど）にあって、もう始められた操作（面には、成り行きだけを描く）
 * @typedef {'block' | 'beside' | 'thing' | 'apart'} Place
 */

/**
 * 面が、どこに置かれるか。persistent は、どの画面（ページ）にも残る所: 利用者が、ほかの画面へ移っても、続いていることを見せて、止められる、小さい面
 * （再生中の曲、続いている通話・配信、送っている途中のファイル）。
 * attached は、ほかの画面（ホストが描く画面）の中の、1 つの「もの」のそば: そのものを指す操作の口だけを並べる、小さい面
 * （ホストが描く、利用者の頭の「フォロー」の隣、行の端、道具の帯）。そのものの中身（名前・絵）は、まわりの画面が、もう見せている。
 * 組み立てる側が、面を置くときに決める。書かれていなければ、ふつうの面（ページの中身）
 * @typedef {'persistent' | 'attached'} SurfacePlace
 */

/**
 * 要件。type が種類。id は、木の中で重ならない識別子（部品が、結び付けの参照に使う）。
 * atom は、その要件の元になった原子（present した状態か操作）の名前。原子に結び付かない要件（面・区画）は null。
 * key は、同じ並びの中で、描き直しても同じものを指す鍵。
 *
 * @typedef {{ type: 'surface', id: string, atom: null, arranged: boolean, children: readonly (ZoneRequirement | StateRequirement | FormRequirement | ThingRequirement)[],
 *   place?: SurfacePlace, name?: string, site?: string }} SurfaceRequirement
 *   面。arranged は、配置を持つ定義か。children は、配置を持てば区画、持たなければ状態とフォーム。指された 1 つの「もの」だけを描く面（facts の pointed）では、そのものの要件 1 つ
 *   （見えていなければ、空。ただし、この面で実行した、そのものの操作が、実行の途中か、結果を持つあいだは、その成り行きだけのフォーム = place が apart）。
 *   place は、面の置かれる所（組み立てる側が、決めたときだけ持つ）。name は、面の名前（組み立てる側が、渡したときだけ持つ。面を、名前の付いた区画にするときに使う）。
 *   site は、ホストの置き場所の名前（組み立てる側が、渡したときだけ持つ。そのホストのためのスタイルが、置き場所ごとの見た目を選ぶのに読む。ここは、中身を読まない）
 * @typedef {{ type: 'zone', id: string, atom: null, key: string, name: string | null, purpose: string | null,
 *   supporting: boolean, awaited: boolean, fulfilled: boolean, emphasized: boolean, foldable: boolean, open: boolean, loading: boolean,
 *   beside: readonly (FormRequirement | ValueRequirement | FailureRequirement)[] | null,
 *   children: readonly (StateRequirement | FormRequirement | ListRequirement | ValueRequirement | FailureRequirement)[] }} ZoneRequirement
 *   区画。name が null なら、名前の無い区画。purpose は、名前を借りた状態の補助の説明。
 *   supporting・awaited・fulfilled・emphasized は、配置が決めた事実の写し。foldable は、名前で開閉できるか。open は、中身を見せるか。
 *   loading は、名前を借りた状態が、読み込みの途中か（状態の要件の loading と同じ。借りていなければ偽）。
 *   beside は、名前を状態から借りた区画の、見出しの行に置くもの（借りていなければ null。そのときの children は、区画に置く状態とフォーム）。
 *   借りた区画の children は、その状態の中身（一覧・値・読めなかったことの失敗）だけ
 * @typedef {{ phase: Phase, stale: boolean, auto: boolean, form: FormRequirement,
 *   more: readonly { toward: Toward, form: FormRequirement | null }[], held: { count: number, form: FormRequirement } | null }} ReadingFacts
 *   外から読む状態の、読むこと。phase は相（まだ読んでいない・読んでいる途中・読めた・断られた）。stale は、読んだ値が古くなったか。
 *   form は、引数の入力と、初めから読む口（引数の無い状態は、入力の無いフォーム）。auto は、引数を入れなくても読める（必須の引数が無い）か。
 *   more は、宣言した向きごとの、続き。form は、その向きの続きを読む口（続きが無い、まだ読めていないときは null）。
 *   held は、先頭の手前に届いて、まだ出していない項目の数と、出す口（溜めていなければ null。溜めるか、すぐ出すかは、組み立てる側が決めて、出していない数を渡す）
 * @typedef {{ type: 'state', id: string, atom: string, key: string, name: string, purpose: string | null, level: 2 | 3, loading: boolean,
 *   beside: readonly (FormRequirement | ValueRequirement | FailureRequirement)[] | null,
 *   body: ListRequirement | ValueRequirement | FailureRequirement, reading?: ReadingFacts }} StateRequirement
 *   状態。level は見出しの階層。beside は、見出しの行に置くもの（配置を持たない定義では null）。body は中身。
 *   loading は、読み込みの途中か。この状態を読み直す操作（宣言の changes に、読み直すと書いた操作）のうち、ものを指す入力を持たないものが、
 *   この画面から実行されて、まだ終わっていないあいだ、真。中身（body）は、読み直す前の値のまま。
 *   reading は、外から読む状態だけが持つ（そうでなければ、鍵ごと無い）。そのときの loading は、相が、読んでいる途中か
 * @typedef {{ type: 'list', id: string, atom: string, name: string, items: readonly ItemRequirement[] }} ListRequirement
 *   一覧。1つ以上の項目を持つ、状態の値（空の一覧は、値が無いことを表す value になる）
 * @typedef {{ type: 'item', id: string, atom: string, key: unknown, current: boolean, content: ValueRequirement }} ItemRequirement
 *   一覧の項目。key は、見分ける項目の値（見分ける項目の無い一覧では、位置）。current は、直前の操作の結果か。content は中身。
 *   項目の操作は、項目ではなく、中身の中のもの（thing）に付く
 * @typedef {{ key: string, label: string, members: readonly string[], current: string | null, undetermined: boolean }} ExclusiveSet
 *   同じ事実についての、排他な操作の組。key は、事実（ものの項目の名前）。label は、その表示名。members は、組の操作の名前（actions のフォームの atom。present の順）。
 *   current は、いまの側（いま、その事実についての条件に合う、ただ1つの操作の名前。決まらなければ null）。
 *   undetermined は、事実が、まだ分からないか（真なら、current は null で、組のまま渡す。まだ読んでいないときと、ほかの理由で、条件を確かめる前に断られるとき）
 * @typedef {{ type: 'thing', id: string, atom: string, entity: string, key: string, content: Content, actions: readonly FormRequirement[],
 *   name?: string, kind?: string | null, aspects?: readonly FormRequirement[], exclusive?: readonly ExclusiveSet[] }} ThingRequirement
 *   操作の付いたもの。atom は、そのものが出ている状態の名前。entity は、ものの名前。key は、ものの見分ける値。content は、ものの中身（中に、別のものがあることもある）。
 *   actions は、このものの操作。操作も、呼び名も、別の形を読む状態も持たないものは、要件にならず、値の中身のまま。
 *   name は、ものの呼び名（コアが文字にしたもの）。kind は、ものの種類の表示名（その形の title。無ければ null）。どちらも、呼び名を宣言したものだけが持つ。
 *   aspects は、このものの、別の形を読む状態の、読む口（読めた値は、そのフォームの結果に出る）。無ければ、鍵ごと無い。
 *   exclusive は、このものの操作のうち、同じ事実についての、排他な操作の組（無ければ、鍵ごと無い）。actions は、組の操作を、すべて持つ（部品が、いまの側だけを出す）
 * @typedef {{ type: 'value', id: string, atom: string, label: string, purpose: string | null, shape: Shape, content: Content, empty?: string }} ValueRequirement
 *   値。label は、この値そのものの表示名（見出しを持たない部品の名前に使う）。shape は、値の形（条件が読むためのもの。部品は content を写す）。
 *   empty は、空のときの文（宣言に書いてあって、読めて 0 件の一覧のときだけ持つ）
 * @typedef {{ type: 'form', id: string, atom: string, key: string, name: string, purpose: string | null, busy: boolean,
 *   emphasized: boolean, place: Place, refs: Readonly<Record<string, string>>, yields: Shape | null,
 *   fields: readonly FieldRequirement[], run: RunRequirement, progress: ResultRequirement | null, result: ResultRequirement | null,
 *   failure: FailureRequirement | null, reads?: Reads, weight?: Weight, confirm?: { asking: string | null }, done?: string }} FormRequirement
 *   フォーム（1つの操作）。key はフォームの鍵（操作の名前か「操作の名前:ものの見分ける値」）。busy は実行の途中か。
 *   emphasized は、強調する主な操作か。refs は、ものの操作のとき、{ ものを指す入力の名前: ものの見分ける値 }。yields は結果の形。
 *   progress は途中の経過、result は最後の結果、failure は失敗（どれも、無ければ null）。
 *   reads は、外から読む状態を読むフォームだけが持つ（操作のフォームは、鍵ごと無い）。そのフォームの atom は、状態の名前で、送信されたら、実行ではなく、読む。
 *   weight は、操作の重み（宣言に書いた操作だけが持つ。primary は主、danger は危険）。
 *   confirm は、実行の前の確かめを宣言した操作だけが持つ。asking は、いま、利用者に問うている、問いの文（問うていなければ null）。
 *   done は、済んだことを知らせる文（宣言の present の done に、指したものの呼び名を入れたもの。宣言に無いとき、呼び名の分からない入力が残るときは、鍵ごと無い）
 * @typedef {import('../core/app.js').WeightName} Weight
 * @typedef {{ toward: 'anew' | Toward | 'held', input: Readonly<Record<string, unknown>>, page: Readonly<Partial<Record<Toward, string>>>, bound: boolean }} Reads
 *   読むフォームが、何を読むか。toward は、初めから（anew）・続き（before・after）・溜めた項目を出す（held。読みには行かない）。
 *   input は、その状態の引数（初めから読むフォームでは、入力の値を、これに重ねる）。page は、続きを読むときに渡す値。
 *   bound は、ものの所に付いた読む口か（真なら、引数は、そのものだけで決まっていて、状態の「いまの引数」を替えない）
 * @typedef {{ type: 'field', id: string, atom: string, key: string, label: string, description: string | null, shape: Shape, required: boolean,
 *   control: Control, fileKey: string | null, messages: readonly string[], busy: boolean, place: Place, prefilled?: true }} FieldRequirement
 *   入力。key は項目名。description は、入力の説明（スキーマの description。無ければ null）。shape は宣言された形。
 *   fileKey は、ファイルでも渡せる入力の、ファイルの側の名前（渡せなければ null）。
 *   messages は、この項目の不正。busy は、このフォームが、実行の途中か（フォームの要件の busy と同じ）。
 *   prefilled は、読むフォームの入力だけが持つ（操作のフォームの入力は、鍵ごと無い）。部品は、既定の値（control.initial）を、入力の初めの値にする
 *   （読むフォームは、読んだあとも、入力を空に戻さないので、既定の値から始めてよい。操作のフォームは、成功のあとに空へ戻すので、決めていない）
 * @typedef {{ code: ErrorCode, message: string, first: readonly { atom: string, name: string }[], unmet: readonly Unmet[] }} RunRefusal
 *   押せない理由の事実。コアが答えた、いま実行すると返る断り（実行したときの断りと、同じ種類・同じ文言）。
 *   code は、コアの種類（not_permitted は呼び出し元のせい、unavailable は状態か、指したもののせい、unresolved_reference は、指すものが見えていない、failed は、確かめる途中の失敗）。
 *   message は、コアの文言のまま。first は、先に済ませる操作（atom は操作の名前、name は表示名。無ければ空）。
 *   unmet は、指したものが合わなかった条件（コアの形のまま。path は [入力の項目名, …]、message は文、narrowing は狭め方、check は関数の条件の説明文。無ければ空）
 * @typedef {{ type: 'run', id: string, atom: string, name: string, purpose: string | null, enabled: boolean, refusal: RunRefusal | null, busy: boolean,
 *   emphasized: boolean, place: Place, describedBy: readonly string[], undetermined?: readonly Wanted[], reads?: Reads['toward'], weight?: Weight,
 *   shortName?: string, extensions?: Extensions }} RunRequirement
 *   実行。enabled は、いま実行できるか（コアの答え。実行条件も、指すものの条件も、呼び出し元のせいも、区別せずに含む）。
 *   refusal は、押せない理由（enabled が真なら null）。
 *   describedBy は、説明として結び付ける要件の id（ものの操作では、そのもの）。
 *   undetermined は、指したものの条件のうち、まだ読んでいない項目についてのものを、確かめるために読む状態と引数（コアの答え。あるあいだ、enabled は真で、
 *   実行すれば、コアが読んでから確かめる。無ければ、鍵ごと無い）。reads は、読むフォームの実行だけが持つ、何を読むか（フォームの reads の toward と同じ）。
 *   weight は、操作の重み（フォームの weight と同じ。無ければ、鍵ごと無い）。
 *   shortName は、操作の短い名前（name は、正式な名前のまま）。extensions は、操作に付けた、レンダラーの語彙の印。どちらも、宣言に書いた操作だけが持つ
 * @typedef {{ type: 'result', id: string, atom: string, name: string, last: boolean, show: 'done' | 'download' | 'value',
 *   href: string | null, fileName: string | null, content: Content | null }} ResultRequirement
 *   結果。last は最後の要素か（偽なら途中の経過）。show は見せ方。done は済んだ印だけ、download はファイルとして受け取る（href と fileName）、
 *   value は値（content）
 * @typedef {{ type: 'failure', id: string, atom: string, of: 'read' | 'run', message: string, details: readonly string[],
 *   refusal?: { code: ErrorCode, origin: { code: string, id: string | null } | null, retryAfter: number | null } }} FailureRequirement
 *   失敗。of は、状態を読めなかったのか、操作が失敗したのか。details は、入力の項目に結び付かない不正。
 *   断りの理由の種類（状態のせいか、呼び出し元のせいか）は、持たない。message は、コアの文言のまま。
 *   refusal は、作者の断り（コアの語で作って投げた断り）のときだけ持つ。種類（code）と、出どころ（無ければ null）と、待つ秒数（無ければ null）。
 *   入力の項目に結び付く不正は、検証の不正と同じく、その入力の要件（field の messages）に出る
 *
 * @typedef {SurfaceRequirement | ZoneRequirement | StateRequirement | ListRequirement | ItemRequirement | ThingRequirement | ValueRequirement
 *   | FormRequirement | FieldRequirement | RunRequirement | ResultRequirement | FailureRequirement} Requirement
 * @typedef {Requirement['type']} RequirementType
 */

/**
 * @template {RequirementType} TType
 * @typedef {Extract<Requirement, { type: TType }>} RequirementOf
 */

/**
 * @template {RequirementType} TType
 * @typedef {{ readonly type: 'kind', readonly name: TType }} Kind 要件の種類を指す変数。見分けは、作ったことで行う
 */

/**
 * @template {RequirementType} TType
 * @param {TType} name
 * @returns {Kind<TType>}
 */
const kindOf = (name) => Object.freeze({ type: 'kind', name })

// NOTE: 仮の名前。種類の変数は、ここで1度だけ作る。スタイルの宣言は、dom.style.js が出し直したものを使う
export const surface = kindOf('surface')
export const zone = kindOf('zone')
export const state = kindOf('state')
export const list = kindOf('list')
export const item = kindOf('item')
export const thing = kindOf('thing')
export const value = kindOf('value')
export const form = kindOf('form')
export const field = kindOf('field')
export const run = kindOf('run')
export const result = kindOf('result')
export const failure = kindOf('failure')

/** 要件の種類の、閉じた集合 */
export const KINDS = Object.freeze([surface, zone, state, list, item, thing, value, form, field, run, result, failure])

/** @type {FormState} */
export const IDLE = Object.freeze({ busy: false, element: null, issues: Object.freeze([]), downloadUrl: null })

/** 文字での入力を JSON として受ける形 */
const JSON_KINDS = ['object', 'list', 'record', 'variant', 'richText']

/** @type {Content} */
const EMPTY = Object.freeze({ form: 'empty' })

/** @param {Zone} zone @returns {string} 区画の鍵。最初の原子の名前。区画の名前や種類が状態で変わっても、変わらない */
export const zoneKey = (zone) => zone.items[0].name

/**
 * @typedef {object} Facts 要件を作るのに読むもの
 * @property {string} appName 定義の名前
 * @property {readonly View[]} views describe() の結果
 * @property {readonly Zone[] | null} zones arrange() の結果を、描く順に並べたもの。配置を持たない定義は null
 * @property {(name: string) => ReadResult} read 状態の、いまの値
 * @property {(name: string, refs: Readonly<Record<string, string | readonly string[] | undefined>>) => boolean} can
 *   操作を、いま実行できるか。refs は、ものを指す入力すべて（複数のものを指す入力は、見分ける値の配列）
 * @property {(name: string, refs: Readonly<Record<string, string | readonly string[] | undefined>>) => ElementError | null} refusal
 *   操作を、いま実行すると返る断り（実行はしない）。実行できるなら null。refs は、can に渡すものと同じ
 * @property {(name: string, field: string) => string[]} candidates 操作の、ものを指す入力が、いま指せるものの、見分ける値
 * @property {ReadonlyMap<string, FormState>} forms フォームの鍵から、直近の実行の様子へ
 * @property {(key: string) => boolean} isOpen 名前のある区画の鍵から、中身を見せるかへ
 * @property {(name: string, input?: unknown) => Snapshot} [loaded]
 *   外から読む状態の、セッションの覚えの写し（Session の loaded）。外から読む状態を持たない定義では、省ける
 * @property {(name: string, refs: Readonly<Record<string, string | readonly string[] | undefined>>) => Wanted[]} [undetermined]
 *   操作の、指したものの条件を確かめるために、読む状態と引数（Session の undetermined）。省くと、いつも空
 * @property {(entityName: string, thing: unknown) => string | null} [nameOf] ものの呼び名（Session の nameOf）。省くと、いつも null
 * @property {ReadonlyMap<string, Readonly<Record<string, unknown>>>} [inputs]
 *   外から読む状態の名前から、いま見ている引数へ（持つのは、組み立てる側）。無い状態は、引数なし（{}）
 * @property {Begun} [begun]
 *   ほかの所（ホストのメニューなど）で始められた操作。渡すと、木は、その操作のフォーム 1 つだけになる（place は apart。その操作が見えていなければ、子の無い面）
 * @property {ReadonlyMap<string, number>} [shown]
 *   外から読む状態の名前から、先頭の手前に届いた項目のうち、もう出した数へ（持つのは、組み立てる側）。届いた数との差が、溜めた数。省くと、届いた項目は、すぐ出す
 * @property {SurfacePlace} [place] 面の置かれる所（組み立てる側が決める）。省くと、ふつうの面
 * @property {string} [name] 面の名前（組み立てる側が渡す）
 * @property {string} [site] ホストの置き場所の名前（組み立てる側が渡す）
 * @property {ReadonlySet<string>} [left]
 *   ものに結び付けたフォームの鍵（「操作の名前:ものの見分ける値」）のうち、実行のあいだに、そのものが消えて、フォームごと無くなったもの（組み立てる側が覚える）。
 *   面の末尾に、成り行きだけのフォーム（place が apart）を足して、済んだ印・誤りを最後まで見せる。そのものが、また見えたら、足さない
 * @property {Pointed} [pointed]
 *   ほかの所（ホストが描く画面）で指された、1 つの「もの」。渡すと、木は、そのものの要件 1 つだけになる（そのものの操作のフォームを持つ。状態の区画は、作らない）。
 *   そのものが、いま見えている状態の値の中に無ければ、子の無い面
 */

/**
 * @typedef {{ entity: string, id: string }} Pointed 指された「もの」。entity は、ものの名前。id は、見分ける値
 */

/**
 * @typedef {{ operation: string, subject: { field: string, id: string } | null }} Begun
 *   実行の口が、この面の外にあって、もう始められた操作。subject は、ものを指して始められたときの、その入力の名前と、ものの見分ける値（指さない操作は null）。
 *   面は、入力と実行の口ではなく、成り行き（待ち・結果・失敗）を描く
 */

/**
 * @typedef {Facts & { operations: readonly Operation[], listed: ReadonlyMap<string, ListedResult>,
 *   things: ReadonlyMap<string, ThingOperation[]>, pointable: Map<string, string[]>, loading: ReadonlySet<string>,
 *   aspects: ReadonlyMap<string, { view: StateView, index: number, field: string }[]>,
 *   exclusive: readonly import('../core/app.js').ExclusiveSet[] }} Reading
 *   Facts と、そこから読んだもの。listed は、フォームの鍵から、その直近の結果が一覧の項目として見えているときの、その項目へ。
 *   things は、ものの名前から、そのものの操作へ。loading は、読み込みの途中の状態の名前。
 *   pointable は、「操作名:入力の名前」から、candidates の答えへ（1本の木を作るあいだ、同じことを聞き直さないための控え）。
 *   aspects は、ものの名前から、そのものの別の形を読む状態へ（field は、そのものを指す引数の名前）。
 *   exclusive は、コアが表現から導いた、排他な操作の組
 * @typedef {{ reading: Reading, atom: string, at: string }} Spot
 *   値を読んでいる場所。atom は、その値の状態の名前。at は、その場所の識別子（ものの要件の id になる）。
 *   渡すと、値の中のもの（名前の付いた形）を、操作と一緒に、ものの要件にする。操作の結果と、見出しの行に添える状態を読むときは、渡さない
 */

/**
 * 要件の木を作る。
 * @param {Facts} facts
 * @returns {SurfaceRequirement} 同じ facts からは、同じ木になる
 */
export function requirementsOf(facts) {
  const { views, zones } = facts
  /** @type {Operation[]} */
  const operations = views.flatMap((view, index) => (view.type === 'operation'
    ? [{ view, index, fields: inputFieldsOf(view), yields: view.yields === null ? null : shapeOf(view.yields) }]
    : []))
  // ものの操作は、そのものが出る所すべてに付ける。そのものを含む状態が見えていなければ、ふつうの操作として置く
  /** @type {Map<string, ThingOperation[]>} */
  const things = new Map()
  for (const operation of operations) {
    const subject = subjectOf(operation.view)
    if (subject === null || holdersOf(views, subject.entity).length === 0) continue
    things.set(subject.entity, [...things.get(subject.entity) ?? [], { operation, field: subject.field }])
  }
  // 同じものの別の形を読む状態は、そのものが出る所に、読む口として付ける。そのものを含む状態が見えていなければ、ふつうの状態として置く
  /** @type {Map<string, { view: StateView, index: number, field: string }[]>} */
  const aspects = new Map()
  views.forEach((view, index) => {
    const of = view.type === 'state' ? view.external?.of ?? null : null
    if (view.type !== 'state' || of === null || holdersOf(views, of.entity).length === 0) return
    aspects.set(of.entity, [...aspects.get(of.entity) ?? [], { view, index, field: of.field }])
  })
  /** @type {Reading} */
  const reading = {
    ...facts, operations, things, aspects, pointable: new Map(), listed: listedResults(facts), loading: loadingStates(facts),
    exclusive: exclusiveSetsOf(views),
  }
  // 面の置かれる所と、面の名前は、組み立てる側が渡したときだけ持つ（渡していない面の木は、前と同じ鍵だけ）
  const placed = { ...(facts.place === undefined ? {} : { place: facts.place }), ...(facts.name === undefined ? {} : { name: facts.name }), ...(facts.site === undefined ? {} : { site: facts.site }) }
  if (facts.pointed !== undefined) {
    const found = pointedThing(reading, facts.pointed)
    return { type: 'surface', id: 'surface', atom: null, arranged: false, ...placed, children: found === null ? leftCourses(reading, facts.pointed) : [found] }
  }
  if (facts.begun !== undefined) {
    const { operation: name, subject } = facts.begun
    const begun = operations.find((candidate) => candidate.view.name === name)
    const binding = subject === null ? null : { ...subject, describedBy: 'apart' }
    return { type: 'surface', id: 'surface', atom: null, arranged: false, children: begun === undefined ? [] : [formRequirement(reading, begun, binding, false, 'apart')] }
  }
  if (zones !== null) {
    return { type: 'surface', id: 'surface', atom: null, arranged: true, ...placed, children: [...zones.map((zone) => zoneRequirement(reading, zone)), ...lingeringCourses(reading)] }
  }
  const thingOperations = [...things.values()].flat().map((found) => found.operation)
  return {
    type: 'surface',
    id: 'surface',
    atom: null,
    arranged: false,
    ...placed,
    children: views.flatMap((view, index) => {
      /** @type {(StateRequirement | FormRequirement)[]} */
      const none = []
      // ものの所に付けた状態（同じものの別の形を読む状態）は、面には置かない
      if (view.type === 'state') return [...aspects.values()].flat().some((found) => found.view === view) ? none : [stateRequirement(reading, view, index, 2, null)]
      const operation = operations.find((candidate) => candidate.view === view)
      return operation === undefined || thingOperations.includes(operation) ? none : [formRequirement(reading, operation, null, false, 'block')]
    }).concat(lingeringCourses(reading)),
  }
}

/**
 * 行ごと消えたフォーム（Facts の left）の、成り行き。指された面の leftCourses と同じ形で、そのものが、いま見えていない分だけ。
 * @param {Reading} reading
 * @returns {FormRequirement[]}
 */
function lingeringCourses(reading) {
  return [...reading.left ?? []].flatMap((key) => {
    const at = key.indexOf(':')
    const [name, id] = [key.slice(0, at), key.slice(at + 1)]
    return [...reading.things].flatMap(([entity, found]) => found.flatMap(({ operation, field }) => (
      operation.view.name === name && reading.forms.has(key) && pointedThing(reading, { entity, id }) === null
        ? [formRequirement(reading, operation, { field, id, describedBy: 'apart' }, false, 'apart')]
        : [])))
  })
}

/**
 * 指された「もの」が、もう見えないときに、面に残す、成り行き。そのものの操作のうち、この面で実行して、まだ実行の途中か、結果・失敗を持つものを、ほかの所で始められた操作と同じ形
 * （place が apart のフォーム）で返す。操作が済んで、そのものが、指せなくなった・消えたときも、待ち・済んだ印・誤りを、最後まで見せるため（フォームの鍵は、ものに結び付けたフォームと、同じ）。
 * @param {Reading} reading
 * @param {Pointed} pointed
 * @returns {FormRequirement[]} この面で、そのものの操作を、実行していなければ、空
 */
function leftCourses(reading, { entity, id }) {
  return (reading.things.get(entity) ?? []).flatMap(({ operation, field }) => {
    const state = reading.forms.get(`${operation.view.name}:${id}`)
    return state !== undefined && (state.busy || state.element !== null) ? [formRequirement(reading, operation, { field, id, describedBy: 'apart' }, false, 'apart')] : []
  })
}

/**
 * 指された「もの」の要件を、いま見えている状態の値の中から探す。状態を、present の順に見て、最初に見つけた所のもの（操作のフォームは、どこに出ても、同じ）。
 * @param {Reading} reading
 * @param {Pointed} pointed
 * @returns {ThingRequirement | null} 見つからなければ（そのものを持つ状態が、読めていない・そのものが、もう居ない）null
 */
function pointedThing(reading, { entity, id }) {
  /** @param {Content} content @returns {ThingRequirement[]} 中身の中の、ものの要件（入れ子の中も） */
  const thingsIn = (content) => {
    switch (content.form) {
      case 'thing': return [content.thing, ...thingsIn(content.thing.content)]
      case 'pairs': return content.pairs.flatMap((pair) => thingsIn(pair.content))
      case 'list': return content.items.flatMap(thingsIn)
      case 'case': return content.rest === null ? [] : thingsIn(content.rest)
      default: return []
    }
  }
  const aspects = [...reading.aspects.values()].flat()
  for (const [index, view] of reading.views.entries()) {
    // そのものを持たない状態は、値を読まない。同じものの別の形を読む状態は、ものの実体を持たない
    if (view.type !== 'state' || aspects.some((found) => found.view === view) || !holdersOf(reading.views, entity).some((holder) => holder.state === view.name)) continue
    const body = stateBody(reading, view, index)
    const contents = body.type === 'list' ? body.items.map((item) => item.content.content) : body.type === 'value' ? [body.content] : []
    const found = contents.flatMap(thingsIn).find((thing) => thing.entity === entity && thing.key === id)
    if (found !== undefined) return found
  }
  return null
}

/**
 * 古くなっても、組み立てる側が、自分からは読み直さなくてよい状態。表現から導く（作者は、何も足さない）。
 * 当てはまるのは、その状態を変えると宣言した操作が、どれも、その状態の中のものを指して、そのものの事実を決める操作（コアが表現から導いた、排他な操作の組の操作）で、
 * その事実を、そのものの別の形を読む状態が持ち、その状態が、外から届く変化を受ける口（watch）を持たないとき。
 * そういう操作のあとに古くなるのは、指したものが、その状態に居るかと、並びだけ。指したものの、いまの側は、操作したセッションでは、コアが、済むと成り立つこと（ensures）から、
 * 別の形の覚えに書く。ほかのセッションでは、そのものの別の形の覚えが古くなり、組み立てる側が、その形だけを読み直す。どちらも、その状態を読み直さなくても、中のものには、正しい側の操作が出る。
 * ほかの操作でも古くなる状態（項目を作る・消す操作がある一覧、など）と、外から、古くなったと知らされうる状態は、入らない。
 * NOTE: 操作が、指したもののほかのものの事実を変えないことに、頼っている（コアが、別の形の覚えを、指したものの分だけ古くするのと、同じ前提）
 * @param {readonly View[]} views 1つの呼び出し元の describe() が返したもの。その呼び出し元に見えている操作と状態だけが、相手になる
 * @returns {string[]} 状態の名前。present の順
 */
export function rereadWhenAsked(views) {
  /** @param {StateView} view @param {string} key @returns {boolean} その状態の値が、その項目を持つか */
  const carries = (view, key) => {
    const shape = unwrap(shapeOf(view.schema))
    return shape.kind === 'object' && shape.fields.some((field) => field.key === key)
  }
  const sets = exclusiveSetsOf(views).filter((set) => views.some((view) => view.type === 'state' && view.external?.of?.entity === set.entity && carries(view, set.key)))
  return views.flatMap((view) => {
    if (view.type !== 'state' || view.external === undefined || view.external.of !== null || view.external.watched) return []
    const within = sets.filter((set) => holdersOf(views, set.entity).some((holder) => holder.state === view.name))
    // 変える操作も、外から読み直すだけの操作も、その状態の覚えを古くする
    const changers = views.filter((other) => other.type === 'operation' && [...changedNames(other), ...rereadNames(other)].includes(view.name))
    return changers.length > 0 && changers.every((changer) => within.some((set) => set.members.some((member) => member.operation === changer.name))) ? [view.name] : []
  })
}

/**
 * 区画の要件。区画の中の順、何が何に付くか、どの主な操作を強調するかは、配置が決めている。ここは写すだけ。
 * @param {Reading} reading
 * @param {Zone} placed
 * @returns {ZoneRequirement}
 */
function zoneRequirement(reading, placed) {
  const { views, operations } = reading
  /** @param {string} name @returns {number} describe の中の位置。id に使う */
  const indexOf = (name) => views.findIndex((view) => view.name === name)
  const key = zoneKey(placed)
  /** @param {2 | 3} level 区画に置く状態の、見出しの階層 */
  const children = (level) => placed.items.flatMap((placement) => {
    /** @type {(StateRequirement | FormRequirement)[]} */
    const none = []
    const index = indexOf(placement.name)
    const view = views[index]
    if (view.type === 'state') return [stateRequirement(reading, view, index, level, besideOf(reading, placement))]
    const operation = operations.find((candidate) => candidate.view === view)
    return operation === undefined ? none : [formRequirement(reading, operation, null, placed.emphasized && placed.primary === placement.name, 'block')]
  })
  const facts = {
    type: /** @type {const} */ ('zone'),
    id: `z${indexOf(key)}`,
    atom: null,
    key,
    supporting: placed.supporting,
    awaited: placed.awaited,
    fulfilled: placed.fulfilled,
    emphasized: placed.emphasized,
  }
  if (placed.name === null) return { ...facts, name: null, purpose: null, foldable: false, open: true, loading: false, beside: null, children: children(2) }
  // 役目を果たし終えた区画だけ、区画の名前で開閉できる。ほかの区画（待たれている区画を含む）は、必ず開いている
  const named = { ...facts, name: placed.name, foldable: placed.fulfilled, open: reading.isOpen(key) }
  const lender = placed.nameFrom === null ? undefined : views.find((view) => view.name === placed.nameFrom)
  if (lender?.type === 'state') {
    // 状態から名前を借りた区画は、その状態の見出しが、区画の見出しを兼ねる（見出しを2段に重ねない）
    return {
      ...named,
      purpose: lender.text.purpose,
      loading: reading.loading.has(lender.name),
      beside: besideOf(reading, placed.items[0]),
      children: [stateBody(reading, lender, indexOf(lender.name))],
    }
  }
  return { ...named, purpose: null, loading: false, beside: null, children: children(3) }
}

/**
 * 状態に付いているもののうち、見出しの行に置くもの（状態そのものに付く操作と状態）。
 * 各項目に付くもの（each）は、ものの操作で、ここでは拾わない（値を読むときに、ものの形の所で添える）。
 * @param {Reading} reading
 * @param {Placement} placement
 * @returns {(FormRequirement | ValueRequirement | FailureRequirement)[]}
 */
function besideOf(reading, placement) {
  const { views, operations } = reading
  return placement.attached.flatMap((attachment) => {
    /** @type {(FormRequirement | ValueRequirement | FailureRequirement)[]} */
    const none = []
    if (attachment.at === 'each') return none
    const operation = operations.find((candidate) => candidate.view.name === attachment.name)
    if (operation !== undefined) return [formRequirement(reading, operation, null, false, 'beside')]
    const attachedIndex = views.findIndex((candidate) => candidate.name === attachment.name)
    const attachedView = attachedIndex === -1 ? undefined : views[attachedIndex]
    return attachedView?.type === 'state' ? [besideState(reading, attachedView, attachedIndex)] : none
  })
}

/**
 * 別の状態の見出しの行に添える状態。名前と値の組にする。値の中のものに、操作は添えない。
 * @param {Reading} reading
 * @param {StateView} view
 * @param {number} index describe の中の位置
 * @returns {ValueRequirement | FailureRequirement}
 */
function besideState(reading, view, index) {
  const { name, purpose } = view.text
  const read = valueOf(reading, view)
  if (!read.ok) return readFailure(view, index, read.error)
  const shape = unwrap(shapeOf(view.schema))
  return {
    type: 'value',
    id: `s${index}-value`,
    atom: view.name,
    label: name,
    purpose,
    shape,
    content: { form: 'pairs', pairs: [{ term: name, content: contentOf(shape, read.value, name) }] },
  }
}

/**
 * @param {Reading} reading
 * @param {StateView} view
 * @param {number} index describe の中の位置
 * @param {2 | 3} level 見出しの階層
 * @param {readonly (FormRequirement | ValueRequirement | FailureRequirement)[] | null} beside 見出しの行に置くもの
 * @returns {StateRequirement}
 */
function stateRequirement(reading, view, index, level, beside) {
  const { name, purpose } = view.text
  const facts = { type: /** @type {const} */ ('state'), id: `s${index}`, atom: view.name, key: view.name, name, purpose, level }
  if (view.external === undefined) return { ...facts, loading: reading.loading.has(view.name), beside, body: stateBody(reading, view, index) }
  const input = reading.inputs?.get(view.name) ?? {}
  const snapshot = snapshotOf(reading, view.name, input)
  return { ...facts, loading: snapshot.phase === 'loading', beside, body: stateBody(reading, view, index), reading: readingFacts(reading, view, view.external, index, input, snapshot) }
}

/** @type {Snapshot} 覚えの写しを読む口が無いとき（外から読む状態を持たない定義の組み立て）の、まだ読んでいない写し */
const UNREAD = Object.freeze({ phase: 'idle', stale: false, value: null, error: null, more: Object.freeze({}), next: Object.freeze({}), arrived: 0, revision: 0, refusal: null })

/** @param {Reading} reading @param {string} name 状態の名前 @param {unknown} input 引数 @returns {Snapshot} セッションの覚えの写し */
const snapshotOf = (reading, name, input) => reading.loaded?.(name, input) ?? UNREAD

/**
 * 先頭の手前に届いて、まだ出していない項目の数。届いた数（コアの覚え）と、もう出した数（組み立てる側の持ち物）の差。
 * @param {Reading} reading
 * @param {string} name 状態の名前
 * @param {Snapshot} snapshot
 * @returns {number} もう出した数が渡されていなければ 0（すぐ出す）
 */
function heldCount(reading, name, snapshot) {
  const shown = reading.shown?.get(name)
  // 初めから読み直すと、届いた数は、数え直される。もう出した数のほうが多いときは、溜めていない
  return shown === undefined ? 0 : Math.max(0, snapshot.arrived - shown)
}

/**
 * 状態の、いま見せる値。同期の read の状態は、読んだ値。外から読む状態は、セッションの覚え（読みには行かない）。
 * 外から読む状態が、まだ読めていない（読む前、最初の読みの途中）あいだは、値が無い。溜めた項目（先頭の手前に届いて、まだ出していない項目）は、外す。
 * @param {Reading} reading
 * @param {StateView} view
 * @returns {{ ok: true, value: unknown, settled: boolean } | { ok: false, error: ElementError }} settled は、読めた値か（空のときの文を出してよいか）
 */
function valueOf(reading, view) {
  if (view.external === undefined) {
    const read = reading.read(view.name)
    return read.ok ? { ...read, settled: true } : read
  }
  const snapshot = snapshotOf(reading, view.name, reading.inputs?.get(view.name) ?? {})
  if (snapshot.phase === 'refused' && snapshot.error !== null) return { ok: false, error: snapshot.error }
  const held = heldCount(reading, view.name, snapshot)
  const value = Array.isArray(snapshot.value) ? snapshot.value.slice(held) : snapshot.value
  return { ok: true, value, settled: snapshot.phase === 'loaded' }
}

/**
 * 状態を読めなかったことの失敗。作者の断りなら、種類と、添えたものを写す。
 * @param {StateView} view
 * @param {number} index describe の中の位置
 * @param {{ code: string, message: string }} error
 * @returns {FailureRequirement}
 */
const readFailure = (view, index, error) => ({ type: 'failure', id: `s${index}-failure`, atom: view.name, of: 'read', message: error.message, details: [], ...authoredRefusal(error) })

/**
 * @param {object} error コアが返した断り
 * @returns {{ refusal?: NonNullable<FailureRequirement['refusal']> }} 作者の断り（出どころの鍵を持つ断り）なら、種類と、出どころと、待つ秒数。ほかは空
 */
function authoredRefusal(error) {
  if (!('origin' in error)) return {}
  const authored = /** @type {ElementError} */ (error)
  return { refusal: { code: authored.code, origin: authored.origin ?? null, retryAfter: authored.retryAfter ?? null } }
}

/**
 * 外から読む状態の、読むこと。相と、読む口（引数の入力は、操作のフォームと同じ要件）を、セッションの覚えの写しから作る。
 * @param {Reading} reading
 * @param {StateView} view
 * @param {NonNullable<StateView['external']>} external
 * @param {number} index describe の中の位置
 * @param {Readonly<Record<string, unknown>>} input いま見ている引数
 * @param {Snapshot} snapshot
 * @returns {ReadingFacts}
 */
function readingFacts(reading, view, external, index, input, snapshot) {
  const fields = fieldsOf(external.input)
  const held = heldCount(reading, view.name, snapshot)
  return {
    phase: snapshot.phase,
    stale: snapshot.stale,
    auto: fields.every((candidate) => !candidate.required),
    form: readForm(reading, view, external, index, { toward: 'anew', input, page: {}, bound: false }, `s${index}-read`, view.name, fields.length === 0 ? 'beside' : 'block', snapshot),
    more: external.pages.map((toward) => {
      const edge = snapshot.next[toward] ?? null
      const has = snapshot.phase !== 'idle' && snapshot.value !== null && snapshot.more[toward] === true && edge !== null
      return {
        toward,
        form: has ? readForm(reading, view, external, index, { toward, input, page: { [toward]: edge }, bound: false }, `s${index}-${toward}`, `${view.name}:${toward}`, 'beside', snapshot) : null,
      }
    }),
    held: held === 0 ? null : {
      count: held,
      form: readForm(reading, view, external, index, { toward: 'held', input, page: {}, bound: false }, `s${index}-held`, `${view.name}:held`, 'beside', snapshot),
    },
  }
}

/**
 * 読む口の、実行の名前。作者の書いた表示名ではなく、アダプターの言葉（cli のヘルプの「続きを読む。この項目の手前／次から」に合わせた）。
 * ものの所に付けた読む口は、これを使わず、状態の表示名を、実行の名前にする（何を読むかが、名前で分かるように）。
 * @param {Reads['toward']} toward
 * @param {Snapshot} snapshot
 * @param {number} held 溜めた項目の数
 * @returns {string}
 */
function readWords(toward, snapshot, held) {
  if (toward === 'held') return `届いた ${held} 件を出す`
  if (toward === 'before') return '手前の続きを読む'
  if (toward === 'after') return '続きを読む'
  return snapshot.phase === 'idle' ? '読む' : '読み直す'
}

/**
 * 外から読む状態を読むフォーム。操作のフォームと同じ要件（引数の入力、実行、失敗）で、送信されたら、実行ではなく、読む。
 * @param {Reading} reading
 * @param {StateView} view
 * @param {NonNullable<StateView['external']>} external
 * @param {number} index describe の中の位置
 * @param {Reads} reads 何を読むか
 * @param {string} id
 * @param {string} key フォームの鍵
 * @param {Place} place
 * @param {Snapshot} snapshot その状態と引数の、覚えの写し
 * @param {ThingBinding | null} [binding] ものの所に付けるとき、そのもの
 * @returns {FormRequirement}
 */
function readForm(reading, view, external, index, reads, id, key, place, snapshot, binding = null) {
  const { name, purpose } = view.text
  const state = reading.forms.get(key) ?? IDLE
  // 初めから読むフォームだけが、引数の入力を持つ。ものの所に付けた読む口は、そのものを指す引数を、入力にしない
  const fields = reads.toward === 'anew' ? fieldsOf(external.input).filter((candidate) => candidate.key !== binding?.field) : []
  const refs = binding === null ? {} : { [binding.field]: binding.id }
  const busy = state.busy || (reads.toward === 'anew' && snapshot.phase === 'loading')
  const failed = state.element !== null && 'error' in state.element ? state.element.error : null
  const fieldNames = fields.map((candidate) => candidate.key)
  // 読める条件（when）の断りは、読みに行かずに、コアが確かめたもの。溜めた項目を出すだけの口は、読まないので、いつでも押せる
  const refusal = reads.toward === 'held' ? null : snapshot.refusal
  // ものの所に付けた読む口は、読めた値を、そのフォームの結果として出す（見分ける項目は、ものの中身にあるので、繰り返さない）
  // ものの中身に、もう出ている項目（ものの形が、その項目を持つとき。値は、覚えのものに替えてある）も、繰り返さない
  const shape = unwrap(shapeOf(view.schema))
  const rest = shape.kind === 'object' ? shape.fields.filter((candidate) => !candidate.itemKey && !(binding?.shown ?? []).includes(candidate.key)) : []
  const loaded = binding !== null && snapshot.phase === 'loaded' && !snapshot.stale && snapshot.value !== null && rest.length > 0
  return {
    type: 'form',
    id,
    atom: view.name,
    key,
    name,
    purpose,
    busy,
    emphasized: false,
    place,
    refs,
    yields: null,
    fields: fields.map((candidate) => ({
      ...fieldRequirement(
        reading,
        { name: view.name, refs: external.refs },
        candidate,
        `${id}-${candidate.key}`,
        state.issues.filter((issue) => issue.path[0] === candidate.key).map((issue) => [...issue.path.slice(1), issue.message].join(': ')),
        busy,
        place,
      ),
      prefilled: /** @type {const} */ (true),
    })),
    run: {
      type: 'run',
      id: `${id}-run`,
      atom: view.name,
      name: binding !== null ? name : readWords(reads.toward, snapshot, heldCount(reading, view.name, snapshot)),
      purpose,
      enabled: refusal === null,
      refusal: refusal === null ? null : refusalFacts(reading, refusal),
      busy,
      emphasized: false,
      place,
      describedBy: binding === null ? [] : [binding.describedBy],
      reads: reads.toward,
    },
    progress: null,
    result: !loaded ? null : {
      type: 'result', id: `${id}-result`, atom: view.name, name, last: true, show: 'value', href: null, fileName: null,
      content: pairsOf(rest, /** @type {Record<string, unknown>} */ (snapshot.value), null),
    },
    // 続きを読もうとして断られたとき（読めた分は、残っている）と、ものの所の読む口が断られたときは、その口のそばに出す。初めから読んで断られたことは、状態の中身に出る
    failure: failed === null || (reads.toward === 'anew' && binding === null) ? null : {
      type: 'failure',
      id: `${id}-failure`,
      atom: view.name,
      of: 'read',
      message: failed.message,
      details: state.issues.filter((issue) => !fieldNames.includes(String(issue.path[0]))).map((issue) => [...issue.path, issue.message].join(': ')),
      ...authoredRefusal(failed),
    },
    reads,
  }
}

/**
 * 状態の中身。値の中のもの（名前の付いた形）の所には、ものの操作のフォームが添う（contentOf）。
 * @param {Reading} reading
 * @param {StateView} view
 * @param {number} index describe の中の位置
 * @returns {ListRequirement | ValueRequirement | FailureRequirement}
 */
function stateBody(reading, view, index) {
  const { name } = view.text
  const shape = unwrap(shapeOf(view.schema))
  const read = valueOf(reading, view)
  if (!read.ok) return readFailure(view, index, read.error)
  const items = Array.isArray(read.value) ? /** @type {Record<string, unknown>[]} */ (read.value) : []
  // 値の中の場所の識別子は、状態の要件の id（s…）と別の頭（v…）にして、項目名が何であっても、ほかの要件の id と重ならないようにする
  const at = `v${index}`
  if (shape.kind !== 'list' || items.length === 0) {
    // 空のときの文は、読めて 0 件の一覧にだけ添える（読む前・読んでいる途中・断りのときは、添えない）
    const empty = shape.kind === 'list' && read.settled && view.empty !== undefined ? { empty: view.empty } : {}
    return {
      type: 'value', id: `s${index}-value`, atom: view.name, label: name, purpose: null, shape, content: contentOf(shape, read.value, name, { reading, atom: view.name, at }), ...empty,
    }
  }
  // 直前の操作の結果である項目を、見分けられるようにする
  const recent = new Set([...reading.listed.values()].filter((found) => found.state === view.name).map((found) => found.id))
  const { key } = view
  return {
    type: 'list',
    id: `s${index}-list`,
    atom: view.name,
    name,
    items: items.map((entry, itemIndex) => {
      const id = `s${index}-${itemIndex}`
      return {
        type: 'item',
        id,
        atom: view.name,
        // 見分ける項目のある一覧は、項目を key で見分ける。位置で見分けると、項目が消えたときに、ものの操作の、入力途中の値が、隣の項目のフォームへ移る
        key: key === null ? itemIndex : entry[key],
        current: key !== null && recent.has(entry[key]),
        content: {
          type: 'value',
          id: `${id}-value`,
          atom: view.name,
          label: name,
          purpose: null,
          shape: shape.item,
          content: contentOf(shape.item, entry, name, { reading, atom: view.name, at: `${at}-${itemIndex}` }),
        },
      }
    }),
  }
}

/**
 * 値を、形に合わせて読む。
 * @param {Shape} shape
 * @param {unknown} read project を通した値
 * @param {string} label この値そのものの表示名
 * @param {Spot | null} [spot] 値を読んでいる場所。渡すと、値の中のものを、操作と一緒に、ものの要件にする
 * @returns {Content}
 */
function contentOf(shape, read, label, spot = null) {
  if (read === null || read === undefined) return EMPTY
  /** @param {string} step @returns {Spot | null} 値の中の、1つ内側の場所 */
  const inside = (step) => (spot === null ? null : { ...spot, at: `${spot.at}-${step}` })
  switch (shape.kind) {
    case 'optional':
      return contentOf(shape.inner, read, label, spot)
    case 'object': {
      const record = rememberedOver(shape, /** @type {Record<string, unknown>} */ (read), spot)
      return withThings(shape, record, spot, pairsOf(shape.fields, record, spot))
    }
    case 'variant': {
      const record = /** @type {Record<string, unknown>} */ (read)
      const found = shape.cases.find((candidate) => candidate.value === record[shape.tag])
      if (found === undefined) return { form: 'plain', text: String(record[shape.tag]) }
      // どのパターンかを表示名で先に出し、見分ける項目そのものは繰り返さない
      const rest = found.shape.fields.filter((candidate) => candidate.key !== shape.tag)
      return withThings(shape, record, spot, { form: 'case', label: found.label, rest: rest.length === 0 ? null : pairsOf(rest, record, spot) })
    }
    case 'list': {
      const items = /** @type {unknown[]} */ (read)
      return items.length === 0 ? EMPTY : { form: 'list', items: items.map((entry, itemIndex) => contentOf(shape.item, entry, label, inside(String(itemIndex)))) }
    }
    case 'record': {
      const entries = Object.entries(read)
      return entries.length === 0
        ? EMPTY
        : { form: 'pairs', pairs: entries.map(([key, inner], entryIndex) => ({ term: key, content: contentOf(shape.value, inner, key, inside(String(entryIndex))) })) }
    }
    case 'choice':
      return { form: 'plain', text: shape.choices.find((choice) => choice.value === read)?.label ?? String(read) }
    case 'boolean':
      return { form: 'boolean', label, value: read === true }
    case 'richText':
      return { form: 'richText', parts: richTextParts(/** @type {{ text: string, images: Readonly<Record<string, string>> }} */ (read)) }
    case 'text': {
      // 絵の URL（項目の役が image）は、絵として読む。絵として出せない URL は、文字のまま
      const picture = shape.itemprop === 'image' ? pictureSource(String(read)) : null
      if (picture !== null) return { form: 'image', url: picture, alt: label }
      // 場所の URL（項目の役が url）は、場所として読む。開かせられない URL は、文字のまま
      const place = shape.itemprop === 'url' ? credentialFree(String(read), ['http:', 'https:']) : null
      if (place !== null) return { form: 'link', url: place, text: String(read) }
      // 時刻は、値のまま（ISO 8601 の文字）。時刻であることだけを添える
      return { form: shape.format === 'date-time' ? 'dateTime' : 'text', text: String(read) }
    }
    default:
      return { form: 'plain', text: String(read) }
  }
}

/**
 * ものの中身に出す値。このものの、別の形を読む状態が、覚えている項目は、覚えの値にする（一覧に入っていた値より、新しい。古くなった印が付いていても、手元の値よりは新しい）。
 * 語の一式・段 2: 済むと成り立つことで書き換わった覚えと、読み直した覚えが、ものの中身に出る。
 * @param {import('../core/shape.js').ObjectShape} shape
 * @param {Record<string, unknown>} record 一覧に入っていた値
 * @param {Spot | null} spot 値を読んでいる場所
 * @returns {Record<string, unknown>} 覚えている項目が無ければ、受け取った値、そのまま
 */
function rememberedOver(shape, record, spot) {
  const aspects = spot === null || shape.entity === undefined ? [] : spot.reading.aspects.get(shape.entity) ?? []
  const keyField = shape.fields.find((candidate) => candidate.itemKey)?.key
  if (spot === null || aspects.length === 0 || keyField === undefined) return record
  return aspects.reduce((merged, found) => {
    const { value } = snapshotOf(spot.reading, found.view.name, { [found.field]: String(record[keyField]) })
    if (typeof value !== 'object' || value === null) return merged
    const known = shape.fields.filter((candidate) => !candidate.itemKey && Object.hasOwn(value, candidate.key)).map((candidate) => [candidate.key, /** @type {Record<string, unknown>} */ (value)[candidate.key]])
    return known.length === 0 ? merged : { ...merged, ...Object.fromEntries(known) }
  }, record)
}

/**
 * @param {readonly Field[]} fields
 * @param {Record<string, unknown>} record
 * @param {Spot | null} spot 値を読んでいる場所
 * @returns {Content}
 */
function pairsOf(fields, record, spot) {
  return {
    form: 'pairs',
    pairs: fields.map((candidate) => {
      const label = candidate.shape.label ?? candidate.key
      const { itemprop, valueText, shortValueText, tone, extensions } = candidate.shape
      const value = record[candidate.key]
      return {
        term: label,
        content: contentOf(candidate.shape, value, label, spot === null ? null : { ...spot, at: `${spot.at}-${candidate.key}` }),
        // 宣言に書いた項目だけが持つ（書いていない項目の組は、前と同じ鍵だけ）
        ...(itemprop === undefined ? {} : { itemprop }),
        ...(valueText === undefined || value === null || value === undefined ? {} : { valueText: filledValueText(valueText, value) }),
        ...(shortValueText === undefined || value === null || value === undefined ? {} : { shortValueText: filledValueText(shortValueText, value) }),
        ...(tone === undefined ? {} : { tone }),
        ...(extensions === undefined ? {} : { extensions }),
      }
    }),
  }
}

/**
 * 読んだ値が、もの（名前の付いた形）で、そのものの操作があれば、中身と操作のフォームを、ものの要件にする。無ければ、読んだ中身を、そのまま返す。
 * 同じものが、いくつの状態に出ていても、出ている所すべてに、同じ操作が付く。
 * @param {import('../core/shape.js').ObjectShape | import('../core/shape.js').VariantShape} shape
 * @param {Record<string, unknown>} record
 * @param {Spot | null} spot 値を読んでいる場所。null なら、操作を添えない
 * @param {Content} content 読んだ中身
 * @returns {Content}
 */
function withThings(shape, record, spot, content) {
  if (spot === null || shape.entity === undefined) return content
  const { reading } = spot
  const things = reading.things.get(shape.entity) ?? []
  const aspects = reading.aspects.get(shape.entity) ?? []
  const called = reading.nameOf?.(shape.entity, record) ?? null
  if (things.length === 0 && aspects.length === 0 && called === null) return content
  const fields = shape.kind === 'object' ? shape.fields : shape.cases.find((candidate) => candidate.value === record[shape.tag])?.shape.fields ?? []
  const key = String(record[fields.find((candidate) => candidate.itemKey)?.key ?? ''])
  // この種類には無い操作（条件が、種類を分ける項目についてのもので、このものの種類に合わない）は、押せない操作としても出さない。
  // いまの値の出どころ（x-current）を宣言した入力を持つ操作は、その項目を持たない形の所には、付けない（変える値が、そこに出ていない。その項目を持つ形の所にだけ、付く）
  const carried = (/** @type {ThingOperation} */ found) => found.operation.fields.every((candidate) => candidate.shape.current === undefined || fields.some((own) => own.key === candidate.shape.current))
  const offered = (shape.kind === 'variant' ? things.filter((found) => ofThisKind(found, shape.tag, record[shape.tag])) : things).filter(carried)
  const actions = offered.map((found) => formRequirement(reading, found.operation, { field: found.field, id: key, describedBy: spot.at, name: called, values: record }, false, 'thing'))
  const exclusive = exclusiveOf(reading, shape.entity, fields, actions)
  // 入力のいまの値の出どころ（x-current）になった項目には、印を付ける（入力が値を言うので、部品は、事実として重ねて出さなくてよい）
  const edited = new Set(offered.flatMap((found) => found.operation.fields.flatMap((candidate) => candidate.shape.current ?? [])))
  const told = content.form !== 'pairs' || shape.kind !== 'object' || edited.size === 0 ? content
    : { ...content, pairs: content.pairs.map((pair, index) => (edited.has(shape.fields[index].key) ? { ...pair, edited: /** @type {const} */ (true) } : pair)) }
  return {
    form: 'thing',
    thing: {
      type: 'thing',
      id: spot.at,
      atom: spot.atom,
      entity: shape.entity,
      key,
      content: told,
      actions,
      ...(exclusive.length === 0 ? {} : { exclusive }),
      // 呼び名を宣言したものだけが、呼び名と、種類の表示名（その形の title）を持つ
      ...(called === null ? {} : { name: called, kind: shape.label }),
      // このものの、別の形を読む状態の、読む口。読めた値は、そのフォームの結果に出る
      ...(aspects.length === 0 ? {} : {
        aspects: aspects.flatMap((found) => {
          const { external } = found.view
          if (external === undefined) return []
          const input = { [found.field]: key }
          const id = `s${found.index}-${spot.at}`
          return [readForm(reading, found.view, external, found.index, { toward: 'anew', input, page: {}, bound: true }, id, `${found.view.name}:${key}`, 'thing',
            snapshotOf(reading, found.view.name, input), { field: found.field, id: key, describedBy: spot.at, shown: fields.map((candidate) => candidate.key) })]
        }),
      }),
    },
  }
}

/**
 * @param {ThingOperation} found ものの操作
 * @param {string} tag 種類を分ける項目の名前
 * @param {unknown} kind このものの、種類を分ける項目の値
 * @returns {boolean} その操作の、そのものを指す入力の条件が、種類を分ける項目について、この種類を許すか（その項目についての条件が無ければ、真）
 */
function ofThisKind(found, tag, kind) {
  const { condition } = found.operation.view.refs[found.field]
  if (condition === undefined) return true
  return narrowingsOf(condition).every((narrowing) => {
    if (!('key' in narrowing) || narrowing.key !== tag) return true
    if (narrowing.kind === 'equals') return narrowing.value === kind
    return narrowing.kind !== 'oneOf' || narrowing.values.includes(kind)
  })
}

/**
 * ものの操作のうち、同じ事実についての、排他な操作の組に、いまの側を添える。組は、コアが表現から導いたもの。
 * いまの側は、組の操作のうち、その事実についての条件に合わなくて断られるもの（と、もう済んでいると断られるもの）を除いて、ちょうど1つ残った操作。
 * 2つ以上残るあいだ（まだ読んでいない。ほかの理由で、条件を確かめる前に断られた）は、事実が、まだ分からないので、いまの側を決めない。
 * @param {Reading} reading
 * @param {string} entity ものの名前
 * @param {readonly Field[]} fields ものの項目（表示名を読む）
 * @param {readonly FormRequirement[]} actions このものの操作のフォーム
 * @returns {ExclusiveSet[]} このものの操作が、2つ以上入っている組だけ
 */
function exclusiveOf(reading, entity, fields, actions) {
  return reading.exclusive.flatMap((set) => {
    const members = set.entity !== entity ? [] : actions.filter((action) => set.members.some((member) => member.operation === action.atom))
    if (members.length < 2) return []
    /** @param {FormRequirement} action @returns {boolean} その事実についての条件に合わなくて、いまは実行できないか */
    const away = ({ run: { refusal } }) => refusal !== null
      && (refusal.code === ALREADY_DONE || refusal.unmet.some((unmet) => 'narrowing' in unmet && 'key' in unmet.narrowing && unmet.narrowing.key === set.key))
    const label = entityFields(reading.views.flatMap((view) => (view.type === 'state' ? [shapeOf(view.schema)] : [])), entity).find((field) => field.key === set.key)?.shape.label
      ?? fields.find((field) => field.key === set.key)?.shape.label ?? set.key
    const here = members.filter((action) => !away(action))
    return [{ key: set.key, label, members: members.map((action) => action.atom), current: here.length === 1 ? here[0].atom : null, undetermined: here.length > 1 }]
  })
}

/** もう済んでいる断りの種類（コアの code） */
const ALREADY_DONE = 'already_done'

/**
 * 文章の中の :name: を画像にする。画像にするのは、対応が認証情報を含まない https: の URL のときだけで、ほかは文字のまま残す。
 * SAFETY: 文章は第三者由来でありうる。ここは文字列のまま返し、部品は文字として置く（HTML として解釈させない）
 * @param {{ text: string, images: Readonly<Record<string, string>> }} rich
 * @returns {(string | { image: string, alt: string })[]} 文字と画像の並び
 */
function richTextParts({ text, images }) {
  const shortcode = /:([^:\s]+):/g
  /** @type {(string | { image: string, alt: string })[]} */
  const parts = []
  let rest = 0
  for (let match = shortcode.exec(text); match !== null; match = shortcode.exec(text)) {
    const source = Object.hasOwn(images, match[1]) ? credentialFreeHttps(images[match[1]]) : null
    if (source === null) {
      // 閉じの : が、次の :name: の開きかもしれないので、そこから探し直す
      shortcode.lastIndex -= 1
      continue
    }
    parts.push(text.slice(rest, match.index), { image: source, alt: match[0] })
    rest = shortcode.lastIndex
  }
  parts.push(text.slice(rest))
  return parts
}

/**
 * @param {string} candidate 画像の URL として渡された文字列
 * @returns {string | null} 認証情報を含まない https: の URL なら、その正規の表記。ほかは null
 */
const credentialFreeHttps = (candidate) => credentialFree(candidate, ['https:'])

/**
 * @param {string} candidate URL として渡された文字列
 * @param {readonly string[]} protocols 通す種類（`https:` の形）
 * @returns {string | null} 認証情報を含まない、その種類の URL なら、その正規の表記。ほかは null
 */
function credentialFree(candidate, protocols) {
  if (!URL.canParse(candidate)) return null
  const url = new URL(candidate)
  return protocols.includes(url.protocol) && url.username === '' && url.password === '' ? url.href : null
}

/**
 * @param {string} candidate 絵の URL として渡された文字列
 * @returns {string | null} 認証情報を含まない https: の URL か、絵そのものを持つ data: の URL（通信しない）なら、その表記。ほかは null
 */
const pictureSource = (candidate) => (/^data:image\/[a-z0-9.+-]+[;,]/i.test(candidate) ? candidate : credentialFreeHttps(candidate))

/**
 * 操作を、フォームの要件にする。
 * @param {Reading} reading
 * @param {Operation} operation
 * @param {ThingBinding | null} binding ものの操作として描くとき、そのもの
 * @param {boolean} emphasized 強調する主な操作か
 * @param {Place} place
 * @returns {FormRequirement}
 */
function formRequirement(reading, operation, binding, emphasized, place) {
  const { view, index } = operation
  const { name, purpose } = view.text
  const key = binding === null ? view.name : `${view.name}:${binding.id}`
  const state = reading.forms.get(key) ?? IDLE
  const refs = binding === null ? {} : { [binding.field]: binding.id }
  const fields = operation.fields.filter((candidate) => candidate.key !== binding?.field)
  // 押せるかは、コアに聞く（指すものの条件も、コアが確かめる）。can には、ものを指す入力をすべて渡す決まりなので、ものを入力部品で選ぶ操作は、
  // 選ぶ入力に、いま指せるものの1つ目を仮に入れて聞く（必須の入力に、指せるものが1つも無ければ、押せない）
  const chosen = fields.filter((candidate) => Object.hasOwn(view.refs, candidate.key))
  const pointed = {
    ...refs,
    ...Object.fromEntries(chosen.filter((candidate) => candidate.required)
      .map((candidate) => [candidate.key, view.refs[candidate.key].many ? [] : pointableOf(reading, view.name, candidate.key)[0]])),
  }
  const enabled = reading.can(view.name, pointed)
  const id = binding === null ? `o${index}` : `o${index}-${binding.describedBy}`
  const fieldNames = fields.map((candidate) => candidate.key)
  const orphanIssues = state.issues.filter((issue) => !fieldNames.includes(String(issue.path[0])))
  const element = state.element
  const failed = element !== null && 'error' in element ? element.error : null
  // 結果が、いま画面の一覧の項目として見えているあいだは、結果も途中の経過も、ここには重ねない
  const listed = reading.listed.has(key)
  const progressing = element !== null && !element.last && operation.yields !== null && !listed
  return {
    type: 'form',
    id,
    atom: view.name,
    key,
    name,
    purpose,
    busy: state.busy,
    emphasized,
    place,
    refs,
    yields: operation.yields,
    ...(view.weight === undefined ? {} : { weight: view.weight }),
    ...(view.confirm === undefined ? {} : { confirm: { asking: state.asking ?? null } }),
    ...doneOf(view.text.done, binding),
    fields: fields.map((candidate) => fieldRequirement(
      reading,
      view,
      candidate,
      `${id}-${candidate.key}`,
      state.issues.filter((issue) => issue.path[0] === candidate.key).map((issue) => [...issue.path.slice(1), issue.message].join(': ')),
      state.busy,
      place,
      binding?.values,
    )),
    // ものの操作は、どのもののものかを、ものの中身で説明する
    run: {
      type: 'run',
      id: `${id}-run`,
      atom: view.name,
      name,
      purpose,
      enabled,
      // 押せない理由は、押せるかと同じ入力で、コアに聞く
      refusal: enabled ? null : runRefusal(reading, view.name, pointed),
      busy: state.busy,
      emphasized,
      place,
      // ほかの所で始められた操作は、指したものが、この面に出ていないので、説明として指すものが無い
      describedBy: binding === null || place === 'apart' ? [] : [binding.describedBy],
      ...undeterminedOf(reading, view.name, pointed, enabled),
      ...(view.weight === undefined ? {} : { weight: view.weight }),
      ...(view.text.shortName === undefined ? {} : { shortName: view.text.shortName }),
      ...(view.extensions === undefined ? {} : { extensions: view.extensions }),
    },
    progress: progressing ? resultRequirement(reading, operation, state, false, `${id}-progress`) : null,
    result: element !== null && element.last && failed === null ? resultRequirement(reading, operation, state, listed, `${id}-result`) : null,
    failure: failed === null ? null : {
      type: 'failure',
      id: `${id}-failure`,
      atom: view.name,
      of: 'run',
      message: failed.message,
      details: orphanIssues.map((issue) => [...issue.path, issue.message].join(': ')),
      ...authoredRefusal(failed),
    },
  }
}

/**
 * 済んだことを知らせる文の、ものを指す入力の名前（{…}）に、指したものの呼び名を入れる。
 * @param {string | undefined} written 宣言の文（present の done）
 * @param {ThingBinding | null} binding ものの操作として描くとき、そのもの
 * @returns {{ done?: string }} 宣言に無いときと、呼び名の分からない入力が残るとき（入力部品で選ぶもの、呼び名を宣言していないもの）は、鍵ごと無い（部品は、自分の既定の文を出す）
 */
function doneOf(written, binding) {
  if (written === undefined) return {}
  let unfilled = false
  const done = written.replace(/\{([^{}]*)\}/g, (place, field) => {
    if (binding !== null && binding.field === field && typeof binding.name === 'string') return binding.name
    unfilled = true
    return place
  })
  return unfilled ? {} : { done }
}

/**
 * 指したものの条件のうち、まだ読んでいない項目についてのものを、確かめるために読む状態と引数。コアに聞いた答えを、写す。
 * @param {Reading} reading
 * @param {string} operationName
 * @param {Readonly<Record<string, string | readonly string[] | undefined>>} refs can に渡したものと同じ
 * @param {boolean} enabled コアが、いま実行できると答えたか
 * @returns {{ undetermined?: readonly Wanted[] }} 1つも無ければ、鍵ごと無い
 */
function undeterminedOf(reading, operationName, refs, enabled) {
  const wanted = enabled ? reading.undetermined?.(operationName, refs) ?? [] : []
  return wanted.length === 0 ? {} : { undetermined: wanted }
}

/**
 * 押せない理由の事実。コアに聞いた断りを、写す。先に済ませる操作には、表示名を添える（コアは、この呼び出し元に見えている操作だけを返す）。
 * @param {Reading} reading
 * @param {string} operationName
 * @param {Readonly<Record<string, string | readonly string[] | undefined>>} refs can に渡したものと同じ
 * @returns {RunRefusal | null} コアが、断りは無いと答えたら null
 */
function runRefusal(reading, operationName, refs) {
  const refused = reading.refusal(operationName, refs)
  if (refused === null) return null
  return refusalFacts(reading, refused)
}

/**
 * コアが答えた断りを、押せない理由の事実にする。操作の実行と、外から読む状態の読む口が使う。
 * @param {Reading} reading
 * @param {ElementError} refused いま実行する（読む）と返る断り
 * @returns {RunRefusal}
 */
function refusalFacts(reading, refused) {
  return {
    code: refused.code,
    message: refused.message,
    first: (refused[FIRST] ?? []).map((atom) => ({ atom, name: reading.views.find((view) => view.name === atom)?.text.name ?? atom })),
    // 入力の検証は聞いていないので、issues にあるのは、合わなかった条件だけ（読める条件の断りには、無い）
    unmet: (refused.issues ?? []).flatMap((issue) => ('narrowing' in issue || 'check' in issue ? [issue] : [])),
  }
}

/**
 * @param {Reading} reading
 * @param {string} operationName
 * @param {string} fieldName ものを指す入力の名前
 * @returns {string[]} その入力が、いま指せるものの見分ける値。コアに聞いたもの
 */
function pointableOf(reading, operationName, fieldName) {
  const key = `${operationName}:${fieldName}`
  const known = reading.pointable.get(key)
  if (known !== undefined) return known
  const asked = reading.candidates(operationName, fieldName)
  reading.pointable.set(key, asked)
  return asked
}

/**
 * 入力のしかたを、形から決める。
 * @param {Reading} reading
 * @param {{ name: string, refs: Readonly<Record<string, import('../core/app.js').EntityRefView>> }} view 操作（か、外から読む状態）の名前と、その入力の、ものを指す項目
 * @param {Field} declared
 * @param {string} id
 * @param {readonly string[]} messages この項目の不正
 * @param {boolean} busy このフォームが、実行の途中か
 * @param {Place} place
 * @param {Readonly<Record<string, unknown>>} [values] ものの所のフォームの、そのものの、いまの値（いまの値の出どころを宣言した入力が、読む）
 * @returns {FieldRequirement}
 */
function fieldRequirement(reading, view, declared, id, messages, busy, place, values) {
  const shape = unwrap(declared.shape)
  const reference = Object.hasOwn(view.refs, declared.key) ? view.refs[declared.key] : null
  // いまの値の出どころ（x-current）を宣言した入力は、指したものの、その項目の、いまの値から始まる（そのものが、その項目を、値つきで持つときだけ）
  const from = declared.shape.current
  const held = from !== undefined && values !== undefined && Object.hasOwn(values, from) && values[from] !== null && values[from] !== undefined ? { value: values[from] } : null
  // 既定の値（スキーマの default）。既定の値が null のときは、空の入力と同じなので、無いものとして扱う
  const preset = held ?? (Object.hasOwn(declared.shape, 'default') && declared.shape.default !== null ? { value: declared.shape.default } : null)
  /** @returns {string | null} 既定の値の、文字での書き方（parseText が、元の値に戻せる書き方） */
  const presetText = () => (preset === null ? null : typeof preset.value === 'string' ? preset.value : JSON.stringify(preset.value))
  /** @returns {Control} */
  const control = () => {
    if (reference !== null) {
      // ものを指す入力は、コアが答えた、いま指せるもの（見えていて、その入力の条件に合うもの）から選ぶ。条件は、ここでは確かめない。
      // 同じものが2つの状態に出ていても、選択肢は1つ。複数のものを指す入力は、いくつでも選べる
      const initial = preset === null ? [] : (Array.isArray(preset.value) ? preset.value : [preset.value]).filter((one) => typeof one === 'string')
      const options = pointableOf(reading, view.name, declared.key)
      return { form: 'reference', many: reference.many, options, initial, ...namesOf(reading, reference.entity, options) }
    }
    if (shape.kind === 'choice') {
      // 見せるのは表示名、value は元の値の文字列表記（実行のときに parseText で元の値へ戻す）
      return {
        form: 'choice',
        optional: declared.shape.kind === 'optional',
        choices: shape.choices.map((choice) => ({ value: String(choice.value), label: choice.label })),
        initial: preset === null ? null : String(preset.value),
      }
    }
    if (shape.kind === 'boolean') return { form: 'boolean', initial: preset?.value === true }
    // 文字の長さは、文字列の入力だけが持つ。JSON として受ける形と、数は、持たない
    const lengths = shape.kind === 'text' ? { minLength: shape.minLength, maxLength: shape.maxLength } : { minLength: null, maxLength: null }
    if (shape.kind === 'text' ? shape.multiline : JSON_KINDS.includes(shape.kind)) return { form: 'multiline', ...lengths, initial: presetText() }
    if (shape.kind === 'integer' || shape.kind === 'number') return { form: 'line', input: shape.kind, min: shape.min, max: shape.max, ...lengths, pattern: null, initial: presetText(), ...(shape.step === undefined ? {} : { step: shape.step }), ...(held === null ? {} : { current: true }) }
    const pattern = shape.kind === 'text' ? shape.pattern : null
    // 秘密の入力は、既定の値を、入力欄に入れない（画面に出さない）
    if (shape.kind === 'text' && shape.secret) return { form: 'line', input: 'secret', min: null, max: null, ...lengths, pattern, initial: null }
    if (shape.kind === 'text' && shape.format === 'uri') return { form: 'line', input: 'uri', min: null, max: null, ...lengths, pattern, initial: presetText() }
    return { form: 'line', input: 'text', min: null, max: null, ...lengths, pattern, initial: presetText() }
  }
  return {
    type: 'field',
    id,
    atom: view.name,
    key: declared.key,
    label: declared.shape.label ?? declared.key,
    description: declared.shape.description ?? null,
    shape: declared.shape,
    required: declared.required,
    control: control(),
    // ファイルとして渡せるのは、contentMediaType のある文字列。項目名は : を含まないので、ほかの項目と重ならない
    fileKey: shape.kind === 'text' && shape.mediaType !== null ? `${declared.key}:file` : null,
    messages,
    busy,
    place,
  }
}

/**
 * ものを選ぶ入力の選択肢の、呼び名。コアが文字にしたものを、見分ける値から引けるようにする。
 * @param {Reading} reading
 * @param {string} entityName ものの名前
 * @param {readonly string[]} options いま指せるものの、見分ける値
 * @returns {{ names?: Readonly<Record<string, string>> }} 呼び名が1つも無ければ、鍵ごと無い
 */
function namesOf(reading, entityName, options) {
  const { nameOf } = reading
  if (nameOf === undefined || options.length === 0) return {}
  /** @type {Record<string, string>} */
  const names = {}
  for (const holder of holdersOf(reading.views, entityName)) {
    const view = reading.views.find((candidate) => candidate.name === holder.state)
    if (view?.type !== 'state') continue
    const read = valueOf(reading, view)
    if (!read.ok) continue
    for (const instance of instancesOf(shapeOf(view.schema), read.value, entityName)) {
      const id = String(instance[holder.key])
      if (!options.includes(id) || Object.hasOwn(names, id)) continue
      const called = nameOf(entityName, instance)
      if (called !== null) names[id] = called
    }
  }
  return Object.keys(names).length === 0 ? {} : { names }
}

/**
 * 直近の要素を、結果の要件にする。
 * @param {Reading} reading
 * @param {Operation} operation
 * @param {FormState} state element が値を持つ（失敗でない）こと。値を返さない操作では、最後の要素であること
 * @param {boolean} listed 結果が、いま画面の一覧の項目として見えているか。見えていれば、値を返さない操作と同じ、済んだ印だけにする
 * @param {string} id
 * @returns {ResultRequirement}
 */
function resultRequirement(reading, operation, state, listed, id) {
  const { name } = operation.view.text
  const facts = { type: /** @type {const} */ ('result'), id, atom: operation.view.name, name, last: state.element?.last ?? true }
  if (operation.yields === null || listed) return { ...facts, show: 'done', href: null, fileName: null, content: null }
  if (state.downloadUrl !== null) {
    return { ...facts, show: 'download', href: state.downloadUrl, fileName: `${reading.appName}-${operation.view.name}.txt`, content: null }
  }
  const read = state.element !== null && 'value' in state.element ? state.element.value : null
  return { ...facts, show: 'value', href: null, fileName: null, content: contentOf(operation.yields, read, name) }
}

/**
 * 直近の結果が、いま画面の一覧の項目として見えているフォームを集める。次のすべてが成り立つフォーム。
 * - 直近の要素が、値（失敗でない。途中の要素も含む）
 * - その操作の結果が、一覧の項目（コアの describe の操作の表現が、一覧の名前を返す。この呼び出し元に見えない一覧なら、コアが null にしている）か、もの（か、その並び）
 * - その一覧（ものなら、そのものを含む状態）が、いま画面に描かれている（畳まれた区画の中に無い）
 * - 結果と同じ key の値を持つ項目が、いま、その一覧にある（消した項目、別の人の項目は、無い）。ものなら、結果のものが、すべて、1つの状態の中に見えている
 * @param {Facts} facts
 * @returns {Map<string, ListedResult>} フォームの鍵から、その項目へ
 */
function listedResults({ views, zones, read, forms, isOpen }) {
  // 畳まれている区画の中の原子の名前
  const folded = new Set((zones ?? []).filter((placed) => placed.name !== null && !isOpen(zoneKey(placed)))
    .flatMap((placed) => placed.items.flatMap((placement) => [placement.name, ...placement.attached.map((attachment) => attachment.name)])))
  /** @type {Map<string, ListedResult>} */
  const listed = new Map()
  for (const [formKey, { element }] of forms) {
    // フォームの鍵は、操作の名前か「操作の名前:ものの見分ける値」。操作の名前は : を含まない
    const view = views.find((candidate) => candidate.name === formKey.split(':', 1)[0])
    const listName = view?.type === 'operation' ? view[ITEM_OF] : null
    const listView = views.find((candidate) => candidate.name === listName)
    const yielded = element !== null && 'value' in element ? element.value : null
    const yieldedThing = view?.type === 'operation' && listName === null ? resultOf(view) : null
    if (yieldedThing !== null && typeof yielded === 'object' && yielded !== null) {
      // 結果が、もの（か、その並び）のとき: 結果のものが、すべて、いま描かれている1つの状態の中に見えていれば、重ねて描かない
      const wanted = (Array.isArray(yielded) ? yielded : [yielded]).map((one) => /** @type {Record<string, unknown>} */ (one)[yieldedThing.key])
      const holder = holdersOf(views, yieldedThing.entity).find((candidate) => {
        const holderView = views.find((other) => other.name === candidate.state)
        const held = read(candidate.state)
        if (folded.has(candidate.state) || holderView?.type !== 'state' || !held.ok) return false
        const seen = instancesOf(shapeOf(holderView.schema), held.value, yieldedThing.entity).map((instance) => instance[candidate.key])
        return wanted.length > 0 && wanted.every((id) => seen.includes(id))
      })
      if (holder !== undefined) listed.set(formKey, { state: holder.state, id: wanted[0] })
      continue
    }
    if (typeof yielded !== 'object' || yielded === null || listView?.type !== 'state' || listView.key === null || folded.has(listView.name)) continue
    const { key } = listView
    const id = /** @type {Record<string, unknown>} */ (yielded)[key]
    const current = read(listView.name)
    const items = current.ok && Array.isArray(current.value) ? /** @type {Record<string, unknown>[]} */ (current.value) : []
    if (items.some((entry) => entry[key] === id)) listed.set(formKey, { state: listView.name, id })
  }
  return listed
}

/**
 * 読み込みの途中の状態を集める。この画面から実行されて、まだ終わっていない操作が、読み直すと宣言した状態。
 * 数えるのは、ものを指す入力を持たない操作だけ。ものを指す操作（ものの所のフォームも、ものを入力で選ぶフォームも）が読み直す状態は、数えない
 * （状態ぜんぶを途中とするか、指したものだけを途中とするかを、決めていないため）。
 * どの状態を読み直すかは、コアに聞く（rereadNames）。
 * @param {Facts} facts
 * @returns {Set<string>} 状態の名前
 */
function loadingStates({ views, forms }) {
  /** @type {Set<string>} */
  const loading = new Set()
  for (const [formKey, { busy }] of forms) {
    // ものを指す入力を持たない操作のフォームの鍵は、操作の名前そのもの
    const view = busy ? views.find((candidate) => candidate.name === formKey) : undefined
    if (view?.type !== 'operation' || Object.keys(view.refs).length > 0) continue
    for (const name of rereadNames(view)) loading.add(name)
  }
  return loading
}

/**
 * @param {OperationView} view
 * @returns {Field[]} 入力の項目。入力の無い操作は空
 */
const inputFieldsOf = (view) => fieldsOf(view.input)

/**
 * @param {import('../core/standard.js').JsonSchema | null} input 入力全体の JSON Schema（操作の入力か、外から読む状態の引数）
 * @returns {Field[]} 入力の項目。入力が無ければ空
 */
function fieldsOf(input) {
  if (input === null) return []
  const shape = shapeOf(input)
  // 入力の JSON Schema が項目の決まった object であることは、コアが確かめている
  return shape.kind === 'object' ? shape.fields : []
}
