/**
 * 部品の約束のうち、コードで公開するもの。レンダラー（dom アダプター）と、部品（カスタム要素）のあいだの約束は、カスタム要素の境界だけ。
 * 部品を作る人が読み込んでよいのは、このファイルだけ（文書は PART-CONTRACT.md）。部品の作り方（Lit で書くか、素の DOM で書くか）は、約束に入らない。
 *
 * このファイルは、ほかのどのファイルも読み込まない（lit も、レンダラーの内部も）。部品を別に束ねて、同じ中身が重ねて入っても困らないよう、
 * 持つのは、文字列の定数と、型と、状態を持たない関数2つ（押せない理由を文にする refusalLines と、断りの出どころを文にする originLines。重ねて入っても、同じ文を返すだけ）。
 *
 * 約束（部品の要素から見たもの）
 * - プロパティ requirement: レンダラーが、描き直しのたびに入れる。ただのデータ（種類ごとの形は、下の型）
 * - プロパティ draw: レンダラーが、要素を作ったときに1度だけ入れる関数。子の要件を渡すと、その子の部品の要素（DOM の要素）が返る。
 *   同じ鍵（key、無ければ id）の子は、描き直しても、同じ要素。部品は、返った要素を、好きな所に置く
 * - 出来事: 部品は、送信（SUBMITTED）と、開閉の求め（TOGGLED）と、確かめの答え（ANSWERED）を、DOM の CustomEvent で返す（bubbles と composed を真にする）
 * - 値: 入力の部品は、項目名を name に持つ、フォームの値として加わる。レンダラーは、SUBMITTED で受け取った form 要素の FormData から読む
 * - 描き終わり: 部品の要素が updateComplete（Promise）を持てば、レンダラーは待つ。持たなければ、要件を入れた時点で描き終わったものとして扱う
 *
 * NOTE: 名前（requirement・draw・SUBMITTED・TOGGLED）は、すべて仮。updateComplete は、Lit の要素が持つものと同じ名前
 */

/**
 * @typedef {import('./dom.requirement.js').Requirement} Requirement
 * @typedef {import('./dom.requirement.js').RequirementType} RequirementType
 * @typedef {import('./dom.requirement.js').SurfaceRequirement} SurfaceRequirement
 * @typedef {import('./dom.requirement.js').ZoneRequirement} ZoneRequirement
 * @typedef {import('./dom.requirement.js').StateRequirement} StateRequirement
 * @typedef {import('./dom.requirement.js').ListRequirement} ListRequirement
 * @typedef {import('./dom.requirement.js').ItemRequirement} ItemRequirement
 * @typedef {import('./dom.requirement.js').ThingRequirement} ThingRequirement
 * @typedef {import('./dom.requirement.js').ValueRequirement} ValueRequirement
 * @typedef {import('./dom.requirement.js').FormRequirement} FormRequirement
 * @typedef {import('./dom.requirement.js').FieldRequirement} FieldRequirement
 * @typedef {import('./dom.requirement.js').RunRequirement} RunRequirement
 * @typedef {import('./dom.requirement.js').RunRefusal} RunRefusal
 * @typedef {import('./dom.requirement.js').ResultRequirement} ResultRequirement
 * @typedef {import('./dom.requirement.js').FailureRequirement} FailureRequirement
 * @typedef {import('./dom.requirement.js').Content} Content
 * @typedef {import('./dom.requirement.js').Control} Control
 */

/**
 * @template {RequirementType} TType
 * @typedef {import('./dom.requirement.js').RequirementOf<TType>} RequirementOf その種類の要件
 */

/**
 * @typedef {(requirement: Requirement) => HTMLElement} Draw
 *   子の要件から、その子の部品の要素を受け取る関数。渡せるのは、いま受け取っている要件の中の要件（子・見出しの行・中身の中のもの、など）。
 *   同じ要件を何度渡しても、同じ要素が返る。返った要素には、レンダラーが、もう要件を入れてある
 */

/**
 * @template {Requirement} [TRequirement=Requirement]
 * @typedef {HTMLElement & { requirement: TRequirement | null, draw: Draw | null, updateComplete?: Promise<unknown> }} PartElement
 *   部品の要素。requirement と draw は、レンダラーが入れる（入れる前は null か、未定義）。updateComplete は、部品が持ちたければ持つ
 */

/**
 * @typedef {{ requirement: FormRequirement, form: HTMLFormElement, judgedBySchema?: boolean }} Submitted
 *   SUBMITTED の detail。requirement は、送信されたときの、フォームの要件。form は、入力の値を FormData で読める、本物の form 要素。
 *   judgedBySchema が真なら、数の入力の、数として読めないもの（空・整数の欄の小数）も、そのままスキーマの確かめに渡す（不正の文が、作者のスキーマの文になる）。
 *   省くと、読み取りの文（「整数を十進表記で渡します」など）で、実行の前に断る
 * @typedef {{ key: string }} Toggled TOGGLED の detail。key は、区画の要件の key
 * @typedef {{ requirement: FormRequirement, confirmed: boolean }} Answered
 *   ANSWERED の detail。requirement は、問うていた、フォームの要件。confirmed は、利用者が、実行すると答えたか
 */

/** フォームの送信。フォームの部品が返す。detail は Submitted */
export const SUBMITTED = 'interactive-ui-submitted'

/**
 * 押せない理由（実行の要件の refusal）を、文にする。部品が、説明や title に出すときに使う（部品ごとに、別の文を作らないため）。
 * 1行目は、コアの文言のまま（実行したときの断りと同じ文）。先に済ませる操作があれば、2行目に、表示名を並べる
 * （言い方は、cli のヘルプの「先に実行するコマンド: …」に合わせた。cli はコマンドの名前、ここは表示名）。
 * @param {RunRefusal} refusal
 * @returns {string[]} 1行ずつ
 */
export const refusalLines = ({ message, first }) => [message, ...(first.length === 0 ? [] : [`先に実行する操作: ${first.map((found) => found.name).join('、')}`])]

/**
 * 作者の断り（失敗の要件の refusal）の、出どころと、待つ秒数を、文にする。部品が、失敗の文言に添えるときに使う
 * （言い方は、cli の「出どころ: …（id …）」「待つ秒数: …」に合わせた）。
 * @param {NonNullable<FailureRequirement['refusal']>} refusal
 * @returns {string[]} 1行ずつ。出どころも、待つ秒数も無ければ、空
 */
export const originLines = ({ origin, retryAfter }) => [
  ...(origin === null ? [] : [`出どころ: ${origin.code}${origin.id === null ? '' : `（id ${origin.id}）`}`]),
  ...(retryAfter === null ? [] : [`待つ秒数: ${retryAfter}`]),
]

/** 面を置く要素の属性の名前。値は、ホストの設定の検索で選ばれた項目の鍵（状態の名前か、「操作の名前.入力の名前」）。見た目の部品が、その所を示す */
export const MARKED = 'data-interactive-ui-marked'

/** 区画の開閉の求め。区画の部品が返す。detail は Toggled。開閉を決めて覚えるのはレンダラーで、部品は、次に入る要件の open を写す */
export const TOGGLED = 'interactive-ui-toggled'

// NOTE: ANSWERED は仮の名前
/**
 * 実行の前の確かめの答え（試し書き: 語の一式・段 2）。フォームの部品が返す。detail は Answered。
 * フォームの要件の confirm.asking が、問いの文を持つあいだ、部品は、利用者に問い、答えを、1度だけ返す。
 * 実行すると答えたら、レンダラーが、確かめ済みの印を付けて、同じ入力で実行する。どちらの答えでも、次に入る要件の confirm.asking は null に戻る
 */
export const ANSWERED = 'interactive-ui-answered'
