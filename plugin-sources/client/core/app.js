/**
 * 宣言の語彙（app / state / target / operation / present / actor / derived / refTo / reread / itemOf）と、宣言から作る定義オブジェクト。
 * 呼び出し元ごとの見える範囲の強制、入力の検証、項目参照の解決、実行条件の評価、結果の列、変更通知を担う。
 * 試し書き: 指したものの条件は、ものを指す入力に並べる。形を狭めたスキーマ（宣言の条件）は、コアが、JSON Schema として自分で確かめる（condition.js。検証ライブラリには確かめさせない）。
 * 宣言で書けない条件は、check(説明文, 関数) で書き、コアが、指したもの1つだけを渡して呼ぶ。断る文言は、コアが、項目の表示名と、狭め方か説明文から作る。
 * 試し書き（第4版）: 呼び出し元は、コアが用意する、呼び出しごとの値（caller）として、derived の依存先に書く。実行条件（when）は、derived だけ（関数では書けない）。
 * ものの条件と、一覧の絞り込み（present の where）には、形を狭めたスキーマを返す derived も書ける。コアは、依存先の状態を変えると宣言した操作が結果を出したときだけ、
 * derived を計算し直し、返ったスキーマを JSON Schema に直して読む（呼び出し元に依る derived は、呼び出し元ごとに覚える）。
 * 試し書き（第5版）: 覚えた条件を使うのは、描画の側（can・candidates・describe・read・refusal）だけ。操作の実行は、derived の条件を、必ず作り直す（描画は先読み、実行が正）。
 * derived で書いた条件が、その操作（一覧）を present している相手に、見せていない状態に依ると、組み立てのときの例外にする（caller は、本人の値なので、対象外）。
 * 試し書き（第6版）: 入力が指すのは、必ず、もの（entity が返した値）。一覧の状態を指す書き方（ref(状態)）は無く、渡すと、組み立てのときの例外にする。
 * 実行条件（when）の derived が、呼び出し元（caller）に依っていて偽のときは、状態のせいの断り（unavailable）と分けて、not_permitted で断る。
 * 操作の changes の変え方（how）を解釈するのも、ここだけ（changedNames / isReadOnly）。
 * 操作の実行条件（when）と changes の宣言から、先に済ませる操作を読むのも、ここ（断るときのエラーと、describe の操作の表現に添える）。
 * 実行せずに、いま呼ぶと返る断りを答える口（Session の refusal。仮の名前）も、ここ。実行のときの断りと、同じ1つの確かめ（admit）を使う。
 * 操作の結果が、どの一覧の項目か（yields に書いた itemOf）と、その結果を入力に渡せる操作（takersOf）を読むのも、ここ。
 * 原子（present した状態と操作）どうしの関係の語彙（relations / group / relate / supports）も、ここが受ける。
 * 関係の表の形を読むのは table.js、関係から配置を決める規則（まとまりどうしの前提を、原子の事実から読むことを含む）は arrangement.js で、
 * ここは、表に置かれた値を確かめて関係にし、呼び出し元に見える原子の事実を集めて渡すだけ。
 * ターゲットも題材もスキーマライブラリも知らない。スキーマの構造は JSON Schema を shape.js で読んだ形からだけ知る。
 */
import { arrange } from './arrangement.js'
import { readTable } from './table.js'
import { assertSchema, jsonSchemaOf, validate } from './standard.js'
import { ENTITY_CHECK_KEY, ENTITY_CONDITION_KEY, ENTITY_DERIVED_KEY, ENTITY_KEY, ENTITY_REF_KEY, heldEntities, instancesOf, project, refsOf, shapeOf, unwrap, withoutDialect, withoutWriteOnly } from './shape.js'
import { declaredVocabularies, extensionsOf, isVocabularyKey, vocabularyPrefixes } from './vocabulary.js'
import { clauseOf, entityFields, isNothing, narrowingsOf, requirementsOf } from './condition.js'
import { createMemory, edgesOf, fresh, joined, memoryKey, phaseOf, withArrived } from './memory.js'

/**
 * @typedef {import('./standard.js').Schema} Schema
 * @typedef {import('./standard.js').JsonSchema} JsonSchema
 * @typedef {import('./standard.js').Direction} Direction
 * @typedef {import('./standard.js').Issue} Issue
 * @typedef {import('./standard.js').Validation} Validation
 * @typedef {import('./shape.js').Shape} Shape
 * @typedef {import('./shape.js').ObjectShape} ObjectShape
 * @typedef {import('./arrangement.js').Atom} Atom
 * @typedef {import('./arrangement.js').Zone} Zone
 */

/**
 * @typedef {'person' | 'agent' | 'machine'} ActorKind
 * @typedef {{ readonly kind: ActorKind, readonly client: string | null, readonly identity: string | null }} Caller
 *   kind はアダプターが、client は接続を区別できるターゲットだけが、identity は認証したインフラ層のポートが付ける
 * @typedef {{ readonly kind: ActorKind | 'internal', readonly client: string | null, readonly identity: string | null }} RunCaller
 *   run に渡る呼び出し元。derived の依存先に caller を書いたときに、計算の関数が受け取る値も、これ。handle.invoke からは kind が internal になる
 * @typedef {{ readonly type: 'caller' }} CallerHandle derived の依存先に書く、呼び出し元。コアが1つだけ用意する（caller）
 */

/**
 * @typedef {'not_presented' | 'invalid_input' | 'unresolved_reference' | 'unavailable' | 'not_permitted' | 'rate_limited' | 'already_done' | typeof CONFIRMATION_REQUIRED | 'failed'} ErrorCode
 *   試し書き（語の一式・段 1）: rate_limited（待てば通る）は、作者の断り（refuse）だけが使う種類。
 *   試し書き（語の一式・段 2）: already_done（もう済んでいる）は、作者の断りのほかに、コアも使う。指したものが、条件に合わず、合わなかった項目が、
 *   その操作の ensures に書いた項目だけで、どれも、ensures の値を、もう満たしているとき。
 *   confirmation_required は、確かめ（操作の confirm）が要るのに、確かめ済みの印なしで呼ばれたとき。実行していない。問いの文（question）を持つ
 *   invalid_input・unavailable・not_permitted は、コアの確かめの断りと、作者の断りの、どちらにも使う
 *   unavailable は、状態のせいの断り（実行条件が、状態だけに依っていて偽）と、指したものが条件に合わない断り。
 *   not_permitted（仮の名前）は、呼び出し元のせいの断り（実行条件の derived が、caller に依っていて偽）
 * @typedef {Issue & ({ narrowing: import('./condition.js').Narrowing } | { check: string })} Unmet
 *   指したものが合わなかった条件の1つ分。path は [入力の項目名, （複数のものを指す入力なら、何番目か）, （項目1つの狭め方なら、ものの項目の名前）]。
 *   宣言の条件なら、合わなかった狭め方（narrowing）を、関数の条件なら、その説明文（check）を持つ。message は、コアが作った文
 * @typedef {{ code: string, id: string | null }} Origin 断りの出どころ。サーバーの断りの名前（code）と、見分ける値（id。無ければ null）
 * @typedef {{ code: ErrorCode, message: string, issues?: (Issue | Unmet)[], origin?: Origin | null, retryAfter?: number, question?: string } & Partial<Record<typeof FIRST, string[]>>} ElementError
 *   question は、確かめの問いの文（confirmation_required の断りだけが持つ）。
 *   origin は、作者の断り（refuse で作って、run か、外から読む状態の read が投げたもの）だけが持つ（出どころを添えなければ null。コアの確かめの断りと、ふつうの例外は、鍵ごと無い）。
 *   retryAfter は、待つ秒数（rate_limited の断りに、添えたときだけ）。
 *   first（仮の名前）は、先に済ませる操作の名前。実行条件を derived で書いた操作を、条件を満たさずに呼んで断るとき（unavailable と not_permitted）に、1つ以上あれば持つ。
 *   指したものが、入力に並べた条件に合わなくて断るとき（unavailable）は、issues に、どの入力のものが、どの条件に合わないか（Unmet）を持つ
 * @typedef {{ last: boolean, value: unknown } | { last: true, error: ElementError }} Element
 *   各要素は差分ではなくその時点の全体像。yields の無い操作の value は null
 * @typedef {{ ok: true, value: unknown } | { ok: false, error: { code: 'not_presented' | 'failed', message: string } }} ReadResult
 * @typedef {{ name: string, purpose: string | null, shortName?: string, done?: string }} ViewText
 *   shortName は、操作の短い名前。done は、操作が済んだことを知らせる文（ものを指す入力の名前を {…} で囲んだ所は、そのまま。埋めるのは、アダプター）。
 *   どちらも、present に書いた操作だけが持つ（書いていなければ、鍵ごと無い）
 * @typedef {import('./vocabulary.js').Extensions} Extensions レンダラーの語彙の印。語彙の名前 → 鍵 → 値。コアは、中身を読まずに、運ぶだけ
 * @typedef {typeof CHANGE | typeof REREAD} ChangeHow
 *   変え方。閉じた集合。change は変える、reread は外から読み直すだけで外は変えない
 * @typedef {{ name: string, how: ChangeHow, entity?: string }} Change 操作の changes の1項目。name は状態か対象の名前。
 *   entity は、changes にもの（仮の名前 entity）を書いたときの、そのものの名前。そのものを含む状態ごとに、1項目になる（そうでなければ、鍵ごと無い）
 * @typedef {{ entity: string, many: boolean, condition?: JsonSchema, checks?: string[], label?: string }} EntityRefView 入力の項目が、ものを指す。many は、複数のものを指す（項目が、見分ける値の配列）か。
 *   label は、ものの種類の表示名（ものの形のスキーマの title）。呼び名（entity の name）を宣言したもので、title があるときだけ持つ。
 *   condition は、指すものの宣言の条件（形を狭めた JSON Schema。書いていなければ、鍵ごと無い）。狭め方は、narrowingsOf で読む。
 *   checks は、関数で確かめる条件（check）の説明文（書いていなければ、鍵ごと無い）
 * @typedef {{ condition: JsonSchema } | { byInput: true }} EnsuredView
 *   済むと成り立つこと（操作の ensures）の、入力の項目1つ分。condition は、指したものについての、形を狭めた JSON Schema（読み方は、ref の条件と同じ。narrowingsOf で読む）。
 *   関数で書いたもの（入力による）は、byInput
 * @typedef {{ question: string } | { byInput: true }} ConfirmView
 *   実行の前の確かめ（操作の confirm）。question は、問いの文。関数で書いたもの（入力による。確かめないこともある）は、byInput
 * @typedef {typeof weight[keyof typeof weight]['code']} WeightName 操作の重み。主（primary）か、危険（danger）
 * @typedef {{ type: 'operation', name: string, text: ViewText, input: JsonSchema | null,
 *   refs: Record<string, EntityRefView>, yields: JsonSchema | null, changes: Change[],
 *   ensures?: Record<string, EnsuredView>, confirm?: ConfirmView, weight?: WeightName, extensions?: Extensions }
 *   & Record<typeof FIRST, string[]> & Record<typeof ITEM_OF, string | null>} OperationView
 *   ensures・confirm・weight・extensions は、宣言に書いた操作だけが持つ（書いていなければ、鍵ごと無い）。ensures は、ものを指す入力の名前から。
 *   input は入力全体の、入力側の JSON Schema（object）。入力の無い操作は null。yields は出力側。
 *   refs は input の直下の項目のうち、ものを指すもの（x-entity-ref。直下の文字列か、直下の配列の要素）。
 *   ものについての事実（状態がどのものを含むか、結果がどのものか、操作がどのものの操作か）は、表現の JSON Schema から、holdersOf / resultOf / subjectOf で読む。
 *   changes は、宣言に書いた順の、対象ごとの変え方。同じ name は一度だけ。読むときは changedNames / isReadOnly を使う。
 *   first（仮の名前）は、先に済ませる操作の名前。宣言の順。この呼び出し元に見えている操作だけ。無ければ空。宣言から決まり、いまの状態には依らない。
 *   itemOf（仮の名前）は、結果がその項目である一覧の、状態の名前。yields に itemOf(…) を書いていない操作と、
 *   その一覧がこの呼び出し元に present されていない操作は null。結果を入力に渡せる操作は、takersOf で読む
 * @typedef {{ input: JsonSchema | null, refs: Record<string, EntityRefView>, pages: Toward[], watched: boolean, of: { entity: string, field: string } | null }} ExternalView
 *   外から読む状態の表現。input は、読むための引数の、入力側の JSON Schema（引数の無い状態は null）。refs は、その直下の項目のうち、ものを指すもの。
 *   pages は、続きの向き（続きの無い状態は空）。watched は、外から届く変化を受ける口（watch）を持つか。
 *   of は、同じものの別の形を読む状態のとき、そのものの名前と、そのものを指す引数の名前（そうでなければ null）
 * @typedef {{ type: 'state', name: string, text: ViewText, schema: JsonSchema, key: string | null, external?: ExternalView, empty?: string, extensions?: Extensions }} StateView
 *   external は、外から読む状態だけが持つ（同期の read の状態は、鍵ごと無い）。empty は、空のときの文（present に書いたときだけ）。
 *   extensions は、present に書いた、語彙の印（書いていなければ、鍵ごと無い）。
 *   schema は出力側。key は、一覧の要素のうち x-key を付けた項目の名前。
 *   出力側（状態の schema と操作の yields）には、writeOnly の項目が無い
 * @typedef {OperationView | StateView} View derived をすべて解決した、ただのデータ
 */

/**
 * @typedef {object} Session 一つの呼び出し元から見た定義
 * @property {() => View[]} describe
 *   この呼び出し元の種類に present したものだけを、操作と状態を分けず、present を呼んだ順に返す。呼んだ時点の値で derived を解決する
 * @property {(stateName: string) => ReadResult} read 絞り込みと整形を済ませた値。同期の read の状態だけ（外から読む状態は、failed で断り、load を使うように言う）
 * @property {(stateName: string, input?: unknown, page?: Partial<Page>) => Promise<LoadResult>} load
 *   外から読む状態を読む口（仮の名前）。input は引数、page は続きを読むときのページ（省くと、初めから）。読んだ結果は、このセッションが覚える。
 *   返すのは、いま読んだページ（続きの無い状態は、値）か、断り。拒否される Promise は返さない。同期の read の状態に呼ぶと、read と同じ値を返す
 * @property {(stateName: string, input?: unknown) => Snapshot} loaded
 *   このセッションが覚えている、その状態と引数の、相・値・続きの有無（仮の名前）。読みには行かない
 * @property {(stateName: string, input?: unknown) => void} release
 *   その状態と引数の覚えを忘れる（仮の名前）。input を省くと、その状態の覚えを、すべて忘れる。外から届く変化を受けるのも、やめる
 * @property {(operationName: string, refs?: Record<string, string | readonly string[] | undefined>) => Wanted[]} undetermined
 *   指したものの条件のうち、このセッションが、まだ読んでいない項目についてのものを、確かめるために読む状態と引数（仮の名前）。
 *   1つでもあるあいだ、can は真、refusal は null を返す（実行すれば、コアが、その状態を読んでから確かめる）。無ければ空
 * @property {(entityName: string, thing: unknown) => string | null} nameOf
 *   ものの呼び名（entity の name に書いた関数を、コアが呼んで、文字にしたもの）。呼び名を宣言していないものは null
 * @property {(operationName: string, refs?: Record<string, string | readonly string[] | undefined>) => boolean} can
 *   refs は { 項目名: ID }。ものを指す入力をすべて渡す。複数のものを指す入力は、ID の配列
 * @property {(name: string, field: string) => string[]} candidates
 *   操作（か、外から読む状態の引数）の、ものを指す入力が、いま指せるものの、見分ける値。この呼び出し元に見えていて、その入力に書いた条件に合うものだけ。
 *   見つけた順で、同じ値は一度だけ。その名前の操作（状態）や入力が無ければ空
 * @property {(operationName: string, refs?: Record<string, string | readonly string[] | undefined>) => ElementError | null} refusal
 *   いま呼ぶと返る断り（仮の名前）。実行はせず、通知もしない。いま実行できるなら null。refs は can と同じ（ものを指す入力をすべて渡す）。
 *   確かめるのは、invoke が、入力の検証のあとに確かめるもの（実行条件 → ものを指す入力の解決 → 指したものの条件）で、
 *   種類（code）・文言・添えるもの（先に済ませる操作、合わなかった条件）は、invoke の断りと同じ（同じ1つの確かめを使う）。
 *   入力の検証（invalid_input）は含まない。can と同じく、描画の側の先読みで、derived の条件は、覚えたものを使う。
 *   can が偽のとき、ここは断りを返し、can が真のとき、ここは null を返す。合わなかった条件をすべて挙げるので、関数の条件（check）は、
 *   宣言の条件に合わないものにも呼ぶ（invoke と同じ。can は、呼ばない）
 * @property {(operationName: string, input?: unknown, options?: InvokeOptions) => AsyncIterable<Element>} invoke
 *   呼んだ時点で実行が始まり、読み手に依存せず最後まで進む。列は何度でも最初から読める。
 *   確かめ（confirm）を宣言した操作は、options.confirmed が真でなければ、実行せずに、問いの文を付けた断り（confirmation_required）を返す
 * @property {(listener: () => void) => () => void} subscribe
 *   状態が変わったかもしれないときに listener を引数なしで呼ぶ。戻り値は解除の関数
 * @property {() => Zone[] | null} arrange
 *   この呼び出し元に present したものの配置。区画の並び。関係を付けていない定義は null（配置なし）。
 *   呼んだ時点の状態で決める（区画の名前、まとまりがいま使えるか）ので、変更の通知のあとに呼び直すと、新しい配置が得られる
 *
 * @typedef {{ readonly confirmed?: boolean }} InvokeOptions
 *   confirmed は、確かめ済みの印。利用者が、問いに、実行すると答えたあとに、アダプターが真にする（入力には入れない）
 * @typedef {{ readonly protocol: 1, readonly name: string, readonly connect: (caller: Caller) => Session, readonly vocabularies?: Readonly<Record<string, string>> }} Definition
 *   vocabularies は、この定義を組み立てた束で宣言されていた、レンダラーの語彙（名前 → id。1 つも無ければ、鍵ごと無い）。
 *   読む側が、別の束のとき、登録を受けた所（host.js）が、自分の知らない語彙の印を、外すのに使う
 *
 * @typedef {import('./memory.js').Phase} Phase
 * @typedef {import('./memory.js').Toward} Toward
 * @typedef {import('./memory.js').Page} Page
 * @typedef {{ ok: true, value: unknown, more?: Partial<Record<Toward, boolean>>, next?: Partial<Page> } | { ok: false, error: ElementError }} LoadResult
 *   読んだ結果。value は、絞り込みと整形を済ませた値（続きのある一覧は、いま読んだページ）。
 *   more と next は、続きのある一覧だけが持つ。more は、宣言した向きごとの、続きがあるか。next は、続きを読むときに渡す値（その向きに項目が無ければ null）
 * @typedef {{ phase: Phase, stale: boolean, value: unknown, error: ElementError | null, more: Partial<Record<Toward, boolean>>, next: Partial<Page>,
 *   arrived: number, revision: number, refusal: ElementError | null }} Snapshot
 *   覚えの写し。value は、読めた値（続きのある一覧は、読んだページをつないだ並び）。まだ無ければ null。stale は、古くなったか（操作が変えた、外から知らされた）。
 *   error は、断られたときの断り。arrived は、初めから読んだあとに、外から届いて、先頭の手前に足した項目の数。revision は、値か相が変わった回数。
 *   refusal は、いま読もうとすると返る、読める条件（when）の断り（読みには行かずに確かめたもの。読めるなら null）
 * @typedef {{ state: string, input: Record<string, unknown> }} Wanted 読む状態の名前と、その引数
 */

/**
 * @typedef {{ readonly type: 'state', readonly name: string }} StateHandle
 * @typedef {{ readonly type: 'target', readonly name: string }} TargetHandle
 * @typedef {{ readonly type: 'operation', readonly name: string, readonly invoke: (input?: unknown) => Promise<Element> }} OperationHandle
 *   invoke はアプリ内部からの呼び出し。拒否も失敗も最後の要素として解決し、Promise は拒否されない
 */

/**
 * @template TValue
 * @typedef {{ readonly compute: (who?: RunCaller) => TValue }} Derived derived(...) が返す部品。中身は derived だけが作る。
 *   who は、依存先に caller を書いた derived を計算するときの、呼び出し元（書いていない derived は、受け取っても使わない）
 */

/**
 * @typedef {{ readonly subject: StateHandle }} Reread reread(...) が返す、changes の項目。中身は reread だけが作る
 */

/**
 * @typedef {{ readonly list: StateHandle }} ItemOf itemOf(...) が返す、yields に書く部品。中身は itemOf だけが作る
 */

/**
 * @template TThing ものの値の型
 * @typedef {{ readonly description: string, readonly test: (thing: TThing) => boolean }} Check
 *   check(...) が返す、関数で確かめる条件。中身は check だけが作る
 */

/**
 * @typedef {{ readonly type: 'group' }} GroupHandle group(...) が返す、まとまり。見分けは、作ったことで行う
 * @typedef {typeof SUPPORTS} ViewpointName
 * @typedef {{ readonly type: 'viewpoint', readonly name: ViewpointName }} Viewpoint
 *   観点。関係の表のマスに置く値。ライブラリが決めた supports だけ
 * @typedef {Readonly<Record<string, StateHandle | OperationHandle>>} Atoms
 *   relations の build が受け取る、原子の引き方。present した状態と操作を、宣言した名前で引く
 */

/**
 * @typedef {{ schema: Schema, json: JsonSchema, shape: Shape }} Loaded スキーマと、その JSON Schema と、それを読んだ形
 * @typedef {() => Loaded} SchemaSlot
 *   スキーマの位置に書かれたものを読む関数。固定のスキーマは、宣言時に一度だけ変換する。derived は、依存先の値が変わったときだけ、計算と変換をし直す（schemaSlot）。
 *   返す JSON Schema は、どちらも、内側まで凍っている
 * @typedef {{ json: JsonSchema, requirements: readonly import('./condition.js').Requirement[] }} Condition
 *   指すものの宣言の条件。JSON Schema と、それを読んだもの（狭め方と、その確かめ）
 * @typedef {{ part: Derived<unknown>, where: string, subject: string, known: () => readonly string[], prepare: (schema: unknown) => unknown }} Dynamic
 *   derived で決める条件の、書かれた場所1つ分。where は例外の文言に出す位置、subject は「もの x の形」のような、狭められる相手の呼び名、
 *   known は、その相手の形にある項目の名前、prepare は、返ったスキーマを、コアが読める形にする道具（検証ライブラリごとの、関数の検査の検出を含む）
 * @typedef {{ field: string, required: boolean, entity: string, many: boolean, condition: Condition | null, checks: readonly Check<never>[],
 *   dynamics: readonly Dynamic[] }} EntityRef
 *   入力の、ものを指す項目。many は、直下の配列の要素が指すとき。condition は、宣言の条件を書いていなければ null。checks は、関数で確かめる条件（無ければ空）。
 *   dynamics は、derived で決める条件（無ければ空）
 * @typedef {(input: Record<string, unknown>, caller: RunCaller) => unknown} Run
 *   関数、async 関数、ジェネレーター、async ジェネレーターのいずれか。yield は続きのある要素、return は最後の要素
 * @typedef {{ kind: 'fixed', condition: Condition } | { kind: 'derived', dynamic: Dynamic } | { kind: 'check', part: Check<never> }} Where
 *   一覧の絞り込み（present の where）。形を狭めたスキーマか、それを返す derived か、check(説明文, 関数)
 * @typedef {{ to: readonly ActorKind[] | null, where: Where | null,
 *   name: () => unknown, purpose: () => unknown, empty: (() => string) | null, weight: WeightName | null,
 *   shortName: (() => string) | null, done: (() => string) | null, extensions: Extensions | null }} Presentation
 *   empty は、空のときの文（書いていなければ null）。weight は、操作の重み（書いていなければ null）。
 *   shortName は、操作の短い名前。done は、操作が済んだことを知らせる文。extensions は、語彙の印（どれも、書いていなければ null）
 * @typedef {{ input: SchemaSlot | null, inputFixed: boolean, pages: readonly Toward[],
 *   read: (input: Record<string, unknown>, page: Page) => unknown, watch: ((input: Record<string, unknown>, tell: (change?: unknown) => void) => unknown) | null }} External
 *   外から読む状態の宣言。input は、引数のスキーマ（無ければ null）。pages は、続きの向き（無ければ空）
 * @typedef {{ type: 'state', name: string, slot: SchemaSlot, read: () => unknown, sources: readonly string[],
 *   external: External | null, settled: ((who: RunCaller) => unknown) | null, byCaller: boolean, depends: readonly string[],
 *   presentation: Presentation | null }} StateEntry
 *   read は where を通す前の、作者の元の値。sources は、read を derived で書いたときの、依存先の状態の名前（そうでなければ空）。
 *   external は、外から読む状態のとき、その宣言（そうでなければ null。read は、呼ぶと例外）。
 *   settled・byCaller・depends は、読める条件（when）。操作の実行条件と同じ持ち方（書いていなければ、null・偽・空）
 * @typedef {{ type: 'state' | 'operation', name: string, settled: ((who: RunCaller) => unknown) | null, byCaller: boolean, depends: readonly string[] }} Gated
 *   条件（when）を持つもの。操作と、外から読む状態
 * @typedef {{ entry: StateEntry, entity: string, field: string, key: string, keys: readonly string[] }} FormState
 *   同じものの別の形を読む状態。entity は、ものの名前。field は、そのものを指す引数の名前。key は、ものの見分ける項目の名前。keys は、その形にある項目の名前
 * @typedef {import('./memory.js').Remembered<StateEntry, ElementError>} Remembered
 * @typedef {import('./memory.js').Memory<StateEntry, ElementError>} Memory
 * @typedef {{ members: Set<{ memory: Memory, remembered: Remembered }>, stop: () => void }} Watching
 *   外から届く変化を受けている、状態と引数1組。members は、それを見ているセッションの覚え。stop は、受けるのをやめる関数
 * @typedef {{ state: StateEntry, input: Record<string, unknown> }} WantedRead 条件を確かめるために読む状態と、その引数
 * @typedef {{ keys: ReadonlySet<string>, holders: readonly Remembered[] }} Doubt
 *   指したものの、新しくない項目（試し書き: 語の一式・段 4a の 直 1）。keys は、新しくない覚えから来た項目の名前。holders は、そのものを持つ、新しくない覚え（読み直せば、新しい値が分かる）
 * @typedef {{ instance: Record<string, unknown>, key: string, source: Remembered | null }} Pooled
 *   手元のもの1つ。key は、見分ける項目の名前。source は、出どころの覚えが、新しくない（古くなった）とき、その覚え。同期に読む状態の値と、新しい覚えの値は null
 * @typedef {{ type: 'target', name: string }} TargetEntry
 * @typedef {{ type: 'operation', name: string, input: SchemaSlot | null, inputFixed: boolean, settled: ((who: RunCaller) => unknown) | null, byCaller: boolean, depends: readonly string[],
 *   changes: readonly Readonly<Change>[], alters: readonly string[], yields: (() => Pick<Loaded, 'json'>) | null, item: StateEntry | null, run: Run,
 *   ensures: Readonly<Record<string, unknown>> | null, confirm: { fixed: (() => string) | null, ask: (input: Record<string, unknown>) => unknown } | null,
 *   presentation: Presentation | null }} OperationEntry
 *   ensures は、済むと成り立つこと。入力の項目名から、作者が書いたもの（形を狭めたスキーマか、入力を受けて、それを返す関数）へ。書いていなければ null。
 *   confirm は、実行の前の確かめ。ask は、入力を受けて、問いの文（確かめないなら null）を返す。fixed は、文字か derived で書いたときの、問いの文（関数で書いたら null）。
 *   inputFixed は、入力のスキーマが、宣言のときに決まっているか（derived の入力は、読むたびに形が決まるので、偽）。
 *   settled は、実行条件（when に書いた derived）の計算。depends は、その依存先の状態の名前（caller は、状態ではないので入らない）。when を書いていなければ、null と空。
 *   byCaller は、実行条件の derived が、caller に依るか（偽のときの断りを、呼び出し元のせいとして返す）。
 *   alters は、changes に書いたものの名前。changes には入れず、読むとき（changesOf）に、そのものを含む状態へ広げる。
 *   item は、yields に itemOf(…) を書いたときの、その一覧の状態（そうでなければ null）
 * @typedef {StateEntry | TargetEntry | OperationEntry} Entry
 * @typedef {{ name: (() => string) | null, label: string, members: readonly (StateEntry | OperationEntry)[] }} GroupEntry
 *   name が null なら、名前を省いたまとまり。label は、例外の文言に出す呼び名
 * @typedef {{ viewpoint: ViewpointName, from: number, to: number }} Edge
 *   表の1マス。行（from）は、列（to）を viewpoint する。数は、groups の中の位置
 * @typedef {{ groups: GroupEntry[], edges: Edge[] }} Relations 作者が書いた関係
 * @typedef {{ entries: Map<string, Entry>, handles: Map<object, Entry>, presented: (StateEntry | OperationEntry)[],
 *   subscriptions: Set<{ listener: () => void, memory: Memory | null }>, relations: Relations | null, checks: Map<string, Check<never>>,
 *   dynamics: Map<number, Dynamic>, versions: Map<string, number>, claims: Map<string, number>, memos: WeakMap<object, Map<Derived<unknown>, Memo>>,
 *   memory: Memory | null, watches: Map<string, Watching>, forms: { found: FormState[] | null }, namings: Map<string, (thing: never) => unknown> }} Registry
 *   namings は、この app の build と derived の計算の中で宣言したものの、名前から、呼び名を作る関数へ。
 *   memory は、セッションごとの、外から読む状態の覚え。宣言そのもの（app が作るもの）は null で、セッションが、自分の覚えを入れた写しを持つ。
 *   watches は、外から届く変化を受けている、状態と引数の組（覚えの鍵から）。forms は、同じものの別の形を読む状態（最初に要るときに、1度だけ探す）。
 *   一つの実行コンテクストの宣言と購読。relations は、関係を付けていなければ null。
 *   checks は、この app の build と derived の計算の中で、ref に並べた check。ものの名前と説明文から引く。
 *   dynamics は、ref に並べた、derived で決める条件。入力の JSON Schema に出た番号から引く。
 *   versions は、状態の名前から、その状態を変えると宣言した操作が、結果を出した回数へ。derived の条件を、計算し直すかを決める。
 *   claims は、ものの、別の形（状態の名前・引数の名前・見分ける値）から、そこに、済むと成り立つこと（ensures）を書く実行が、始まった回数へ（どのセッションの実行も、数える）。
 *   memos は、derived の条件の、直近の値。呼び出し元に依る derived は、呼び出し元（セッションごとの値）から、依らない derived は、この app の宣言の表（entries）から引く
 * @typedef {{ stamp: string, checked: Set<Dynamic> } & ({ condition: Condition | null } | { error: unknown })} Memo
 *   derived の条件の、直近の値。stamp は、計算したときの、依存先の状態の versions。condition が null なら、いまは条件なし。
 *   checked は、ものの形に無い項目が無いことを、確かめ終えた場所。error は、計算か、読むのに失敗したときの例外（依存先が変わるまで、同じ例外を投げ直す）
 * @typedef {{ registry: Registry, where: string, handles: Map<unknown, number>, relations: Relations, tables: number }} Relating
 *   relations の build のあいだの書き込み先。where は例外の文言に出す位置、handles は group が返したまとまりから、groups の中の位置へ、
 *   tables は、ここまでに書いた表（relate）の数
 */

const PROTOCOL = 1
const NAME = /^[a-z][A-Za-z0-9]*$/

/** changes にそのまま書いた項目の変え方 */
const CHANGE = 'change'
// NOTE: reread は仮の名前。変えるときは、この定数と、下の export の名前（reread）の2か所を変える
/** changes に reread(…) と書いた項目の変え方 */
const REREAD = 'reread'
// NOTE: relations / group / relate / supports は仮の名前。変えるときは、語ごとに、この定数と、下の export の名前と、index.js の3か所を変える
/** 例外の文言に出す、関係の語彙の名前。SUPPORTS は、観点の値の name にもなる */
const RELATIONS = 'relations'
const GROUP = 'group'
const RELATE = 'relate'
const SUPPORTS = 'supports'
// NOTE: first は仮の名前。変えるときは、この定数の値だけを変える（コアもアダプターも、この定数で読み書きする）
/** 先に済ませる操作の名前を入れる、項目の名前。断るときのエラー（ElementError）と、describe の操作の表現（OperationView）が持つ */
export const FIRST = 'first'
// NOTE: itemOf は仮の名前。describe の操作の表現の項目の名前と、例外の文言は、この定数の値だけを変える（コアもアダプターも、この定数で読み書きする）。
// 作者が書く関数の名前は、下の export の名前（itemOf）と、index.js の2か所を変える
/** 操作の結果が、どの一覧の項目かを入れる、項目の名前。describe の操作の表現（OperationView）が持つ */
export const ITEM_OF = 'itemOf'
// NOTE: entity は仮の名前。例外の文言は、この定数の値だけを変える。作者が書く関数の名前は、スキーマの道具（schema/*.js）の export（entity）と、
// 下の export の名前（entityOf）と、index.js を変える。独自キーの名前は、shape.js の2つの定数を変える
/** 例外の文言に出す、もの（見分ける項目を持つ形に、名前を付けたもの）の語 */
const ENTITY = 'entity'
// NOTE: check は仮の名前。例外の文言は、この定数の値だけを変える。作者が書く関数の名前は、下の export の名前（check）と、index.js を変える
/** 例外の文言に出す、関数で確かめる条件の語 */
const CHECK = 'check'
// NOTE: caller は仮の名前。例外の文言は、この定数の値だけを変える。作者が書く名前は、下の export の名前（caller）と、index.js を変える
/** 例外の文言に出す、呼び出し元の語 */
const CALLER_WORD = 'caller'
/** when と条件の書き方を案内する文。関数の when、関数の where を渡したときの例外に添える */
const CONDITION_FORMS = `形を狭めたスキーマか、それを返す derived か、${CHECK}(説明文, 関数)`

/** 呼び出し元の種類 */
export const actor = Object.freeze({ person: 'person', agent: 'agent', machine: 'machine' })

// NOTE: before / after は仮の名前。変えるときは、この2つの export の名前と、index.js を変える
/** 続きの向き: 先頭の手前。外から読む状態の pages に書く。見分けは、作ったことで行う（文字列では書けない） */
export const before = Symbol('before')
/** 続きの向き: 末尾の先。外から読む状態の pages に書く */
export const after = Symbol('after')

/**
 * @template {string} TCode
 * @param {TCode} code
 * @returns {{ readonly type: 'refusalKind', readonly code: TCode }}
 */
const refusalKindOf = (code) => Object.freeze({ type: 'refusalKind', code })

// NOTE: refuse / refusalKind は仮の名前。変えるときは、この export の名前と、index.js を変える
/**
 * 作者の断りの種類。閉じた集合。refuse の1つ目に、この値を渡す（文字列では書けない）。
 * invalidInput は入力を直す、unavailable は、いまは通らない、notPermitted は、この呼び出し元には通らない、rateLimited は、待てば通る、alreadyDone は、もう済んでいる
 */
export const refusalKind = Object.freeze({
  invalidInput: refusalKindOf('invalid_input'),
  unavailable: refusalKindOf('unavailable'),
  notPermitted: refusalKindOf('not_permitted'),
  rateLimited: refusalKindOf('rate_limited'),
  alreadyDone: refusalKindOf('already_done'),
})

/** @typedef {typeof refusalKind[keyof typeof refusalKind]} RefusalKind */

// NOTE: confirmation_required は仮の名前。変えるときは、この定数の値だけを変える（アダプターは、この定数で読む）
/** 確かめ（操作の confirm）が要るのに、確かめ済みの印なしで呼ばれたときの、断りの種類。コアだけが使う（作者の断りには、使えない） */
export const CONFIRMATION_REQUIRED = 'confirmation_required'
/** 確かめが要る断りの文言。問いの文は、断りの question に入る */
const CONFIRMATION_MESSAGE = '実行の前に、確かめが要ります'

/**
 * @template {string} TCode
 * @param {TCode} code
 * @returns {{ readonly type: 'weight', readonly code: TCode }}
 */
const weightOf = (code) => Object.freeze({ type: 'weight', code })

// NOTE: weight は仮の名前。変えるときは、この export の名前と、index.js を変える
/**
 * 操作の重み。閉じた集合。present の weight に、この値を渡す（文字列では書けない）。primary は、主な操作。danger は、危険な操作。
 * 危険は、確かめ（confirm）とは別（確かめない危険な操作がある）
 */
export const weight = Object.freeze({ primary: weightOf('primary'), danger: weightOf('danger') })

/** @typedef {typeof weight[keyof typeof weight]} Weight */

/** @type {readonly Weight[]} */
const WEIGHTS = Object.values(weight)

/** @type {readonly RefusalKind[]} */
const REFUSAL_KINDS = Object.values(refusalKind)

/** @type {WeakMap<object, ElementError>} refuse(...) が作った例外から、コアが運ぶ断りへ */
const refusals = new WeakMap()

/**
 * 作者の断りを作る。操作の run と、外から読む状態の read が、これを投げる（throw refuse(…)）。コアは、種類と添えたものを、そのまま運ぶ。
 * これで作っていない例外は、前と同じ、failed（文言だけ）になる。
 * @param {RefusalKind} kind 種類。refusalKind の値
 * @param {object} details
 * @param {string} details.message 文言。人と LLM が読む文章
 * @param {string | null} [details.code] 出どころの断りの名前（サーバーの code）。省くと、出どころなし
 * @param {string | null} [details.id] 出どころの断りを見分ける値（サーバーの id）
 * @param {readonly Issue[]} [details.issues] 入力の項目（path は [入力の項目名, …]）と、その不正。種類が invalidInput のときだけ書ける（検証の不正と同じ形）
 * @param {number | null} [details.retryAfter] 待つ秒数。種類が rateLimited のときだけ書ける
 * @returns {Error} 投げる値
 * @throws 種類が refusalKind の値でないとき、文言が空のとき、種類に合わないものを添えたとき
 */
export function refuse(kind, { message, code = null, id = null, issues = [], retryAfter = null }) {
  if (!REFUSAL_KINDS.includes(kind)) throw new Error('refuse の1つ目には、refusalKind の値を渡します（文字列では書けません）')
  if (typeof message !== 'string' || message === '') throw new Error('refuse には、message（空でない文言）が必要です')
  if (issues.length > 0 && kind !== refusalKind.invalidInput) throw new Error('refuse の issues（入力の項目）は、種類が invalidInput のときだけ書けます')
  if (retryAfter !== null && kind !== refusalKind.rateLimited) throw new Error('refuse の retryAfter（待つ秒数）は、種類が rateLimited のときだけ書けます')
  if (retryAfter !== null && !(Number.isFinite(retryAfter) && retryAfter >= 0)) throw new Error('refuse の retryAfter は、0 以上の秒数です')
  const thrown = new Error(message)
  refusals.set(thrown, Object.freeze({
    code: kind.code,
    message,
    ...(issues.length === 0 ? {} : { issues: issues.map((issue) => ({ path: [...issue.path], message: issue.message })) }),
    origin: code === null ? null : Object.freeze({ code, id }),
    ...(retryAfter === null ? {} : { retryAfter }),
  }))
  return thrown
}

/**
 * @param {unknown} error run か、外から読む状態の read が投げた値
 * @returns {ElementError} 作者の断りなら、その種類と添えたもの。ほかは failed
 */
const errorOf = (error) => (typeof error === 'object' && error !== null ? refusals.get(error) : undefined) ?? { code: 'failed', message: messageOf(error) }

/** @param {unknown} error 作者の run か read が投げたもの @returns {boolean} 作者の断り（refuse が作ったもの）か */
const isRefusal = (error) => typeof error === 'object' && error !== null && refusals.has(error)

const ACTOR_KINDS = Object.values(actor)

/** @type {RunCaller} */
const INTERNAL_CALLER = Object.freeze({ kind: 'internal', client: null, identity: null })

/**
 * 呼び出し元。derived の依存先に、状態と並べて書く。計算の関数は、その位置で、その呼び出しの { kind, client, identity } を受け取る。
 * 呼び出し元に依る derived を書けるのは、operation の when と、ものの条件（ref の条件、present の where）だけ。
 * @type {CallerHandle}
 */
const CALLER = Object.freeze({ type: 'caller' })
export { CALLER as caller }

/** @type {WeakSet<object>} 依存先に caller を書いた derived */
const callerParts = new WeakSet()
/** @type {number} derived で決める条件に振る番号。app をまたいで重ならない（ほかの app の入力に書かれた番号を、取り違えない） */
let dynamicSequence = 0

/** @type {WeakSet<object>} derived(...) が作った部品。JSON Schema ではなく、こちらが作ったことで見分ける */
const derivedParts = new WeakSet()
/** @type {WeakSet<object>} state(...) が返したハンドル。refTo が、状態を渡されたことを、build の外（derived の計算の中）でも見分けて、例外の文言で言うために持つ */
const stateHandles = new WeakSet()
/** @type {WeakSet<object>} reread(...) が作った項目 */
const rereadParts = new WeakSet()
/** @type {WeakSet<object>} itemOf(...) が作った部品 */
const itemParts = new WeakSet()
/** @type {WeakMap<object, readonly string[]>} derived(...) が作った部品から、依存先の状態の名前へ */
const derivedSources = new WeakMap()
/**
 * derived(...) が作った部品から、その計算の、2 つの段へ。read は、依存先の、いまの値を読む。apply は、その値から、作者の関数で計算する（compute は、2 つを続けて呼ぶ）。
 * スキーマの位置が、依存先の値を鍵に、計算の結果を覚えるために使う（schemaSlot）。
 * @type {WeakMap<object, { read: () => unknown[], apply: (values: readonly unknown[]) => unknown }>}
 */
const derivedSteps = new WeakMap()
/** @type {WeakSet<object>} group(...) が返したまとまり。表に、ほかの build で作ったまとまりが置かれたことを見分けるために持つ */
const groupHandles = new WeakSet()
/** @type {WeakMap<object, Registry>} app(...) の組み立て関数が返した定義から、その宣言へ。relations が、定義に関係を付けるために引く */
const registries = new WeakMap()
/**
 * @typedef {{ name: string, standard: () => unknown, prepare: (schema: unknown) => unknown }} Pointed
 *   ものの名前と、その形を JSON Schema にできるスキーマと、そのものの条件のスキーマを、コアが読める形にする道具
 */
/**
 * @type {Map<string, (thing: never) => unknown>}
 * app の build の外（モジュールの最上位）で宣言したものの、名前から、呼び名を作る関数（entity の name）へ。同じものの別の形に書いたら、あとのもの。
 * build と derived の計算の中で宣言したものは、その app の宣言（Registry）が持つ（同じ名前のものを、別の app が、別の呼び名で宣言しても、混ざらない）
 */
const sharedNamings = new Map()
/** @type {WeakMap<object, Pointed>} entityOf が名前を付けたスキーマ（作者が、ものとして持ち回る値）から、そのものへ */
const entities = new WeakMap()
/** @type {WeakSet<object>} check(...) が作った部品 */
const checkParts = new WeakSet()
/** @type {Map<string, Check<never>>} app の build の外（モジュールの最上位）で、ref に並べた check。ものの名前と説明文から引く。build の中で並べたものは、その app の宣言（Registry）が持つ */
const sharedChecks = new Map()
/** @type {WeakMap<object, Condition>} 入力の JSON Schema の中の条件から、それを読んだものへ。固定のスキーマは、いつも同じ JSON Schema を返すので、一度だけ読む */
const conditionCache = new WeakMap()
/** @type {Map<string, Pointed>} entityOf で宣言した、ものの名前から、そのものへ（同じものの別の形を宣言したら、あとのもの）。app をまたいで1つ（ものは、app の build の外でも宣言できる） */
const declaredEntities = new Map()
/** @type {WeakMap<object, readonly { name: string, key: string }[]>} 読んだ形か JSON Schema から、その中にあるものへ。同じものを、読むたびに数え直さない */
const heldCache = new WeakMap()
/**
 * 指したもの（解決のたびに作る写し）から、その新しくない項目へ（試し書き: 語の一式・段 4a の 直 1）。新しくない覚えの中にしか無いものを、解決したときにだけ書く。
 * @type {WeakMap<object, Doubt>}
 */
const doubtful = new WeakMap()

/** @type {Registry | null} build を同期に呼んでいる間だけ有効な登録先 */
let building = null
/** @type {Relating | null} relations の build を同期に呼んでいる間だけ有効な書き込み先 */
let relating = null
/** @type {Registry | null} derived の計算を同期に呼んでいる間だけ有効な、その derived を宣言した app。計算の中で作った入力（ref）の check を、その app が覚えるために持つ */
let computing = null
/**
 * スキーマの位置の derived の計算を、同期に呼んでいる間だけ有効な、登録の控え。計算の中の登録（ものの名前の表・呼び名・check）を、やり直す関数の並び。
 * スキーマの位置は、計算の結果を覚えるので、覚えから返すときに、これを呼んで、登録を、計算し直したときと同じにする（schemaSlot）。
 * @type {(() => void)[] | null}
 */
let enrolling = null

/**
 * 名前で引く表（ものの名前の表・呼び名・check）に、登録する。同じ名前は、あとに登録したものが勝つ。
 * スキーマの位置の derived の計算の中なら、同じ登録を、控え（enrolling）にも足す。
 * @template TKey
 * @template TValue
 * @param {Map<TKey, TValue>} table
 * @param {TKey} key
 * @param {TValue} value
 */
function enroll(table, key, value) {
  table.set(key, value)
  enrolling?.push(() => { table.set(key, value) })
}

/**
 * アプリの組み立て関数を作る。
 * 返した関数を呼ぶたびに build(infra) を同期に一度呼び、その中の宣言だけを持つ独立した定義を返す。
 * @template TInfra
 * @param {string} name
 * @param {(infra: TInfra) => void} build
 * @returns {(infra: TInfra) => Definition}
 */
export function app(name, build) {
  assertName('app ', name)
  return (infra) => {
    /** @type {Registry} */
    const registry = {
      entries: new Map(), handles: new Map(), presented: [], subscriptions: new Set(), relations: null, checks: new Map(),
      dynamics: new Map(), versions: new Map(), claims: new Map(), memos: new WeakMap(), memory: null, watches: new Map(), forms: { found: null }, namings: new Map(),
    }
    const outer = building
    building = registry
    try {
      build(infra)
    } finally {
      building = outer
    }
    assertPresentedConditions(registry)
    assertEnsured(registry)
    const vocabularies = declaredVocabularies()
    /** @type {Definition} */
    const definition = Object.freeze({
      protocol: PROTOCOL,
      name,
      connect: (/** @type {Caller} */ caller) => createSession(registry, externalCaller(caller)),
      // 語彙を 1 つも読み込んでいない束の定義は、前と同じ鍵だけを持つ
      ...(Object.keys(vocabularies).length === 0 ? {} : { vocabularies }),
    })
    registries.set(definition, registry)
    return definition
  }
}

/**
 * 状態と、呼び出し元から決まる値を宣言する。スキーマの位置、present の name / purpose、state の read、operation の when、group の name に書ける。
 * ものの条件（ref の条件、present の where）には、形を狭めたスキーマを返す derived を書ける。
 * 依存先に caller を書くと、その位置で、その呼び出しの { kind, client, identity } を受け取る。caller に依る derived を書けるのは、when と、ものの条件だけ。
 * when と、名前の位置では、メモ化しない。読むたびに、依存先の read が返した元の値（where を通す前）で計算する。
 * スキーマの位置では、依存先の値が、前に読んだときと同じあいだ、計算の結果を覚える（schemaSlot）。関数は、依存先の値だけから、スキーマを決める。
 * ものの条件の位置では、依存先の状態を変えると宣言した操作が、結果を出したときだけ、計算し直す（caller に依る derived は、呼び出し元ごとに覚える）。
 * ものの条件は、操作の実行のときは、覚えたものを使わず、必ず計算し直す。
 * ものの条件に書く derived は、その操作（一覧）を present している相手に、見せている状態にだけ、依れる（組み立てのときに確かめる。caller は、いつでも書ける）。
 * @template {readonly (StateHandle | CallerHandle)[]} const TDependencies
 * @template TValue
 * @param {TDependencies} dependencies 依存先。1つでも配列。状態と、caller
 * @param {(values: { -readonly [TIndex in keyof TDependencies]: TDependencies[TIndex] extends CallerHandle ? RunCaller : unknown }) => TValue} compute
 *   依存先と同じ順の値の配列を受け取る
 * @returns {Derived<TValue>}
 * @throws 依存先が配列でないとき、この app の state でも caller でもないものを含むとき
 */
export function derived(dependencies, compute) {
  // relations の build の中でも書ける（まとまりの名前）。依存先は、そこで引いた状態
  const registry = building ?? relating?.registry ?? currentRegistry()
  if (!Array.isArray(dependencies)) throw new Error('derived の依存先は配列で渡します（1つでも配列）')
  if (typeof compute !== 'function') throw new Error('derived の2つ目には、依存先の値の配列を受け取る関数を渡します')
  /** @type {(StateEntry | null)[]} 依存先。null は、呼び出し元 */
  const sources = dependencies.map((handle) => {
    if (handle === CALLER) return null
    const entry = registry.handles.get(handle)
    if (entry?.type !== 'state') throw new Error(`derived の依存先には、この app の state か、${CALLER_WORD} を並べます`)
    if (entry.external !== null) throw new Error(`derived の依存先に、外から読む状態（${entry.name}）は書けません。derived は、同期に読める値だけに依れます`)
    return entry
  })
  const usesCaller = sources.includes(null)
  /** @param {RunCaller} [who] @returns {unknown[]} 依存先の、いまの値 */
  const read = (who) => sources.map((entry) => (entry === null ? who : entry.read()))
  /** @param {readonly unknown[]} values 依存先の値 @returns {TValue} */
  const apply = (values) => {
    const outer = computing
    computing = registry
    try {
      return compute(/** @type {never} */ (values))
    } finally {
      computing = outer
    }
  }
  /** @type {Derived<TValue>} */
  const part = Object.freeze({
    compute: (who) => {
      if (usesCaller && who === undefined) throw new Error(`${CALLER_WORD} に依る derived を、呼び出し元の決まらない所で読もうとしました`)
      return apply(read(who))
    },
  })
  derivedParts.add(part)
  derivedSteps.set(part, { read, apply })
  derivedSources.set(part, sources.flatMap((entry) => (entry === null ? [] : [entry.name])))
  if (usesCaller) callerParts.add(part)
  return part
}

/**
 * @param {string} where 例外の文言に出す、置いた場所
 * @param {unknown} declared その場所に書かれたもの
 * @throws caller に依る derived のとき（その場所は、呼び出し元が決まらないまま読まれる）
 */
function assertCallerFree(where, declared) {
  if (typeof declared === 'object' && declared !== null && callerParts.has(declared)) {
    throw new Error(`${where} に、${CALLER_WORD} に依る derived は書けません。書けるのは、operation の when と、ものの条件（ref の条件、present の where）だけです`)
  }
}

/**
 * もの（仮の名前 entity）を宣言する。見分ける項目（x-key）を持つ形に、名前を付ける。
 * スキーマに名前を載せるのは、検証ライブラリごとの道具（schema/*.js の entity）で、ここは、載せる鍵を渡し、載せたスキーマを、ものとして覚えるだけ。
 * 返したスキーマが、そのまま、ものを表す値になる。状態のスキーマの中（一覧の要素、1つの値、入れ子）に置けば、その状態が、そのものを含む。
 * 入力では ref(もの, 表示名, 条件) で指し、changes と yields には、そのまま書く。app の build の外（モジュールの最上位）でも呼べる。
 * @template {object} TSchema
 * @param {string | object} subject 名前。同じものの、別の形を宣言するときは、すでに宣言したもの
 * @param {(mark: Readonly<Record<string, string>>) => TSchema} attach 鍵（独自キー）を受け取って、それをメタデータに載せたスキーマを返す
 * @param {(schema: TSchema) => unknown} [standardOf]
 *   返したスキーマを、JSON Schema にできるスキーマにする関数。そのままでできるライブラリは省く（valibot は、包む関数を渡す）。
 *   ものを指す入力に条件を書いたとき、条件の項目が、ものの形にあるかを確かめるために使う
 * @param {(condition: unknown) => unknown} [prepare]
 *   このものの条件として、derived が返したスキーマを、コアが読める形にする道具。スキーマの中の関数の検査を見つけて例外にすることと、
 *   JSON Schema にできる形に包むこと（valibot）を担う。コアは、スキーマの中を見ないので、検証ライブラリごとの道具が渡す。省くと、そのまま
 * @param {{ name?: ((thing: never) => unknown) | null }} [options]
 *   name は、ものの値から、呼び名を作る関数（試し書き: 語の一式・段 1）。コアが呼んで、文字にして運ぶ（アダプターは、関数を見ない）。
 *   同じものの別の形に書いたら、あとに書いたものを使う。ものの種類の表示名は、ここではなく、形のスキーマの title に書く
 * @returns {TSchema} attach が返したスキーマ
 * @throws 名前が、名前の形でないとき。すでに宣言したものでない値を渡したとき。attach がスキーマを返さないとき。name が関数でないとき
 */
export function entityOf(subject, attach, standardOf = (schema) => schema, prepare = (condition) => condition, { name: naming = null } = {}) {
  const name = typeof subject === 'string' ? subject : entityNameOf(subject)
  if (name === undefined) throw new Error(`${ENTITY} の1つ目には、名前か、すでに宣言したものを渡します`)
  assertName(`${ENTITY} `, name)
  if (naming !== null && typeof naming !== 'function') throw new Error(`${ENTITY} ${name} の name は、ものの値を受け取って、呼び名を返す関数です`)
  const schema = attach(Object.freeze({ [ENTITY_KEY]: name }))
  if (!isHandleLike(schema)) throw new Error(`${ENTITY} ${name} には、名前を載せたスキーマが要ります`)
  const pointed = { name, standard: () => standardOf(schema), prepare }
  entities.set(schema, pointed)
  enroll(declaredEntities, name, pointed)
  if (naming !== null) enroll((computing ?? building)?.namings ?? sharedNamings, name, naming)
  return schema
}

/**
 * @param {Registry} registry
 * @param {string} entityName ものの名前
 * @returns {((thing: never) => unknown) | undefined} 呼び名を作る関数。この app の中で宣言したものが先、無ければ、最上位で宣言したもの
 */
const namingOf = (registry, entityName) => registry.namings.get(entityName) ?? sharedNamings.get(entityName)

/**
 * ものの呼び名。作者の関数（entity の name）を呼んで、文字にする。
 * @param {Registry} registry
 * @param {string} entityName ものの名前
 * @param {unknown} thing ものの値
 * @returns {string | null} 呼び名を宣言していないもの、値が object でないとき、関数が失敗したか、空の文字を返したときは null
 */
function nameOfThing(registry, entityName, thing) {
  const naming = namingOf(registry, entityName)
  if (naming === undefined || !isRecord(thing)) return null
  try {
    const named = naming(/** @type {never} */ (thing))
    return named === null || named === undefined || String(named) === '' ? null : String(named)
  } catch {
    // NOTE: 呼び名は、描画の側の飾り。作者の関数の失敗で、読むことや実行を止めない
    return null
  }
}

/**
 * ものの種類の表示名。ものの形のスキーマの title（標準のキー）。呼び名（name）を宣言したものだけ、読む。
 * 同じものの形が、いくつもあるときは、そのものを含む状態のうち、呼び出し元に見えているもの（内部の呼び出しは、すべて）の形を、宣言の順に見て、最初に title を持つもの。
 * @param {Registry} registry
 * @param {string} entityName ものの名前
 * @param {RunCaller} caller
 * @returns {string | null} 呼び名を宣言していないものと、title を持つ形が見えていないものは null
 */
function kindLabelOf(registry, entityName, caller) {
  if (namingOf(registry, entityName) === undefined) return null
  /** @param {Shape} shape @returns {string | null} */
  const labelIn = (shape) => {
    if ((shape.kind === 'object' || shape.kind === 'variant') && shape.entity === entityName && shape.label !== null) return shape.label
    const inner = shape.kind === 'optional' ? [shape.inner] : shape.kind === 'object' ? shape.fields.map((field) => field.shape)
      : shape.kind === 'variant' ? shape.cases.map((found) => found.shape) : shape.kind === 'list' ? [shape.item] : shape.kind === 'record' ? [shape.value] : []
    return inner.map(labelIn).find((label) => label !== null) ?? null
  }
  const holders = holdersIn(registry, entityName).filter(({ holder }) => caller === INTERNAL_CALLER || isPresentedTo(holder, caller))
  return holders.map(({ holder }) => labelIn(holder.slot().shape)).find((label) => label !== null) ?? null
}

/**
 * 関数で確かめる条件を作る。ものを指す入力 ref(もの, 表示名, ...条件) の、3つ目からあとに並べる。宣言（形を狭めたスキーマ）で書けない条件のためのもの。
 * 説明文は、人と LLM が読む文章で、表現の JSON Schema・cli のヘルプ・webmcp の説明・断るときの文言に、そのまま出る。
 * 関数は、コアが、指したもの1つだけを渡して呼ぶ（状態と呼び出し元は渡さない）。操作を呼んだときと、実行できるか・いま指せるものを聞かれたとき
 * （画面の描画の中を含む）に走るので、指したものだけから決まる、速い、副作用の無い関数にする。
 * @template TThing ものの値の型。ref に並べて書けば、ものの形から付く
 * @template {string} TDescription
 * @param {TDescription extends '' ? never : TDescription} description 説明文。空にできない
 * @param {(thing: TThing) => boolean} test 指したもの1つを受け取り、真偽を、同期に返す
 * @returns {Check<TThing>}
 * @throws 説明文が、空でない文字列でないとき。2つ目が関数でないとき、async 関数のとき
 */
export function check(description, test) {
  if (typeof description !== 'string' || description.trim() === '') throw new Error(`${CHECK} の1つ目には、説明文（人と LLM が読む文章。空にできません）を渡します`)
  if (typeof test !== 'function') throw new Error(`${CHECK}「${description}」の2つ目には、指したもの1つを受け取って、真偽を返す関数を渡します`)
  if (Object.prototype.toString.call(test).startsWith('[object Async')) throw new Error(`${CHECK}「${description}」の関数は、真偽を、同期に返します（async 関数は書けません）`)
  /** @type {Check<TThing>} */
  const part = Object.freeze({ description, test })
  checkParts.add(part)
  return part
}

/** @param {unknown} value @returns {value is Check<never>} */
const isCheck = (value) => typeof value === 'object' && value !== null && checkParts.has(value)

/**
 * 条件のスキーマの中に、関数の検査（refine・check・narrow・transform など）を見つけたときの例外を作る。
 * スキーマの中を見られるのは、検証ライブラリごとの道具（schema/*.js）だけなので、道具が、ref の条件を受け取ったときに使う。
 * @param {string} found 見つけた検査の呼び名
 * @returns {Error}
 */
export const functionInCondition = (found) => new Error(
  `ref の条件のスキーマに、関数の検査（${found}）は書けません。コアが確かめるのは、JSON Schema に直した条件で、関数の検査は、そこに残りません。関数で確かめる条件は、${CHECK}(説明文, 関数) で書きます`,
)

/**
 * ものを指す入力の鍵。入力の文字列の項目のメタデータに展開して渡す。
 * 運ぶのは、ものの名前と、指すものの条件。宣言したものかどうかは、操作の入力を読むときに確かめる。
 * 試し書き（第6版）: 指すのは、必ず、もの。一覧の状態を渡す書き方（ref(状態)）は、無い（例外）。操作は、そのものが出る、すべての一覧に付く。
 * 条件は「この入力は、これらの条件に、すべて合うものを指す」と読む。並べられるのは、ものの形を狭めたスキーマ（宣言の条件）と、check(説明文, 関数)。
 * 宣言の条件は、JSON Schema に直して運び、コアが、その JSON Schema で、ものの値を確かめる（検証ライブラリの検証には通さない）。
 * check は、説明文を運ぶ（項目の、標準の description と、目印の独自キー）。関数は、ここで覚え、操作の入力を読むときに、ものの名前と説明文から引く。
 * @param {object} handle もの（entity が返したスキーマ）
 * @param {readonly unknown[]} [conditions] 指すものの条件の並び。省く（空も同じ）と、条件なし
 * @returns {Readonly<Record<string, unknown>>} x-entity-ref
 *   （宣言の条件を書いたら x-entity-condition も、check を書いたら description と x-entity-check も）
 * @throws ものでないとき（状態を渡したときは、ものを宣言して、それを指すように言う）。
 *   条件が、スキーマでも check でもないとき、JSON Schema が項目の決まった object にならないとき、コアが読めない狭め方のとき、ものの形に無い項目を書いたとき。
 *   同じ説明文の check を、2つ並べたとき
 */
export function refTo(handle, conditions = []) {
  const pointed = isHandleLike(handle) ? entities.get(handle) : undefined
  if (pointed === undefined) {
    const given = isHandleLike(handle) && stateHandles.has(handle) ? `（渡されたのは、状態 ${/** @type {StateHandle} */ (handle).name}）` : ''
    throw new Error(`ref の1つ目には、もの（${ENTITY} が返した値）を渡します${given}。一覧の項目を指すには、項目の形を ${ENTITY}(名前, 形) で宣言して、状態のスキーマに置き、ref(もの, 表示名, ...条件) で、そのものを指します`)
  }
  const checks = conditions.filter(isCheck)
  const computed = conditions.filter(isDerived)
  const declared = conditions.filter((condition) => !isCheck(condition) && !isDerived(condition)).map((condition) => declareCondition(pointed, condition))
  const descriptions = checks.map((part) => part.description)
  const repeated = descriptions.find((description, index) => descriptions.indexOf(description) !== index)
  if (repeated !== undefined) throw new Error(`ref(${pointed.name}, …) の条件に、同じ説明文の ${CHECK}（${repeated}）が、2つあります`)
  for (const part of checks) rememberCheck(pointed.name, part)
  return Object.freeze({
    [ENTITY_REF_KEY]: pointed.name,
    // 並べた宣言の条件は、すべて満たすこと。2つ以上なら、JSON Schema の allOf にまとめる
    ...(declared.length === 0 ? {} : { [ENTITY_CONDITION_KEY]: declared.length === 1 ? declared[0] : Object.freeze({ allOf: Object.freeze(declared) }) }),
    // 関数の条件は、説明文だけが外へ出る。標準の description（どの読み手も読める）と、宣言に出ていない条件があることの目印（説明文の並び）
    ...(checks.length === 0 ? {} : { description: descriptions.join('、'), [ENTITY_CHECK_KEY]: Object.freeze(descriptions) }),
    // derived で決める条件は、番号だけを運ぶ（スキーマは、呼び出し元と状態で変わるので、ここでは決まらない）。表現には、その時の条件が、x-entity-condition に出る
    ...(computed.length === 0 ? {} : { [ENTITY_DERIVED_KEY]: Object.freeze(computed.map((part) => rememberDynamic(pointed, part))) }),
  })
}

/**
 * ref に並べた、derived で決める条件を覚えて、番号を返す。操作の入力を読むときに、入力の JSON Schema に出た番号から引く（derived は、JSON Schema では運べない）。
 * @param {Pointed} pointed 指すもの
 * @param {Derived<unknown>} part
 * @returns {number} 同じものに、同じ derived を並べたら、同じ番号（derived の計算の中に書いた ref は、計算のたびに作り直される）
 * @throws app の build の外で書いたとき
 */
function rememberDynamic(pointed, part) {
  const registry = computing ?? building
  if (registry === null) throw new Error(`ref(${pointed.name}, …) の条件の derived は、app の build の中で書きます`)
  const subject = `もの ${pointed.name} の形`
  for (const [number, known] of registry.dynamics) {
    if (known.part === part && known.subject === subject) return number
  }
  dynamicSequence += 1
  registry.dynamics.set(dynamicSequence, {
    part, where: `ref(${pointed.name}, …) の条件の derived が返したスキーマ`, subject, known: () => fieldKeysOf(pointed), prepare: pointed.prepare,
  })
  return dynamicSequence
}

/**
 * ものを指す入力に並べた、宣言の条件（形を狭めたスキーマ）1つを確かめて、JSON Schema にする。
 * @param {Pointed} pointed 指すもの（ref の1つ目に渡した形）
 * @param {unknown} condition 作者が ref に並べたスキーマ
 * @returns {JsonSchema} 条件の JSON Schema。入力の項目のメタデータに載せる
 * @throws スキーマでないとき、JSON Schema が項目の決まった object（か、その「または」）にならないとき、コアが読めない狭め方のとき、ものの形に無い項目を書いたとき
 */
function declareCondition(pointed, condition) {
  const where = `ref(${pointed.name}, …) の条件`
  const narrowed = narrowedCondition(where, condition)
  assertKnownFields(where, narrowed, `もの ${pointed.name} の形`, fieldKeysOf(pointed))
  return narrowed.json
}

/**
 * 形を狭めたスキーマ1つを、JSON Schema に直して読む。ref に並べた条件、present の where、それらに書いた derived が返したスキーマが、ここを通る。
 * @param {string} where 例外の文言に出す、置いた場所
 * @param {unknown} schema 形を狭めたスキーマ。検証ライブラリの never（どれにも合わない）も受ける
 * @returns {Condition}
 * @throws スキーマでないとき、JSON Schema が項目の決まった object（か、その「または」）にならないとき、コアが読めない狭め方のとき
 */
function narrowedCondition(where, schema) {
  assertSchema(where, schema)
  // 入力側で読む。出力側は、書いていない項目を禁じる JSON Schema にするライブラリがある（条件は、ものの項目の一部だけを言う）
  const json = frozenClone(withoutDialect(jsonSchemaOf(where, schema, 'input')))
  const objects = isNothing(json) ? [] : Array.isArray(json.anyOf) ? json.anyOf : [json]
  if (!objects.every((object) => isRecord(object) && object.type === 'object' && isRecord(object.properties) && Object.keys(object.properties).length > 0)) {
    throw new Error(`${where} は、ものの形を狭めたスキーマ（項目を1つ以上書いた object）にします`)
  }
  try {
    return { json, requirements: requirementsOf(json) }
  } catch (error) {
    throw new Error(`${where} の ${messageOf(error)}。関数で確かめる条件は、${CHECK}(説明文, 関数) で書きます`)
  }
}

/**
 * @param {string} where 例外の文言に出す、条件を置いた場所
 * @param {Condition} condition 読んだ条件
 * @param {string} subject 例外の文言に出す、狭められる相手の呼び名（「もの x の形」「state x の要素の形」）
 * @param {readonly string[]} known その相手の形にある項目の名前
 * @throws 条件に、その形に無い項目を書いたとき
 */
function assertKnownFields(where, condition, subject, known) {
  const written = [...new Set(condition.requirements.flatMap(({ narrowing }) => (
    narrowing.kind === 'anyOf' ? narrowing.options.flat().map((one) => one.key) : narrowing.kind === 'none' ? [] : [narrowing.key])))]
  const unknown = written.filter((key) => !known.includes(key))
  if (unknown.length > 0) throw new Error(`${where} に書いた項目 ${unknown.join('、')} は、${subject}にありません（ある項目: ${known.join('、')}）`)
}

/**
 * @param {Shape} shape
 * @returns {string[]} 項目の決まった object か、種類ごとに形の違う object の並びの、項目の名前（同じ名前は一度だけ）。ほかの形は空
 */
function fieldKeys(shape) {
  const forms = shape.kind === 'object' ? [shape] : shape.kind === 'variant' ? shape.cases.map((found) => found.shape) : []
  return [...new Set(forms.flatMap((object) => object.fields.map((field) => field.key)))]
}

/**
 * @param {Pointed} pointed
 * @returns {string[]} ものの形にある項目の名前。外へ出さない項目（writeOnly）も入る
 */
function fieldKeysOf(pointed) {
  const form = pointed.standard()
  assertSchema(`${ENTITY} ${pointed.name}`, form)
  return fieldKeys(unwrap(shapeOf(jsonSchemaOf(`${ENTITY} ${pointed.name}`, form, 'output'))))
}

/** @param {string} entityName ものの名前 @param {string} description 説明文 @returns {string} check を引く鍵 */
const checkKey = (entityName, description) => `${entityName} ${description}`

/**
 * ref に並べた check を覚える。操作の入力を読むときに、入力の JSON Schema に出た、ものの名前と説明文から引く（関数は、JSON Schema では運べない）。
 * app の build と derived の計算の中で並べたものは、その app が、外（モジュールの最上位）で並べたものは、プロセスに1つの表が覚える。
 * @param {string} entityName 指すものの名前
 * @param {Check<never>} part
 * @throws build の中で、同じものの、同じ説明文の check を、別の関数で宣言したとき（どちらで確かめるかが、決まらない）
 */
function rememberCheck(entityName, part) {
  const key = checkKey(entityName, part.description)
  // derived の計算は、依存先が変わるたびに走り、その中に書いた check は、毎回、新しい関数になる。置き換える
  if (computing === null && building !== null && (building.checks.get(key) ?? part) !== part) {
    throw new Error(`もの ${entityName} の ${CHECK}「${part.description}」を、別の関数で、もう一度宣言しています。同じ条件は、1つの変数に入れて使い回し、別の条件は、説明文を変えます`)
  }
  enroll((computing ?? building)?.checks ?? sharedChecks, key, part)
}

/**
 * @template TSchema
 * @typedef {TSchema extends Derived<infer TComputed> ? import('./standard.js').OutputOf<TComputed> : import('./standard.js').OutputOf<TSchema>} ValueOf
 *   スキーマ（か、それを返す derived）が受け入れた値の型
 */

/**
 * @template TPages
 * @typedef {TPages extends readonly [typeof before, typeof after] ? Page
 *   : TPages extends readonly [typeof after] ? { before: null, after: string | null } : { before: null, after: null }} PageOf
 *   読む関数が受け取るページの型。宣言していない向きは、いつも null
 */

/**
 * @typedef {(change?: { value: unknown } | { before: readonly unknown[] }) => void} Tell
 *   外から届いた変化を、コアへ知らせる関数。何も渡さないと「古くなった」（見ているセッションの覚えに、古くなった印が付く。コアは、読み直さない）。
 *   { value } は、新しい値。{ before: 項目の並び } は、先頭の手前に届いた項目（pages に before を書いた一覧だけ）
 */

/**
 * @template TInput
 * @template TPages
 * @typedef {object} ExternalOptions 外から読む状態の選択肢。input・pages・watch・when のどれか1つでも書くか、read を async 関数で書くと、外から読む状態になる
 * @property {TInput} [input]
 *   読むための引数のスキーマ。操作の input と同じ書き方（項目の決まった object。ものを指す入力は ref）。
 *   read の1つ目に、検証と、ものを指す入力の解決を済ませた値が渡る
 * @property {TPages} [pages]
 *   続きのある一覧の、続きの向き。[after]（末尾の先に続く）か、[before, after]（先頭の手前にも続く）。before・after は、コアの定数。
 *   書けるのは、見分ける項目（x-key）を持つ一覧だけ。read の2つ目に { before, after } が渡る（どちらも、項目を見分ける値か null）。
 *   空の並びを返すと、その向きは終わり
 * @property {Derived<unknown> | null} [when] 読める条件。操作の when と同じ（derived だけ。呼び出し元に依れる）。偽なら、読まずに断る
 * @property {(input: [TInput] extends [undefined] ? Record<string, never> : ValueOf<TInput>, page: PageOf<TPages>) => unknown} read
 *   外から値を読む関数。値か、値に解決する Promise を返す。断るときは、refuse(…) で作った断りを投げる
 * @property {(input: [TInput] extends [undefined] ? Record<string, never> : ValueOf<TInput>, tell: Tell) => (() => void)} [watch]
 *   外から届く変化を受ける口。受け始めて、止める関数を返す。コアは、その引数で見ているセッションが1つ以上あるあいだだけ呼び、0 になったら、止める関数を呼ぶ
 */

/**
 * 読める対象を宣言する。
 * 一覧（object の配列）の要素の項目に x-key: true（itemKey）を付けると、それが項目を見分ける項目（key）になる。
 * 試し書き（語の一式・段 1）: 選択肢に input・pages・watch・when のどれか1つでも書くか、read を async 関数で書くと、外から読む状態になる。
 * 外から読む状態は、セッションの読む口（load）で、引数とページを渡して、非同期に読む。読んだ値は、セッションごとに、コアが覚える（アプリの状態の置き場は、持たない）。
 * 引数が、もの X を指す入力1つだけで、スキーマが、X の別の形（entity(すでに宣言したもの, 形)）である状態は、「X の、その形を読む状態」になる。
 * 操作の ref の条件が、手元のものに無い項目についてのものなら、コアは、実行の前に、その形を読む状態を読んでから、条件を確かめる。
 * NOTE: 型の上では、関数の read を受ける形（外から読む状態の選択肢。同期の read も、引数を受け取らない関数として、これに合う）を先に、
 * derived の read を受ける形を後に並べる。逆に並べると、read の引数の型が、先の形（引数なし）で決まってしまい、引数とページに型が付かない
 * @template {Schema | Derived<Schema> | undefined} [TInput=undefined]
 * @template {readonly [typeof after] | readonly [typeof before, typeof after] | undefined} [TPages=undefined]
 * @overload
 * @param {string} name
 * @param {Schema | Derived<Schema>} schema
 * @param {ExternalOptions<TInput, TPages>} options
 * @returns {StateHandle}
 */
/**
 * @overload
 * @param {string} name
 * @param {Schema | Derived<Schema>} schema
 * @param {{ read: Derived<unknown> }} options read を derived で書く（同期の read の状態だけ）
 * @returns {StateHandle}
 */
/**
 * @param {string} name
 * @param {Schema | Derived<Schema>} schema
 * @param {{ read: unknown, input?: unknown, pages?: unknown, watch?: unknown, when?: unknown }} options
 * @returns {StateHandle}
 * @throws read が関数でも derived でもないとき。外から読む状態で、read が derived のとき、when が derived でないとき、watch が関数でないとき、
 *   pages が [after] でも [before, after] でもないとき、pages を、見分ける項目の無い状態に書いたとき、引数に before・after という項目を書いたとき
 */
export function state(name, schema, options = /** @type {{ read: unknown }} */ ({})) {
  const registry = currentRegistry()
  const { read, input, pages, watch, when = null } = options
  if (typeof read !== 'function' && !isDerived(read)) throw new Error(`state ${name} には read（関数か derived）が必要です`)
  assertCallerFree(`state ${name} の read`, read)
  const isExternal = input !== undefined || pages !== undefined || watch !== undefined || options.when !== undefined || isAsyncFunction(read)
  const directions = pages === undefined ? [] : pagesOf(name, pages)
  const where = `state ${name} の schema`
  const slot = schemaSlot(where, schema, 'output', (shape) => {
    assertNoRefs(where, shape)
    keyOf(name, shape)
    heldInShape(where, shape)
    if (directions.length > 0 && pageKeyOf(name, shape) === null) throw new Error(`state ${name} の pages は、見分ける項目（x-key）を持つ一覧にだけ書けます`)
  })
  /** @type {StateHandle} */
  const handle = Object.freeze({ type: 'state', name })
  stateHandles.add(handle)
  if (!isExternal) {
    const readNow = isDerived(read) ? read.compute : /** @type {() => unknown} */ (read)
    register(registry, handle, {
      type: 'state',
      name,
      slot,
      read: () => {
        const value = readNow()
        if (!isThenable(value)) return value
        // NOTE: 返された Promise は待たない。拒否されても、捕まえられない拒否にしない
        void Promise.resolve(value).catch(() => {})
        throw new Error(`state ${name} の read が、Promise を返しました。外から読む状態は、read を async 関数で書きます`)
      },
      sources: isDerived(read) ? derivedSources.get(read) ?? [] : [],
      external: null,
      settled: null,
      byCaller: false,
      depends: [],
      presentation: null,
    })
    return handle
  }
  if (isDerived(read)) throw new Error(`state ${name}: 外から読む状態の read は、関数で書きます（derived では書けません）`)
  if (when !== null && !isDerived(when)) throw new Error(`state ${name} の when は、derived です`)
  if (watch !== undefined && typeof watch !== 'function') throw new Error(`state ${name} の watch は、(引数, tell) を受け取って、止める関数を返す関数です`)
  const inputWhere = `state ${name} の input`
  /** @type {External} */
  const external = {
    input: null,
    inputFixed: !isDerived(input),
    pages: directions,
    read: /** @type {External['read']} */ (read),
    watch: watch === undefined ? null : /** @type {NonNullable<External['watch']>} */ (watch),
  }
  /** @type {StateEntry} */
  const entry = {
    type: 'state',
    name,
    slot,
    read: () => { throw new Error(`state ${name} は、外から読む状態です。同期には読めません（セッションの load で読みます）`) },
    sources: [],
    external,
    settled: isDerived(when) ? when.compute : null,
    byCaller: isDerived(when) && callerParts.has(when),
    depends: isDerived(when) ? derivedSources.get(when) ?? [] : [],
    presentation: null,
  }
  external.input = input === undefined || input === null ? null : schemaSlot(inputWhere, input, 'input', (shape) => {
    const refs = inputRefs(registry, inputWhere, shape)
    assertRefsShown(registry, entry, refs)
    const reserved = directions.length === 0 || shape.kind !== 'object' ? undefined : shape.fields.find((field) => PAGE_WORDS.some((word) => word === field.key))
    if (reserved !== undefined) throw new Error(`${inputWhere} に、${reserved.key} という項目は書けません（pages を書いた状態では、続きを読むときの値の名前に使います）`)
  })
  register(registry, handle, entry)
  return handle
}

/** 続きの向きの、外へ出す名前。セッションの読む口のページの鍵と、表現（describe）の pages が、この名前を使う */
const PAGE_WORDS = /** @type {const} */ (['before', 'after'])

/**
 * @param {string} name 状態の名前
 * @param {unknown} pages 作者が pages に書いたもの
 * @returns {Toward[]} 続きの向き
 * @throws [after] でも [before, after] でもないとき
 */
function pagesOf(name, pages) {
  const written = Array.isArray(pages) ? pages : []
  if (written.length === 1 && written[0] === after) return ['after']
  if (written.length === 2 && written[0] === before && written[1] === after) return ['before', 'after']
  throw new Error(`state ${name} の pages は、[after]（末尾の先に続く）か、[before, after]（先頭の手前にも続く）です。before・after は、コアの定数で書きます`)
}

/** @param {unknown} value @returns {boolean} async 関数か */
const isAsyncFunction = (value) => typeof value === 'function' && Object.prototype.toString.call(value) === '[object AsyncFunction]'

/**
 * 外にあって読む関数を持たない対象を、名前だけ宣言する。
 * @param {string} name
 * @returns {TargetHandle}
 */
export function target(name) {
  const registry = currentRegistry()
  /** @type {TargetHandle} */
  const handle = Object.freeze({ type: 'target', name })
  register(registry, handle, { type: 'target', name })
  return handle
}

/**
 * changes の項目を「外から読み直すだけで、外は変えない」と書く。そのまま書いた項目は「変える」。
 * 書けるのは operation の changes の中だけ。渡したものがこの app の state かどうかは、
 * operation が、changes の何番目かを添えて確かめる（ここでは、どの操作の何番目かが分からない）。
 * @param {StateHandle} stateHandle state(...) が返したハンドル。target は読む関数を持たないので渡せない
 * @returns {Reread}
 */
export function reread(stateHandle) {
  /** @type {Reread} */
  const part = Object.freeze({ subject: stateHandle })
  rereadParts.add(part)
  return part
}

/**
 * 操作の結果が、一覧の状態の項目であることを書く。書けるのは operation の yields だけ。
 * 結果の形は、その一覧の要素の形になる（一覧のスキーマが derived なら、読むたびに、そのときの要素の形）。
 * 渡したものが、この app の、key を持つ一覧の状態かどうかは、operation が、どの操作の yields かを添えて確かめる
 * （ここでは、どの操作に書かれたかが分からない）。changes にその一覧を書いているかは問わない。
 * @param {StateHandle} stateHandle state(...) が返したハンドル。要素の項目に x-key を付けた一覧
 * @returns {ItemOf}
 */
export function itemOf(stateHandle) {
  /** @type {ItemOf} */
  const part = Object.freeze({ list: stateHandle })
  itemParts.add(part)
  return part
}

/**
 * 操作の結果を、そのまま入力に渡せる操作。結果のもの（resultOf）を、入力の項目が指している（refs）操作。
 * その操作自身も、当てはまれば入る。結果が、ものでない操作は、空になる（yields に itemOf(一覧) と書いていても、その一覧の要素が、ものでなければ、空）。
 * 結果のものを含む状態が、その呼び出し元に1つも見えていないときも、空になる（渡しても、指す先を探せずに、unresolved_reference で断られる）。
 * @param {readonly View[]} views 1つの呼び出し元の describe() が返したもの。その呼び出し元に見えている操作と状態だけが、相手になる
 * @param {OperationView} view その中の操作
 * @returns {{ operation: string, field: string }[]} 操作の名前と、渡す先の入力の項目の名前。present の順（同じ操作の中は、入力の項目の順）
 */
export function takersOf(views, view) {
  const result = resultOf(view)
  if (result === null || holdersOf(views, result.entity).length === 0) return []
  return views.flatMap((other) => (other.type !== 'operation'
    ? []
    : Object.entries(other.refs).filter(([, ref]) => ref.entity === result.entity).map(([field]) => ({ operation: other.name, field }))))
}

/**
 * その名前のものを含む状態。状態の表現の JSON Schema から読む（一覧の項目、1つの値、入れ子の、どこにあっても数える）。
 * そのものの、別の形を読む状態（引数で指したものの、あとから届く項目を返す状態）は、数えない（ものの実体が在る所ではない）。
 * @param {readonly View[]} views 1つの呼び出し元の describe() が返したもの。その呼び出し元に見えている状態だけが、相手になる
 * @param {string} name ものの名前
 * @returns {{ state: string, key: string }[]} 状態の名前と、ものの見分ける項目の名前。present の順
 */
export function holdersOf(views, name) {
  return views.flatMap((view) => (view.type !== 'state' || view.external?.of?.entity === name
    ? []
    : heldIn(`state ${view.name} の schema`, view.schema).filter((held) => held.name === name).map((held) => ({ state: view.name, key: held.key }))))
}

/**
 * 操作の結果が、どのものか。結果の JSON Schema から読む（結果が、ものそのものか、ものの配列のとき）。
 * @param {OperationView} view
 * @returns {{ entity: string, key: string, many: boolean } | null} ものの名前と、見分ける項目の名前。many は、結果が配列か。ものでなければ null
 */
export function resultOf(view) {
  if (view.yields === null) return null
  const shape = unwrap(shapeOf(view.yields))
  const one = shape.kind === 'list' ? unwrap(shape.item) : shape
  if ((one.kind !== 'object' && one.kind !== 'variant') || one.entity === undefined) return null
  const [held] = heldIn(`operation ${view.name} の yields`, view.yields)
  return { entity: one.entity, key: held.key, many: shape.kind === 'list' }
}

/**
 * 操作が、どのものの操作か。入力の、ものを1つ指す項目のうち、最初に書いたもの。
 * NOTE: 2つのものを指す操作の「主」を書く語は無いので、入力に書いた順で決めている（試し書きの仮の決まり）
 * @param {OperationView} view
 * @returns {{ field: string, entity: string } | null} 入力の項目の名前と、ものの名前。ものを1つ指す項目が無ければ null
 */
export function subjectOf(view) {
  for (const [field, ref] of Object.entries(view.refs)) {
    if (!ref.many) return { field, entity: ref.entity }
  }
  return null
}

/**
 * @typedef {{ entity: string, key: string, members: { operation: string, field: string }[] }} ExclusiveSet
 *   同じ事実についての、排他な操作の組。entity は、ものの名前。key は、そのものの項目の名前（事実）。
 *   members は、組の操作と、そのものを指す入力の名前（present の順）
 */

/**
 * 同じ事実についての、排他な操作の組（試し書き: 語の一式・段 2。作者は、何も足さない）。表現（describe）から読む。
 * 組に入るのは、次のすべてに合う操作。済むと成り立つこと（ensures）を、ものを1つ指す入力（最初に書いたもの。subjectOf と同じ決まり）に書いている。
 * その入力に、ものの同じ項目についての条件を書いている。ensures をスキーマで書いた操作は、その項目を、ensures に書いている（関数で書いた操作は、問わない）。
 * そのうえで、2つ以上の操作の、その項目についての条件が、どの2つも、重ならない（同時には、合わない）とき、組になる。重なる条件が1つでもあれば、組にしない。
 * 重ならないと言えるのは、値（等しい・どれか・値が無い）どうしと、値が無いと、値がある（null でない値を求める条件すべて）のあいだだけ。
 * @param {readonly View[]} views 1つの呼び出し元の describe() が返したもの
 * @returns {ExclusiveSet[]} 最初の操作が出た順（present の順）
 */
export function exclusiveSetsOf(views) {
  /** @type {Map<string, { entity: string, key: string, members: { operation: string, field: string, allowed: readonly unknown[] | null }[] }>} */
  const found = new Map()
  for (const view of views) {
    if (view.type !== 'operation' || view.ensures === undefined) continue
    const subject = subjectOf(view)
    const ensured = subject === null ? undefined : view.ensures[subject.field]
    const condition = subject === null ? undefined : view.refs[subject.field].condition
    if (subject === null || ensured === undefined || condition === undefined) continue
    const ensuredKeys = 'condition' in ensured ? narrowingsOf(ensured.condition).flatMap(narrowedKeys) : null
    /** @type {Map<string, (readonly unknown[] | null)[]>} ものの項目から、その項目についての狭め方（合う値の並び。null は、null でない値すべて）へ */
    const byKey = new Map()
    for (const narrowing of narrowingsOf(condition)) {
      if (narrowing.kind === 'anyOf' || narrowing.kind === 'none') continue
      const allowed = narrowing.kind === 'equals' ? [narrowing.value] : narrowing.kind === 'oneOf' ? narrowing.values : narrowing.kind === 'absent' ? [null] : null
      byKey.set(narrowing.key, [...byKey.get(narrowing.key) ?? [], allowed])
    }
    for (const [key, alloweds] of byKey) {
      if (ensuredKeys !== null && !ensuredKeys.includes(key)) continue
      const id = `${subject.entity} ${key}`
      const set = found.get(id) ?? { entity: subject.entity, key, members: [] }
      found.set(id, set)
      // 同じ項目に、条件を2つ以上並べた操作は、値で言ったものを使う（すべて満たすので、どれか1つより狭い）
      set.members.push({ operation: view.name, field: subject.field, allowed: alloweds.find((allowed) => allowed !== null) ?? null })
    }
  }
  /** @param {readonly unknown[] | null} left @param {readonly unknown[] | null} right @returns {boolean} 同時には、合わないか */
  const apart = (left, right) => (left === null ? right !== null && right.every((value) => value === null)
    : right === null ? left.every((value) => value === null) : !left.some((value) => right.includes(value)))
  return [...found.values()]
    .filter((set) => set.members.length > 1 && set.members.every((member, index) => set.members.slice(index + 1).every((other) => apart(member.allowed, other.allowed))))
    .map((set) => ({ entity: set.entity, key: set.key, members: set.members.map(({ operation: name, field }) => ({ operation: name, field })) }))
}

/**
 * 操作が変える対象の名前。外から読み直すだけの項目は入らない。
 * 変え方（how）を解釈するのはここだけ。あとから足した変え方は、ここを直すまで、変えるものとして扱う。
 * @param {{ readonly changes: readonly Readonly<Change>[] }} view 操作の表現（OperationView）か、その changes を持つもの
 * @returns {string[]} 宣言に書いた順
 */
export const changedNames = (view) => view.changes.filter((change) => change.how !== REREAD).map((change) => change.name)

/**
 * 読むだけの操作か。
 * @param {{ readonly changes: readonly Readonly<Change>[] }} view
 * @returns {boolean} changes が、読み直しの項目だけ（空を含む）のとき真
 */
export const isReadOnly = (view) => changedNames(view).length === 0

/**
 * 操作が、外から読み直すだけの状態の名前。配置を決めるための事実と、アダプターが「この状態を読み直す操作」を知るために使う。
 * @param {{ readonly changes: readonly Readonly<Change>[] }} view 操作の表現（OperationView）か、その changes を持つもの
 * @returns {string[]} 宣言に書いた順
 */
export const rereadNames = (view) => view.changes.filter((change) => change.how === REREAD).map((change) => change.name)

/**
 * @template TInput 操作の input に書いたもの（スキーマか、それを返す derived か、null）
 * @typedef {TInput extends Schema | Derived<Schema> ? ValueOf<TInput> : Record<string, never>} InputOf
 *   操作の入力の値の型。ものを指す入力は、コアが解決した、ものの値
 */

/**
 * @template TThing ものの値の型
 * @typedef {{ readonly '~standard': { readonly types?: { readonly output: Partial<TThing> } | undefined } }} NarrowedSchema
 *   ものの形を狭めたスキーマ。通す値が、ものの項目の一部だけを持つ（ものの形に無い項目だけを書いたスキーマは、型の誤りになる）
 */

/**
 * @template TInput
 * @typedef {{ [TField in keyof InputOf<TInput>]?:
 *   NarrowedSchema<InputOf<TInput>[TField] extends readonly (infer TOne)[] ? TOne : InputOf<TInput>[TField]>
 *   | ((input: InputOf<TInput>) => NarrowedSchema<InputOf<TInput>[TField] extends readonly (infer TOne)[] ? TOne : InputOf<TInput>[TField]>) }} EnsuresOf
 *   操作の ensures の型。鍵は、入力の項目名（入力に無い項目は、型の誤り）。値は、その入力が指すものの形を狭めたスキーマか、入力を受けて、それを返す関数
 */

/**
 * 操作の ensures に書かれたものの、形だけを確かめる（どの入力が、どのものを指すかは、入力のスキーマを読むときに確かめる）。
 * @param {string} name 操作の名前
 * @param {unknown} ensures
 * @throws 項目名から、スキーマか関数への対応でないとき。derived・check を書いたとき
 */
function assertEnsuresWritten(name, ensures) {
  const form = '{ ものを指す入力の名前: 形を狭めたスキーマ（か、入力を受けて、それを返す関数） }'
  if (!isRecord(ensures) || '~standard' in ensures || Object.keys(ensures).length === 0) throw new Error(`operation ${name} の ensures は、${form} で書きます`)
  for (const [field, written] of Object.entries(ensures)) {
    if (isDerived(written)) throw new Error(`operation ${name} の ensures の ${field} は、derived では書けません。入力に依る事実は、入力を受ける関数で書きます`)
    if (isCheck(written)) throw new Error(`operation ${name} の ensures の ${field} は、${CHECK} では書けません。済むと成り立つことは、形を狭めたスキーマで書きます`)
    if (!isHandleLike(written)) throw new Error(`operation ${name} の ensures の ${field} は、形を狭めたスキーマか、入力を受けて、それを返す関数です`)
  }
}

/**
 * 操作の confirm に書かれたものを、問いの文を答える関数にする。
 * @param {string} where 例外の文言に出す、置いた場所
 * @param {string | Derived<string> | ((input: never) => unknown)} declared 文字か、derived か、入力を受けて、問いの文か null を返す関数
 * @returns {NonNullable<OperationEntry['confirm']>}
 */
function confirmOf(where, declared) {
  if (typeof declared === 'function') return { fixed: null, ask: /** @type {(input: Record<string, unknown>) => unknown} */ (declared) }
  const fixed = textSlot(where, declared)
  return { fixed, ask: fixed }
}

/**
 * 確かめの問いの文。作者の confirm を、検証と解決を済ませた入力で呼ぶ。
 * @param {OperationEntry} entry
 * @param {Record<string, unknown>} input run に渡すのと同じ入力
 * @returns {string | null} 確かめないなら null
 * @throws confirm が、文字でも null でもないものを返したとき
 */
function questionOf(entry, input) {
  if (entry.confirm === null) return null
  const asked = entry.confirm.ask(input)
  if (asked === null || asked === undefined) return null
  if (typeof asked !== 'string' || asked === '') throw new Error(`operation ${entry.name} の confirm は、問いの文（空でない文字）か null を返します`)
  return asked
}

/**
 * 操作を宣言する。
 * @template {Schema | Derived<Schema> | null} [TInput=null]
 * @param {string} name
 * @param {object} options
 * @param {TInput} [options.input]
 *   入力全体のスキーマ。JSON Schema が、項目の決まった object になるもの。入力の無い操作は省く（null も同じ）
 * @param {Derived<unknown> | null} [options.when]
 *   実行条件。状態と、呼び出し元に依る条件を、derived で書く（真とみなせる値のあいだ、実行できる）。省く（null も同じ）と、いつでも実行できる。
 *   依存先の状態を変える、ほかの操作が、先に済ませる操作として読まれる（caller は、状態ではないので、caller だけに依る条件には、先に済ませる操作が無い）。
 *   試し書き（第6版）: 依存先に caller を書いた条件が偽のときは、not_permitted（呼び出し元のせい）で断る。状態だけに依る条件は、unavailable。
 *   条件が2つ以上なら、1つの derived の依存先に並べる（配列では書けない）。成り立たないときは、指す先を探すより先に、先に済ませる操作を添えて断る。
 *   試し書き: 指したものに依る条件は、ここには書かない。ものを指す入力（ref(もの, 表示名, ...条件)）の3つ目からあとに書く。
 *   試し書き（第4版）: 関数では書けない（組み立てのときの例外）。呼び出し元に依る条件は、derived([caller], …) で書く
 * @param {readonly (StateHandle | TargetHandle | Reread | object)[]} options.changes
 *   対象ごとの変え方。state / target をそのまま書くと「変える」、reread(state) と書くと「外から読み直すだけで、外は変えない」。
 *   試し書き: もの（entity が返したスキーマ）をそのまま書くと「そのものを変える」。そのものを含む状態が、すべて、変わる対象になる。
 *   読み直しの項目だけ（空を含む）なら、読むだけの操作。同じ対象は一度だけ書く。
 *   書いた中身が、run の実際の振る舞いと合っているかは検査しない
 * @param {Schema | Derived<Schema> | ItemOf | null} [options.yields]
 *   結果の要素のスキーマ。省く（null も同じ）と値なし。itemOf(一覧の状態) と書くと、結果は、その一覧の項目（形は、その一覧の要素の形）
 * @param {EnsuresOf<TInput> | null} [options.ensures]
 *   済むと成り立つこと（試し書き: 語の一式・段 2）。{ ものを指す入力の名前: 形を狭めたスキーマ } か、{ ものを指す入力の名前: (入力) => 形を狭めたスキーマ }。
 *   書き方は、ref に並べる条件と同じ（ものの形に無い項目は、例外）。項目ごとに、1つの値（決まる）か、いくつかの値のどれか（決まらない）を書く。
 *   コアは、最後の結果が出たあと、値が1つに決まる項目は、このセッションの覚え（そのものの、別の形を読む状態の覚え）を、その値に書き換え、
 *   決まらない項目は「まだ分からない」に戻す。指したものが、条件に合わず、合わなかった項目が、ここに書いた項目だけで、どれも、ここに書いた値を、もう満たしていれば、
 *   already_done で断る。run が、書いたとおりにするかは、確かめない
 * @param {string | Derived<string> | ((input: InputOf<TInput>) => string | null) | null} [options.confirm]
 *   実行の前の確かめ（試し書き: 語の一式・段 2）。問いの文。文字か、derived か、入力を受けて、問いの文（確かめないなら null）を返す関数。
 *   確かめ済みの印（Session の invoke の options.confirmed）なしで呼ばれたら、コアは、ほかの確かめ（入力・実行条件・指したものの条件）を通ったあと、
 *   実行せずに、問いの文を付けた断り（confirmation_required）を返す。アプリ内部からの呼び出し（handle.invoke）は、確かめない
 * @param {Run} options.run
 * @returns {OperationHandle}
 * @throws when が derived でないとき（関数、配列を含む）。
 *   ensures が、項目名から、スキーマか関数への対応でないとき。confirm が、文字でも derived でも関数でもないとき、空の文字のとき。
 *   changes が配列でないとき、この app の state / target でない項目があるとき、reread に state でないものを渡したとき、
 *   同じ対象を2回書いたとき。文言に、changes の何番目かが入る。
 *   yields の itemOf に、この app の state でないもの、一覧（object の配列）でない状態、key の無い一覧を渡したとき。文言に、どの操作の yields かが入る
 */
export function operation(name, { input = /** @type {TInput} */ (null), when = null, changes, yields = null, ensures = null, confirm = null, run }) {
  const registry = currentRegistry()
  if (typeof run !== 'function') throw new Error(`operation ${name} には run が必要です`)
  if (ensures !== null) assertEnsuresWritten(name, ensures)
  if (confirm !== null && typeof confirm !== 'function' && !isDerived(confirm) && (typeof confirm !== 'string' || confirm === '')) {
    throw new Error(`operation ${name} の confirm は、問いの文（空でない文字か、derived）か、入力を受けて、問いの文か null を返す関数です`)
  }
  if (when !== null && !isDerived(when)) {
    const hint = Array.isArray(when)
      ? '（配列では書けません。状態の条件が2つ以上なら、1つの derived の依存先に並べ、指したものの条件は、ref の3つ目に書きます）'
      : typeof when === 'function' ? `（関数では書けません。呼び出し元に依る条件は、derived([${CALLER_WORD}], …) で、指したものの条件は、ref の3つ目に書きます）` : ''
    throw new Error(`operation ${name} の when は、derived です${hint}`)
  }
  if (!Array.isArray(changes)) throw new Error(`operation ${name} には changes（state / target / ${REREAD}(state) の配列）が必要です`)
  // もの（entity）は、名前だけを覚える。そのものを含む状態は、あとから宣言されることもあるので、読むとき（changesOf）に広げる
  const declared = changes.map((item, index) => entityNameOf(item) ?? changeOf(registry, `operation ${name} の changes[${index}]`, item))
  declared.forEach((change, index) => {
    const first = declared.findIndex((other) => (typeof change === 'string' ? other === change : typeof other !== 'string' && other.name === change.name))
    if (first !== index) {
      const written = typeof change === 'string' ? `もの ${change}` : change.name
      throw new Error(`operation ${name} の changes[${index}] の ${written} は、changes[${first}] にも書かれています。同じ対象は一度だけ書きます（変える対象は、そのまま書くだけにします）`)
    }
  })
  const declaredChanges = /** @type {Readonly<Change>[]} */ (declared.filter((change) => typeof change !== 'string'))
  const inputWhere = `operation ${name} の input`
  const yieldsWhere = `operation ${name} の yields`
  const item = isItemOf(yields) ? itemListOf(registry, yieldsWhere, yields) : null
  /** @type {OperationEntry} */
  const entry = {
    type: 'operation',
    name,
    input: null,
    inputFixed: !isDerived(input),
    settled: isDerived(when) ? when.compute : null,
    byCaller: isDerived(when) && callerParts.has(when),
    depends: isDerived(when) ? derivedSources.get(when) ?? [] : [],
    changes: Object.freeze(declaredChanges),
    alters: Object.freeze(/** @type {string[]} */ (declared.filter((change) => typeof change === 'string'))),
    yields: null,
    item,
    run,
    ensures: ensures === null ? null : Object.freeze({ ...ensures }),
    confirm: confirm === null ? null : confirmOf(`operation ${name} の confirm`, confirm),
    presentation: null,
  }
  // derived の入力は、読むたびに形が決まるので、present したあとは、読むたびに、条件が、見せていない状態に依っていないことを確かめる。
  // 固定の入力は、ここで一度だけ読まれる（まだ present していない）ので、組み立ての終わりに確かめる（assertPresentedConditions）
  entry.input = input === null ? null : schemaSlot(inputWhere, input, 'input', (shape) => { assertRefsShown(registry, entry, inputRefs(registry, inputWhere, shape)) })
  entry.yields = yields === null
    ? null
    : item !== null ? itemSlot(yieldsWhere, item) : schemaSlot(yieldsWhere, yields, 'output', (shape) => assertNoRefs(yieldsWhere, shape))
  /** @type {OperationHandle} */
  const handle = Object.freeze({
    type: 'operation',
    name,
    invoke: (value = {}) => execute(registry, entry, INTERNAL_CALLER, value).last,
  })
  register(registry, handle, entry)
  return handle
}

/**
 * present に書く語。
 * @typedef {object} PresentWords
 * @property {string | Derived<string>} name 対象そのものの名前。項目の表示名はスキーマの title に、選択肢の表示名は x-labels に書く
 * @property {string | Derived<string>} [purpose] 補助の説明
 * @property {readonly ActorKind[] | null} [to] 見せる相手の種類。省く（null も同じ）と全種類
 * @property {Schema | Derived<unknown> | Check<never> | null} [where]
 *   一覧状態の項目の絞り込み。この条件に合う項目だけが、見える。省く（null も同じ）と絞り込まない。
 *   要素の形を狭めたスキーマ（コアが、JSON Schema に直して、自分で確かめる）か、それを返す derived（null を返すあいだは、絞り込まない）か、check(説明文, 関数)。
 *   試し書き（第4版）: 関数では書けない（組み立てのときの例外）。呼び出し元ごとの絞り込みは、derived([caller], …) で書く
 * @property {string | Derived<string> | null} [empty]
 *   空のときの文（試し書き: 語の一式・段 1）。一覧の状態を、読めて 0 件のときに出す文。文字か derived。省く（null も同じ）と、アダプターの既定の文。
 *   読む前・読んでいる途中・断りのときは、出さない
 * @property {Weight | null} [weight]
 *   操作の重み（試し書き: 語の一式・段 2）。weight.primary（主）か、weight.danger（危険）。コアの定数で書く。省く（null も同じ）と、重みなし。
 *   危険は、確かめ（operation の confirm）とは別
 * @property {string | Derived<string> | null} [shortName]
 *   操作の短い名前（仮の名前。Web App Manifest の short_name にならった）。場所の狭い所で、name の代わりに見せる文言。name は、正式な名前のまま
 *   （読み上げの名前、ツールの title、ヘルプ）。使うかは、レンダラーが決める。省く（null も同じ）と、無し
 * @property {string | Derived<string> | null} [done]
 *   操作が済んだことを知らせる文（仮の名前）。「保存しました」のように、済んだあとに、利用者へ知らせる文。ものを指す入力の名前を {…} で囲むと、そこに、指したものの呼び名が入る
 *   （「{user}を招待しました」）。出し方（読み上げ、1 行の知らせ）は、レンダラーが決める。省く（null も同じ）と、レンダラーの既定の文
 */

/**
 * state か operation を外へ出す。present しないものは外へ出ない。一つの対象に一度だけ。
 * @param {StateHandle | OperationHandle} subject
 * @param {PresentWords & import('./vocabulary.js').Marks} options 語（PresentWords）と、レンダラーの語彙の印（x-<語彙の名前>-<鍵>。語彙が返した印を、展開して書く）
 * @throws where が、スキーマでも derived でも check でもないとき（関数を含む）。スキーマが、コアの読めない狭め方のとき、要素の形に無い項目を書いたとき。
 *   empty を、状態でないものに書いたとき、文字でも derived でもないとき。weight を、操作でないものに書いたとき、コアの定数でないとき。
 *   shortName・done を、操作でないものに書いたとき、文字でも derived でもないとき。知らない鍵（綴りの誤り）、語彙に無い鍵、その語彙の鍵を書けない場所、値の形に合わない値
 */
export function present(subject, { name, purpose, to = null, where = null, empty = null, weight: weighed = null, shortName = null, done = null, ...marks }) {
  const registry = currentRegistry()
  const entry = registry.handles.get(subject)
  if (entry === undefined || entry.type === 'target') {
    throw new Error('present できるのは、この app の state か operation です')
  }
  if (entry.presentation !== null) throw new Error(`${entry.name} はすでに present されています`)
  if (to !== null && !(Array.isArray(to) && to.every((kind) => ACTOR_KINDS.includes(kind)))) {
    throw new Error(`${entry.name} の to には actor の値を並べます`)
  }
  if (where !== null && entry.type !== 'state') throw new Error(`${entry.name} は一覧状態ではないので where を指定できません`)
  if (typeof name !== 'string' && !isDerived(name)) throw new Error(`${entry.name} の present には name（文字列か derived）が必要です`)
  if (purpose !== undefined && typeof purpose !== 'string' && !isDerived(purpose)) throw new Error(`${entry.name} の purpose は文字列か derived です`)
  if (empty !== null && entry.type !== 'state') throw new Error(`${entry.name} は状態ではないので empty（空のときの文）を指定できません`)
  if (empty !== null && typeof empty !== 'string' && !isDerived(empty)) throw new Error(`${entry.name} の empty は文字列か derived です`)
  if (weighed !== null && entry.type !== 'operation') throw new Error(`${entry.name} は操作ではないので weight（重み）を指定できません`)
  if (weighed !== null && !WEIGHTS.includes(weighed)) throw new Error(`${entry.name} の weight には、weight の値（weight.primary か weight.danger）を渡します（文字列では書けません）`)
  for (const [word, written] of /** @type {const} */ ([['shortName', shortName], ['done', done]])) {
    if (written !== null && entry.type !== 'operation') throw new Error(`${entry.name} は操作ではないので ${word} を指定できません`)
    if (written !== null && typeof written !== 'string' && !isDerived(written)) throw new Error(`${entry.name} の ${word} は文字列か derived です`)
  }
  // 残りの鍵は、語彙の印だけ。ほかは、綴りの誤りとして断る
  const strangers = Object.keys(marks).filter((key) => !isVocabularyKey(key))
  if (strangers.length > 0) throw new Error(`${entry.name} の present に、知らない鍵 ${strangers.join('、')} があります（読み込まれている語彙の鍵の頭は ${vocabularyPrefixes()}）`)
  const { extensions = null } = extensionsOf(marks, entry.type, `${entry.name} の present`)
  entry.presentation = {
    shortName: shortName === null ? null : textSlot(`${entry.name} の shortName`, shortName),
    done: done === null ? null : textSlot(`${entry.name} の done`, done),
    extensions,
    to: to === null ? null : [...to],
    where: where === null ? null : whereOf(/** @type {StateEntry} */ (entry), where),
    name: textSlot(`${entry.name} の name`, name),
    purpose: purpose === undefined ? () => null : textSlot(`${entry.name} の purpose`, purpose),
    empty: empty === null ? null : textSlot(`${entry.name} の empty`, empty),
    weight: weighed === null ? null : weighed.code,
  }
  registry.presented.push(entry)
}

/**
 * present の where に書かれたものを、絞り込みにする。
 * @param {StateEntry} entry 絞り込む状態
 * @param {unknown} declared 作者が where に書いたもの
 * @returns {Where}
 * @throws スキーマでも derived でも check でもないとき（関数を含む）。スキーマが、コアの読めない狭め方のとき、要素の形に無い項目を書いたとき、一覧でない状態のとき
 */
function whereOf(entry, declared) {
  const at = `${entry.name} の where`
  if (isCheck(declared)) return { kind: 'check', part: declared }
  const subject = `state ${entry.name} の要素の形`
  const known = () => listItemOf(entry).keys
  /** @param {unknown} schema 要素がものなら、そのものの道具に通す（関数の検査の検出と、JSON Schema にできる形に包むこと） */
  const prepare = (schema) => (listItemOf(entry).pointed?.prepare ?? ((/** @type {unknown} */ same) => same))(schema)
  if (isDerived(declared)) return { kind: 'derived', dynamic: { part: declared, where: `${at} の derived が返したスキーマ`, subject, known, prepare } }
  // arktype の型は関数なので、スキーマかどうかは、'~standard' を持つかで見分ける
  if (typeof declared === 'function' && !('~standard' in declared)) throw new Error(`${at} は、関数では書けません。${CONDITION_FORMS} で書きます`)
  const condition = narrowedCondition(at, prepare(declared))
  assertKnownFields(at, condition, subject, known())
  return { kind: 'fixed', condition }
}

/**
 * 一覧の状態の、要素の形。where の条件に書ける項目と、要素がものなら、そのもの。
 * @param {StateEntry} entry
 * @returns {{ keys: string[], pointed: Pointed | null }} keys は、要素の形にある項目の名前（外へ出さない writeOnly の項目も入る）
 * @throws 一覧でない状態のとき
 */
function listItemOf(entry) {
  const at = `state ${entry.name} の schema`
  const shape = shapeOf(jsonSchemaOf(at, entry.slot().schema, 'output'))
  if (shape.kind !== 'list') throw new Error(`${entry.name} は一覧状態ではないので where で絞り込めません`)
  const item = unwrap(shape.item)
  const name = item.kind === 'object' || item.kind === 'variant' ? item.entity : undefined
  return { keys: fieldKeys(item), pointed: name === undefined ? null : declaredEntities.get(name) ?? null }
}

/**
 * 定義に、原子どうしの関係を付ける。関係は、アプリの宣言（app の build）とは別の単位に書き、入口が、付けたいときにこちらを使う。
 * 返した関数を呼ぶたびに、assemble(infra) で定義を作り、build を同期に一度呼んで、その中の group と relate を定義に付ける。
 * 関係を付けた定義だけが、配置（Session の arrange）を持つ。
 * @template TInfra
 * @param {(infra: TInfra) => Definition} assemble app(...) が返した組み立て関数
 * @param {(atoms: Atoms) => void} build
 *   受け取る引数から、present した状態と操作を、宣言した名前で引く。宣言していない名前、present していない名前を引くと、名前を言う例外になる
 * @returns {(infra: TInfra) => Definition} assemble と同じ形の組み立て関数
 * @throws 返した関数を呼んだとき、assemble が app(...) の組み立て関数でないか、すでに関係を付けた定義を返したとき
 */
export function relations(assemble, build) {
  if (typeof assemble !== 'function' || typeof build !== 'function') {
    throw new Error(`${RELATIONS} には、app(...) が返した組み立て関数と、関係を書く関数を渡します`)
  }
  return (infra) => {
    const definition = assemble(infra)
    const registry = registries.get(definition)
    if (registry === undefined) throw new Error(`${RELATIONS} の1つ目には、app(...) が返した組み立て関数を渡します`)
    const where = `${RELATIONS}(${definition.name})`
    if (registry.relations !== null) throw new Error(`${where}: この定義には、すでに関係が付いています`)
    /** @type {Relating} */
    const context = { registry, where, handles: new Map(), relations: { groups: [], edges: [] }, tables: 0 }
    const outer = relating
    relating = context
    try {
      build(atomsOf(registry, where))
    } finally {
      relating = outer
    }
    registry.relations = context.relations
    return definition
  }
}

/**
 * まとまりを書く。これらの原子は、1つの関心事をなす。まとまり1つが、配置の区画1つになる。
 * @param {readonly (StateHandle | OperationHandle)[]} members relations の build の引数から引いた原子。1つでも配列
 * @param {{ name?: string | Derived<string> | null }} [options]
 *   name は、まとまりの名前。省く（null も同じ）と、名前を省いたまとまりになる。
 *   名前を省いたまとまりの区画は、その呼び出し元に見えていて、どこにも付いていない中身が1つだけなら、その原子の名前を借りる
 * @returns {GroupHandle} 関係の表（relate）の行と列に置く、まとまり
 * @throws relations の build の外で呼んだとき、name が文字列でも derived でもないとき、members が配列でないとき、
 *   members にまとまりを書いたとき（入れ子は、まだ受けない）、この app の present した状態か操作でないものを書いたとき、
 *   同じ原子を2回書いたとき、ほかのまとまりに入れた原子を書いたとき。文言に、app の名前と、まとまりの名前（無ければ何番目か）が入る
 */
export function group(members, { name = null } = {}) {
  const context = currentRelating()
  const ordinal = `${context.relations.groups.length + 1}番目の ${GROUP}`
  if (name !== null && typeof name !== 'string' && !isDerived(name)) throw new Error(`${context.where} の ${ordinal} の name は、文字列か derived です（省くこともできます）`)
  const label = typeof name === 'string' ? `${GROUP}「${name}」` : `${ordinal}（${name === null ? '名前なし' : '名前は derived'}）`
  const where = `${context.where} の ${label}`
  if (!Array.isArray(members)) throw new Error(`${where} の members は配列で渡します（1つでも配列）`)
  /** @type {(StateEntry | OperationEntry)[]} */
  const entries = []
  members.forEach((member, index) => {
    if (context.handles.has(member)) throw new Error(`${where} の members[${index}] は、まとまりです。まとまりの入れ子は、まだ書けません`)
    const entry = context.registry.handles.get(member)
    if (entry === undefined || entry.type === 'target' || entry.presentation === null) {
      throw new Error(`${where} の members[${index}] には、${RELATIONS} の build の引数から引いた、状態か操作を書きます`)
    }
    if (entries.includes(entry)) throw new Error(`${where} の members[${index}] の ${entry.name} は、members[${entries.indexOf(entry)}] にも書かれています`)
    const owner = context.relations.groups.find((other) => other.members.includes(entry))
    if (owner !== undefined) {
      throw new Error(`${where} の members[${index}] の ${entry.name} は、${owner.label} にも入っています。1つの原子は、1つのまとまりにだけ入れます`)
    }
    entries.push(entry)
  })
  /** @type {GroupHandle} */
  const handle = Object.freeze({ type: 'group' })
  groupHandles.add(handle)
  context.handles.set(handle, context.relations.groups.length)
  context.relations.groups.push({ name: name === null ? null : textSlot(`${where} の name`, name), label, members: entries })
  return handle
}

/** @type {Viewpoint} 観点: 行は、列のためにある。行だけでは目的にならない */
export const supports = Object.freeze({ type: 'viewpoint', name: SUPPORTS })

/** @type {readonly Viewpoint[]} 表に書ける観点。前提（済むまで使えない）は、表に書かず、操作の when と changes の宣言から読む */
const VIEWPOINTS = [supports]

/**
 * まとまりどうしの関係を、表で書く。タグ付きテンプレートとしてだけ使う。1つの build に、いくつ書いてもよい。
 * 行と列にまとまりを、マスに観点を置き、「行は、列を（マスの観点）する」と読む。空のマスは、関係なし。表の形は table.js が読む。
 *
 *   relate`        | ${work}     : ${board}
 *    _____________ + ___________ + ___________
 *    ${setup}      | ${supports} : ${supports}
 *   `
 *
 * @param {TemplateStringsArray} strings
 * @param {...(GroupHandle | Viewpoint)} values 表に置いた値。行と列にはまとまり、マスには観点
 * @throws relations の build の外で呼んだとき、タグ付きテンプレートとして呼ばなかったとき、表の形が崩れているとき、
 *   行か列にまとまりでないものを、マスに観点でないものを置いたとき、この build で作っていないまとまりを置いたとき、
 *   自分自身との関係を書いたとき、同じ関係を2回書いたとき（別の表でも）、同じ観点をたどって元のまとまりへ戻るとき
 *   （両向きの supports を含む）。文言に、app の名前と、何番目の表の、何行目（マスなら何列目も）かが入る
 */
export function relate(strings, ...values) {
  const context = currentRelating()
  context.tables += 1
  const where = `${context.where} の ${context.tables}番目の ${RELATE}`
  if (!Array.isArray(strings) || !Array.isArray(/** @type {Partial<TemplateStringsArray>} */ (strings).raw)) {
    throw new Error(`${where} は、タグ付きテンプレート（${RELATE}\`…\`）として書きます`)
  }
  const table = readTable(strings.raw, where)
  const { groups, edges } = context.relations
  /**
   * @param {import('./table.js').Slot} slot
   * @param {string} place 例外の文言に出す、行の中の場所
   * @returns {number} 置かれたまとまりの、groups の中の位置
   */
  const groupAt = (slot, place) => {
    const value = values[slot.value]
    const position = context.handles.get(value)
    if (position !== undefined) return position
    const at = `${where} の ${slot.line}行目の${place}`
    if (typeof value === 'object' && value !== null && groupHandles.has(value)) {
      throw new Error(`${at}: この ${RELATIONS} の build で作っていないまとまりは、置けません`)
    }
    throw new Error(`${at}: 行と列には、まとまりを書きます（書かれたのは、${placedKind(context.registry, value)}）`)
  }
  const columns = table.columns.map((slot, index) => groupAt(slot, `${index + 1}列目`))
  const rows = table.rows.map((slot) => groupAt(slot, '行の名前'))

  for (const mark of table.marks) {
    const at = `${where} の ${mark.line}行目の${mark.column + 1}列目`
    const value = values[mark.value]
    const viewpoint = VIEWPOINTS.find((candidate) => candidate === value)
    if (viewpoint === undefined) {
      const given = context.handles.has(value) ? `まとまり ${groups[/** @type {number} */ (context.handles.get(value))].label}` : placedKind(context.registry, value)
      throw new Error(`${at}: マスには、観点（${VIEWPOINTS.map((candidate) => candidate.name).join(' か ')}）を書きます（書かれたのは、${given}）`)
    }
    const edge = { viewpoint: viewpoint.name, from: rows[mark.row], to: columns[mark.column] }
    if (edge.from === edge.to) throw new Error(`${at}: ${groups[edge.from].label} 自身との関係は、書けません`)
    const same = edges.filter((other) => other.viewpoint === edge.viewpoint)
    if (same.some((other) => other.from === edge.from && other.to === edge.to)) {
      throw new Error(`${at}: ${groups[edge.from].label} が ${groups[edge.to].label} を ${edge.viewpoint} する関係は、すでに書かれています`)
    }
    const cycle = cycleFrom([...same, edge], edge.from)
    if (cycle !== null) {
      const trail = cycle.map((position) => groups[position].label)
      throw new Error(edge.viewpoint === SUPPORTS && cycle.length === 3
        ? `${at}: ${SUPPORTS} は、両向きには書けません（${trail[0]} と ${trail[1]}）`
        : `${at}: ${edge.viewpoint} が、${trail.join(' → ')} と、輪になります`)
    }
    edges.push(edge)
  }
}

/**
 * @param {Registry} registry
 * @param {unknown} value 表に置かれた、まとまりでも観点でもない値
 * @returns {string} 例外の文言に出す、その値の種類
 */
function placedKind(registry, value) {
  const viewpoint = VIEWPOINTS.find((candidate) => candidate === value)
  if (viewpoint !== undefined) return `観点 ${viewpoint.name}`
  if (typeof value === 'string') return `文字列 ${JSON.stringify(value)}`
  if (typeof value !== 'object' || value === null) return 'まとまりでも観点でもない値'
  if (groupHandles.has(value)) return 'この build で作っていないまとまり'
  const atom = registry.handles.get(value)
  return atom === undefined ? 'まとまりでも観点でもない値' : `原子 ${atom.name}（状態か操作）`
}

/**
 * @param {readonly { from: number, to: number }[]} all 同じ観点の関係
 * @param {number} start
 * @returns {number[] | null} start から関係をたどって start へ戻る道。無ければ null
 */
function cycleFrom(all, start) {
  /** @param {number} position @param {readonly number[]} trail @returns {number[] | null} */
  const walk = (position, trail) => {
    for (const next of all.filter((relation) => relation.from === position).map((relation) => relation.to)) {
      if (next === start) return [...trail, next]
      const found = trail.includes(next) ? null : walk(next, [...trail, next])
      if (found !== null) return found
    }
    return null
  }
  return walk(start, [start])
}

/**
 * @param {Registry} registry
 * @param {string} where 例外の文言に出す位置
 * @returns {Atoms} 名前で引くたびに、その名前の宣言を確かめる
 */
function atomsOf(registry, where) {
  const handles = new Map([...registry.handles].map(([handle, entry]) => [entry.name, handle]))
  return new Proxy(Object.freeze({}), {
    get: (_target, name) => {
      // 実行環境が調べる記号の鍵は、無いものとして答える
      if (typeof name !== 'string') return undefined
      const entry = registry.entries.get(name)
      if (entry === undefined) throw new Error(`${where}: ${name} という名前の状態も操作も、この app にはありません`)
      if (entry.type === 'target' || entry.presentation === null) {
        throw new Error(`${where}: ${name} は present されていません。関係に書けるのは、present した状態と操作です`)
      }
      return handles.get(name)
    },
  })
}

/** @returns {Relating} */
function currentRelating() {
  if (relating === null) throw new Error(`${GROUP} / ${RELATE} は ${RELATIONS} の build の中でだけ呼べます`)
  return relating
}

/**
 * changes の1項目を、対象の名前と変え方にする。
 * @param {Registry} registry
 * @param {string} where 例外の文言に出す、置いた場所（どの操作の changes の何番目か）
 * @param {unknown} item state / target のハンドルか、reread(…) が返した項目
 * @returns {Readonly<Change>}
 * @throws この app の state / target でないとき、reread の中身がこの app の state でないとき
 */
function changeOf(registry, where, item) {
  const rereading = isReread(item)
  const subject = registry.handles.get(/** @type {object} */ (rereading ? item.subject : item))
  if (rereading && subject?.type !== 'state') {
    const given = subject === undefined ? 'この app で宣言していない値' : `${subject.type} ${subject.name}`
    throw new Error(`${where} の ${REREAD}(…) には、この app の state を渡します（渡されたのは ${given}）。読み直せるのは、読む関数を持つ state だけです`)
  }
  if (subject === undefined || subject.type === 'operation') {
    throw new Error(`${where} には、この app の state か target、または ${REREAD}(state) を書きます`)
  }
  return Object.freeze({ name: subject.name, how: rereading ? REREAD : CHANGE })
}

/**
 * yields に書いた itemOf(…) の中身を、この app の状態として引く。
 * @param {Registry} registry
 * @param {string} where 例外の文言に出す、置いた場所（どの操作の yields か）
 * @param {ItemOf} part
 * @returns {StateEntry}
 * @throws この app の state でないとき（target、operation、別の app の state、ほかの値）
 */
function itemListOf(registry, where, part) {
  const subject = registry.handles.get(part.list)
  if (subject?.type !== 'state') {
    const given = subject === undefined ? 'この app で宣言していない値' : `${subject.type} ${subject.name}`
    throw new Error(`${where} の ${ITEM_OF}(…) には、この app の state を渡します（渡されたのは ${given}）`)
  }
  return subject
}

/**
 * 一覧の状態の、要素の形を、操作の結果の形として読む関数を作る。
 * JSON Schema は、要素の JSON Schema に、一覧と同じ方言の印を付けたもの（要素と同じスキーマを yields に渡したときと、同じ JSON になる）。
 * 一覧のスキーマが固定なら、宣言時に一度だけ作り、derived なら、一覧の JSON Schema が変わるたびに、そのときの要素の形で作る。どちらも、宣言時に一度は読んで確かめる。
 * @param {string} where 例外の文言に出す、置いた場所
 * @param {StateEntry} list
 * @returns {() => Pick<Loaded, 'json'>}
 * @throws 一覧（object の配列）でないとき、key（要素の項目に付ける x-key）が無いとき
 */
function itemSlot(where, list) {
  /** @type {{ from: JsonSchema, loaded: Pick<Loaded, 'json'> } | null} 直近に読んだ一覧の JSON Schema と、そこから作ったもの */
  let last = null
  const load = () => {
    const { json, shape } = list.slot()
    // 固定のスキーマと、依存先の変わっていない derived は、同じ JSON Schema を返すので、作り直さない
    if (last?.from === json) return last.loaded
    const at = `${where} の ${ITEM_OF}(${list.name})`
    if (shape.kind !== 'list' || shape.item.kind !== 'object') throw new Error(`${at}: state ${list.name} は、一覧（object の配列）ではありません`)
    if (keyOf(list.name, shape) === null) throw new Error(`${at}: state ${list.name} には key（要素の項目に付ける x-key）がありません`)
    // 方言の印は、一覧の JSON Schema での位置（要素の前か後ろ）のまま付ける。ライブラリによって位置が違い、同じ位置でないと、同じ JSON にならない
    const entries = Object.entries(json).flatMap(([key, value]) => {
      if (key === '$schema') return [/** @type {[string, unknown]} */ ([key, value])]
      return key === 'items' ? Object.entries(/** @type {JsonSchema} */ (value)) : []
    })
    last = { from: json, loaded: { json: Object.freeze(Object.fromEntries(entries)) } }
    return last.loaded
  }
  load()
  return load
}

/** @returns {Registry} */
function currentRegistry() {
  if (building === null) throw new Error('state / target / operation / present / derived は app の build の中でだけ呼べます')
  return building
}

/**
 * @param {Registry} registry
 * @param {object} handle
 * @param {Entry} entry
 */
function register(registry, handle, entry) {
  assertName(`${entry.type} `, entry.name)
  // NOTE: 状態・対象・操作の名前は、文字列一つで指すターゲットが取り違えないよう一つの名前空間にする
  if (registry.entries.has(entry.name)) throw new Error(`${entry.name} はすでに宣言されています`)
  registry.entries.set(entry.name, entry)
  registry.handles.set(handle, entry)
}

/**
 * @param {string} where 例外の文言に出す、名前の種類
 * @param {unknown} name
 */
function assertName(where, name) {
  if (typeof name !== 'string' || !NAME.test(name)) throw new Error(`${where}の名前は、英小文字で始まる英数字にします: ${String(name)}`)
}

/** @param {unknown} value @returns {value is Derived<unknown>} */
const isDerived = (value) => typeof value === 'object' && value !== null && derivedParts.has(value)

/** @param {unknown} value @returns {value is Reread} */
const isReread = (value) => typeof value === 'object' && value !== null && rereadParts.has(value)

/** @param {unknown} value @returns {value is ItemOf} */
const isItemOf = (value) => typeof value === 'object' && value !== null && itemParts.has(value)

/**
 * スキーマの位置に書かれたものを、読むたびに { schema, json, shape } を返す関数にする。
 * 固定のスキーマは、ここで一度だけ変換して読めることまで確かめる（宣言時に例外にする）。
 * derived は、依存先の値が、前に読んだときと同じあいだ、前の結果を返す（作者の関数も、JSON Schema への変換も、走らない）。
 * - 鍵は、依存先の状態の、いまの値（読むたびに read を呼んで、Object.is で比べる）。宣言した操作を通さずに変わる値（ホストの言語、など）も、見落とさない。
 *   操作の実行も、同じ覚えを使う（値を、読むたびに比べるので、ものの条件の derived のような、実行のときに作り直す決まりは、要らない）
 * - 覚えるのは、直近の 1 つ。依存先の値に、object（か関数）があるときは、覚えない（中身を書き換えられても、気づけない）
 * - 計算の中の登録（ものの名前の表・呼び名・check）は、覚えから返すときに、やり直す。同じ名前を、別の位置が、あとから登録していても、
 *   読んだ位置の登録が勝つ（計算し直したときと同じ）。作者の関数が、自分で覚えた同じスキーマを返すと、登録は起きず、やり直せない
 * - 計算・変換の例外は、覚えない（次に読むときに、もう一度計算する）
 * - 置いた場所ごとの検査は、覚えから返すときにも呼ぶ（入力の検査は、形のほかに、どの状態を、だれに見せているかに依り、それは、build の途中で変わる）
 * @param {string} where 例外の文言に出す、置いた場所
 * @param {unknown} declared スキーマか derived
 * @param {Direction} direction
 * @param {(shape: Shape) => void} check 置いた場所ごとの検査。固定のスキーマなら宣言時、derived なら読むたびに呼ぶ
 * @returns {SchemaSlot}
 */
function schemaSlot(where, declared, direction, check) {
  /** @param {unknown} candidate @returns {Loaded} */
  const load = (candidate) => {
    assertSchema(where, candidate)
    // 出力側は、実際に出る値（project が writeOnly を落とす）と合うよう、writeOnly の項目を外した形にする
    const converted = jsonSchemaOf(where, candidate, direction)
    const json = direction === 'output' ? withoutWriteOnly(converted) : converted
    /** @type {Shape} */
    let shape
    try {
      shape = shapeOf(json)
    } catch (error) {
      throw new Error(`${where} の JSON Schema が読めません: ${messageOf(error)}`)
    }
    check(shape)
    return { schema: candidate, json: frozenClone(json), shape }
  }
  assertCallerFree(where, declared)
  const steps = isDerived(declared) ? derivedSteps.get(declared) : undefined
  if (steps === undefined) {
    const fixed = load(declared)
    return () => fixed
  }
  /** @type {{ values: readonly unknown[], loaded: Loaded, enrolled: readonly (() => void)[] } | null} 直近に読んだ依存先の値と、そこから作ったもの、計算の中の登録 */
  let last = null
  return () => {
    const values = steps.read()
    const known = last
    if (known !== null && values.every((value, index) => Object.is(value, known.values[index]))) {
      for (const again of known.enrolled) again()
      check(known.loaded.shape)
      return known.loaded
    }
    const outer = enrolling
    /** @type {(() => void)[]} */
    const enrolled = []
    enrolling = enrolled
    /** @type {unknown} */
    let computed
    try {
      computed = steps.apply(values)
    } finally {
      enrolling = outer
    }
    const loaded = load(computed)
    last = values.every((value) => value === null || (typeof value !== 'object' && typeof value !== 'function')) ? { values, loaded, enrolled } : null
    return loaded
  }
}

/**
 * 一覧の状態の、項目を見分ける項目の名前。object の配列の、要素の直下で x-key: true を持つ項目。
 * @param {string} stateName
 * @param {Shape} shape 状態のスキーマを読んだ形
 * @returns {string | null} object の配列でないか、x-key を付けた項目が無ければ null
 * @throws x-key を付けた項目が2つ以上あるとき、省けるか null を許す項目のとき、文字列でないとき
 */
function keyOf(stateName, shape) {
  const item = shape.kind === 'list' ? shape.item : null
  if (item?.kind !== 'object') return null
  const keys = item.fields.filter((field) => field.itemKey)
  if (keys.length === 0) return null
  if (keys.length > 1) throw new Error(`state ${stateName} の要素に、x-key を付けた項目が2つ以上あります: ${keys.map((field) => field.key).join('、')}`)
  const [{ key, shape: keyShape }] = keys
  // 見分ける項目が無い要素は探せないので、黙って key なしにせず、ここで断る
  if (keyShape.kind === 'optional') throw new Error(`state ${stateName} の x-key を付けた項目 ${key} は、省けるか null を許す項目です。見分ける項目は、省けず null も許さない文字列にします`)
  if (keyShape.kind !== 'text') throw new Error(`state ${stateName} の x-key を付けた項目 ${key} は、必須の文字列でなければなりません`)
  return key
}

/**
 * 続きのある一覧（pages）の、項目を見分ける項目の名前。keyOf と同じだが、種類ごとに形の違う項目の一覧も読む（どの種類も、同じ名前の、必須の文字列の、見分ける項目を1つ持つとき）。
 * NOTE: 語の一式・段 3 で、通知（種類ごとに形の違うものの一覧）に pages を書くために足した。状態の表現の key（keyOf）は、変えていない（書き直していない宣言の出力を、前と同じに保つため）
 * @param {string} stateName
 * @param {Shape} shape 状態のスキーマを読んだ形
 * @returns {string | null}
 * @throws keyOf と同じ
 */
function pageKeyOf(stateName, shape) {
  const key = keyOf(stateName, shape)
  const item = shape.kind === 'list' ? shape.item : null
  if (key !== null || item?.kind !== 'variant') return key
  const names = new Set(item.cases.map((one) => one.shape.fields.filter((field) => field.itemKey && field.shape.kind === 'text').map((field) => field.key).join(' ')))
  const [only] = names
  return names.size === 1 && only !== undefined && only !== '' && !only.includes(' ') ? only : null
}

/**
 * @param {string} where 例外の文言に出す、置いた場所
 * @param {Shape} shape
 * @throws ものを指す入力の鍵（x-entity-ref）がどこかにあるとき
 */
function assertNoRefs(where, shape) {
  const [found] = refsOf(shape)
  if (found !== undefined) throw new Error(`${where} の ${found.at} に ${ENTITY_REF_KEY} は書けません。書けるのは、操作の input の直下の項目だけです`)
}

/**
 * 読んだ形の中にあるもの。同じ形は、一度だけ数える。
 * @param {string} where 例外の文言に出す、置いた場所
 * @param {Shape} shape
 * @returns {readonly { name: string, key: string }[]}
 * @throws 見分ける項目の無いものがあるとき
 */
function heldInShape(where, shape) {
  const known = heldCache.get(shape)
  if (known !== undefined) return known
  /** @type {readonly { name: string, key: string }[]} */
  let held
  try {
    held = heldEntities(shape)
  } catch (error) {
    throw new Error(`${where} の ${messageOf(error)}`)
  }
  heldCache.set(shape, held)
  return held
}

/**
 * JSON Schema の中にあるもの。固定のスキーマは、いつも同じ JSON Schema を返すので、一度だけ読む。
 * @param {string} where 例外の文言に出す、置いた場所
 * @param {JsonSchema} json
 * @returns {readonly { name: string, key: string }[]}
 */
function heldIn(where, json) {
  const known = heldCache.get(json)
  if (known !== undefined) return known
  const held = heldInShape(where, shapeOf(json))
  heldCache.set(json, held)
  return held
}

/**
 * その名前のものを含む、この app の状態。
 * @param {Registry} registry
 * @param {string} name ものの名前
 * @returns {{ holder: StateEntry, key: string }[]} 宣言の順。key は、ものの見分ける項目の名前
 */
function holdersIn(registry, name) {
  return [...registry.entries.values()].flatMap((entry) => {
    if (entry.type !== 'state') return []
    const held = heldInShape(`state ${entry.name} の schema`, entry.slot().shape).find((candidate) => candidate.name === name)
    return held === undefined ? [] : [{ holder: entry, key: held.key }]
  })
}

/**
 * 操作の changes を、対象ごとの変え方にして読む。書いたもの（entity）は、そのものを含む状態ごとの「変える」に広げる。
 * 状態をそのまま（または reread で）書いてあれば、そちらを残す。
 * @param {Registry} registry
 * @param {OperationEntry} entry
 * @returns {readonly Readonly<Change>[]} 書いた順。ものから広げた分は、そのあとに、ものを書いた順、状態の宣言の順
 */
function changesOf(registry, entry) {
  if (entry.alters.length === 0) return entry.changes
  const changes = [...entry.changes]
  for (const name of entry.alters) {
    for (const { holder } of holdersIn(registry, name)) {
      if (!changes.some((change) => change.name === holder.name)) changes.push(Object.freeze({ name: holder.name, how: CHANGE, entity: name }))
    }
  }
  return changes
}

/** @param {unknown} value @returns {value is object} スキーマでありうる値か（arktype の型は、関数） */
const isHandleLike = (value) => (typeof value === 'object' || typeof value === 'function') && value !== null

/** @param {unknown} value @returns {string | undefined} もの（entityOf が名前を付けたスキーマ）なら、その名前 */
const entityNameOf = (value) => (isHandleLike(value) ? entities.get(value)?.name : undefined)

/**
 * 入力のスキーマを読んだ形を確かめ、ものを指す項目（直下の文字列か、直下の配列の要素の x-entity-ref）を並べる。
 * @param {Registry} registry
 * @param {string} where 例外の文言に出す、置いた場所
 * @param {Shape} shape 入力全体のスキーマを読んだ形
 * @returns {EntityRef[]}
 * @throws 項目の決まった object でないとき、項目名が名前の形でないとき、
 *   x-entity-ref が、書けない場所にあるとき、指す先が、宣言したものでないとき
 */
function inputRefs(registry, where, shape) {
  if (shape.kind !== 'object') throw new Error(`${where} は、JSON Schema が項目の決まった object になるスキーマ1つにします（渡されたスキーマは ${shape.kind}）`)
  return shape.fields.flatMap((/** @returns {EntityRef[]} */ (field) => {
    assertName(`${where} の項目`, field.key)
    const at = `#/properties/${field.key}`
    const base = unwrap(field.shape)
    // ものを指す入力は、直下の文字列（1つ）か、直下の配列の要素（複数）に書ける
    const pointing = base.kind === 'list' ? unwrap(base.item) : base
    if (pointing.kind === 'text' && pointing.entity !== undefined) {
      if (!declaredEntities.has(pointing.entity)) throw new Error(`${where} の ${at} の ${ENTITY_REF_KEY}（${pointing.entity}）は、宣言したものの名前ではありません`)
      const { entity } = pointing
      const condition = pointing.condition === undefined ? null : conditionOf(`${where} の ${at}`, pointing.condition)
      const checks = (pointing.checks ?? []).map((description) => checkOf(registry, `${where} の ${at}`, entity, description))
      const dynamics = (pointing.derived ?? []).map((number) => {
        const dynamic = registry.dynamics.get(number)
        if (dynamic === undefined) throw new Error(`${where} の ${at} の ${ENTITY_DERIVED_KEY}（${number}）は、この app の ref(もの, 表示名, derived(…)) から作ります（じかには書けません）`)
        return dynamic
      })
      return [{ field: field.key, required: field.required, entity, many: base.kind === 'list', condition, checks, dynamics }]
    }
    const [deep] = refsOf(base, at)
    if (deep !== undefined) throw new Error(`${where} の ${deep.at} に ${ENTITY_REF_KEY} は書けません。書けるのは、入力の直下の項目か、直下の配列の要素だけです`)
    return []
  }))
}

/**
 * 入力の JSON Schema の中の、宣言の条件を読む。コアが確かめるのは、ここで読んだ JSON Schema そのもの（表現に出る条件と、確かめる条件が、同じになる）。
 * @param {string} where 例外の文言に出す、置いた場所
 * @param {JsonSchema} json 入力の項目に載っていた、条件の JSON Schema
 * @returns {Condition}
 * @throws コアが読めない狭め方のとき
 */
function conditionOf(where, json) {
  const known = conditionCache.get(json)
  if (known !== undefined) return known
  /** @type {Condition} */
  let condition
  try {
    condition = { json, requirements: requirementsOf(json) }
  } catch (error) {
    throw new Error(`${where} の ${ENTITY_CONDITION_KEY} の ${messageOf(error)}`)
  }
  conditionCache.set(json, condition)
  return condition
}

/**
 * 入力の JSON Schema に出た説明文から、ref に並べた check を引く。
 * @param {Registry} registry
 * @param {string} where 例外の文言に出す、置いた場所
 * @param {string} entityName 指すものの名前
 * @param {string} description 説明文
 * @returns {Check<never>}
 * @throws ref に並べた check でないとき（独自キーを、じかに書いたとき）
 */
function checkOf(registry, where, entityName, description) {
  const key = checkKey(entityName, description)
  const part = registry.checks.get(key) ?? sharedChecks.get(key)
  if (part === undefined) throw new Error(`${where} の ${ENTITY_CHECK_KEY}（${description}）は、ref(もの, 表示名, ${CHECK}(説明文, 関数)) から作ります（じかには書けません）`)
  return part
}

/**
 * @param {string} where
 * @param {string | Derived<unknown>} declared
 * @returns {() => string}
 */
function textSlot(where, declared) {
  assertCallerFree(where, declared)
  if (!isDerived(declared)) return () => declared
  return () => {
    const text = declared.compute()
    if (typeof text !== 'string') throw new Error(`${where} の derived は文字列を返します`)
    return text
  }
}

/**
 * @param {unknown} caller
 * @returns {Caller}
 */
function externalCaller(caller) {
  const { kind, client = null, identity = null } = /** @type {Partial<Caller>} */ (caller ?? {})
  if (kind === undefined || !ACTOR_KINDS.includes(kind)) throw new Error('caller.kind は person / agent / machine のいずれかです')
  return Object.freeze({ kind, client, identity })
}

/**
 * @param {Registry} declared 宣言（app が作ったもの）
 * @param {Caller} caller
 * @returns {Session}
 */
function createSession(declared, caller) {
  /** @type {Memory} このセッションの、外から読む状態の覚え */
  const memory = createMemory()
  // 宣言と購読は、app に1つ。覚えだけが、セッションごと
  /** @type {Registry} */
  const registry = { ...declared, memory }
  /**
   * @template {'state' | 'operation'} TType
   * @param {TType} type
   * @param {string} name
   * @returns {Extract<Entry, { type: TType }> | null} この呼び出し元に present されていなければ null
   */
  const presented = (type, name) => {
    const entry = registry.entries.get(name)
    return entry?.type === type && isPresentedTo(/** @type {StateEntry | OperationEntry} */ (entry), caller)
      ? /** @type {Extract<Entry, { type: TType }>} */ (entry)
      : null
  }
  /** @param {string} stateName @returns {ReadResult} */
  const read = (stateName) => {
    const entry = presented('state', stateName)
    if (entry === null) return { ok: false, error: { code: 'not_presented', message: NO_SUCH_STATE } }
    try {
      return { ok: true, value: project(entry.slot().json, visibleValue(registry, entry, caller)) }
    } catch (error) {
      return { ok: false, error: { code: 'failed', message: messageOf(error) } }
    }
  }

  return Object.freeze({
    describe: () => registry.presented.filter((entry) => isPresentedTo(entry, caller)).map((entry) => viewOf(registry, entry, caller)),
    read,
    load: async (stateName, input = {}, page = {}) => {
      const entry = presented('state', stateName)
      if (entry === null) return { ok: false, error: { code: 'not_presented', message: NO_SUCH_STATE } }
      return entry.external === null ? read(stateName) : load(registry, entry, input, page, caller, false)
    },
    loaded: (stateName, input = {}) => {
      const entry = presented('state', stateName)
      if (entry === null) return { ...NOT_LOADED, phase: 'refused', error: { code: 'not_presented', message: NO_SUCH_STATE } }
      if (entry.external !== null) return snapshotOf(registry, entry, input, caller)
      const result = read(stateName)
      return result.ok ? { ...NOT_LOADED, phase: 'loaded', value: result.value } : { ...NOT_LOADED, phase: 'refused', error: result.error }
    },
    release: (stateName, input) => {
      const entry = presented('state', stateName)
      if (entry === null || entry.external === null) return
      const key = input === undefined ? null : keyFor(registry, entry, input)
      for (const remembered of [...memory.entries.values()]) {
        if (remembered.entry !== entry || (input !== undefined && remembered.key !== key)) continue
        memory.entries.delete(remembered.key)
        // 読んでいる途中の応答は、着いても、覚えに書かない
        remembered.generation += 1
      }
      syncWatches(registry, memory)
      notify(registry)
    },
    can: (operationName, refs = {}) => {
      const entry = presented('operation', operationName)
      return entry !== null && isInvocable(registry, entry, refs, caller)
    },
    refusal: (operationName, refs = {}) => {
      const entry = presented('operation', operationName)
      // NOTE: can（isInvocable）は、合わない条件を1つ見つけた所で止める、別の読み方を持つ（関数の条件を、要るときだけ呼ぶため）。
      // ここは、実行と同じく、合わなかった条件をすべて挙げるので、宣言の条件に合わないものにも、関数の条件を呼ぶ
      if (entry === null) return { code: 'not_presented', message: NO_SUCH_OPERATION }
      try {
        const admitted = admit(registry, entry, loadedRefs(registry, entry), refs, caller, false)
        // まだ読んでいない項目についての条件だけが残ったときは、断りは、まだ分からない（undetermined が、読む状態を答える）
        return admitted.ok || 'unknown' in admitted ? null : admitted.error
      } catch (error) {
        // 入力のスキーマを読めなかったとき。実行も、同じ種類で断る
        return { code: 'failed', message: messageOf(error) }
      }
    },
    undetermined: (operationName, refs = {}) => {
      const entry = presented('operation', operationName)
      if (entry === null) return []
      try {
        const admitted = admit(registry, entry, loadedRefs(registry, entry), refs, caller, false)
        return 'unknown' in admitted ? admitted.unknown.map((wanted) => ({ state: wanted.state.name, input: wanted.input })) : []
      } catch {
        return []
      }
    },
    candidates: (name, field) => {
      const entry = presented('operation', name) ?? presented('state', name)
      if (entry === null) return []
      try {
        const ref = inputRefsOf(registry, entry).find((candidate) => candidate.field === field)
        if (ref === undefined) return []
        const conditions = conditionsNow(registry, ref, caller)
        // まだ読んでいない項目についての条件は、合わないとは言えないので、指せるものに入れる
        const meeting = poolOf(registry, ref.entity, caller)
          .filter(({ instance, key, source }) => verdictOf(registry, conditions, ref, enriched(registry, ref.entity, instance, key, caller, source === null ? [] : [source]), caller) !== 'unmet')
        return [...new Set(meeting.map(({ instance, key }) => String(instance[key])))]
      } catch {
        return []
      }
    },
    nameOf: (entityName, thing) => nameOfThing(registry, entityName, thing),
    invoke: (operationName, input = {}, options = {}) => execute(registry, presented('operation', operationName), caller, input, options.confirmed === true).elements,
    subscribe: (listener) => {
      // 同じ関数を二度登録しても別々に解除できるよう、登録ごとに包む
      const subscription = { listener, memory }
      registry.subscriptions.add(subscription)
      // 通知を受けているあいだ、このセッションは、覚えている状態を「見ている」（外から届く変化を受ける。古くなった覚えは、古くなった印が付くだけで、コアは、読み直さない）
      if (memory.watchers === 0 && memory.left) markUnwatched(memory)
      memory.watchers += 1
      syncWatches(registry, memory)
      return () => {
        if (!registry.subscriptions.delete(subscription)) return
        memory.watchers -= 1
        if (memory.watchers === 0) memory.left = true
        syncWatches(registry, memory)
      }
    },
    arrange: () => {
      const { relations: related } = registry
      if (related === null) return null
      // この呼び出し元に present されていない原子は、無いものとして扱う
      const atoms = registry.presented.filter((entry) => isPresentedTo(entry, caller)).map((entry) => atomOf(registry, entry, caller))
      const groups = related.groups.map((found) => ({ name: found.name === null ? null : found.name(), members: found.members.map((member) => member.name) }))
      // まとまりどうしの前提は、渡さない。配置の規則が、原子の事実（操作が依る状態と、操作が変える状態）から読む
      return arrange(atoms, groups, { supports: related.edges.filter((edge) => edge.viewpoint === SUPPORTS) })
    },
  })
}

/** この呼び出し元に present されていない状態を、読もうとしたときの文言 */
const NO_SUCH_STATE = 'その名前の状態はありません'

/** @type {Snapshot} まだ読んでいない覚えの写し */
const NOT_LOADED = Object.freeze({ phase: 'idle', stale: false, value: null, error: null, more: Object.freeze({}), next: Object.freeze({}), arrived: 0, revision: 0, refusal: null })

/**
 * 外から読む状態の、覚えの鍵。引数を、同期に検証して作る（既定の値を埋めた形で、鍵にする）。
 * @param {Registry} registry
 * @param {StateEntry} entry 外から読む状態
 * @param {unknown} input 引数
 * @returns {string | null} 引数が正しくないとき、検証が同期に終わらないとき、引数のスキーマを読めないときは null
 */
function keyFor(registry, entry, input) {
  try {
    const { external } = entry
    const checked = checkInput(external === null || external.input === null ? null : external.input(), input)
    if (checked instanceof Promise) {
      // NOTE: 返された Promise は待たない。拒否されても、捕まえられない拒否にしない
      void checked.catch(() => {})
      return null
    }
    return checked.ok ? memoryKey(entry.name, checked.value) : null
  } catch {
    return null
  }
}

/**
 * 外から読む状態の引数のうち、ものを指す入力（試し書き: 語の一式・段 4a の 減 3）。操作が古くする範囲を、指したものの分に狭めるときの、結び付け先。
 * NOTE: 最初に要るときに、1度だけ読む（引数のスキーマが derived でも、どの項目が、どのものを指すかは、変わらないものとして扱う。formStates と同じ）
 * @param {Registry} registry
 * @param {StateEntry} entry
 * @returns {readonly { field: string, entity: string }[]} 引数の項目の名前と、指すものの名前。引数のスキーマの順。同期に読む状態と、ものを指す引数の無い状態は空
 */
function scopesOf(registry, entry) {
  const known = scopeCache.get(entry)
  if (known !== undefined) return known
  /** @type {readonly { field: string, entity: string }[]} */
  let scopes = []
  try {
    scopes = inputRefsOf(registry, entry).map(({ field, entity }) => ({ field, entity }))
  } catch {
    // NOTE: 引数のスキーマを読めない状態は、狭めない（読むときに、同じ失敗が、断りとして届く）
  }
  scopeCache.set(entry, scopes)
  return scopes
}

/** @type {WeakMap<StateEntry, readonly { field: string, entity: string }[]>} */
const scopeCache = new WeakMap()

/**
 * @param {string} stateName
 * @param {string} field ものを指す引数の名前
 * @param {unknown} id 指したものの、見分ける値
 * @returns {string} 「その状態の、その引数に、そのものを渡した覚え」が古くなった回数を数える鍵（registry.versions の鍵。状態の名前そのものとは、重ならない）
 */
const scopeKey = (stateName, field, id) => `${stateName} ${field} ${JSON.stringify(id) ?? ''}`

/**
 * 覚えが古くなったかを決める印。その状態を変えると宣言した操作が、結果を出した回数（状態ごとと、ものを指す引数ごとに、その引数に渡したものごと）。
 * @param {Registry} registry
 * @param {StateEntry} entry
 * @param {Record<string, unknown>} ids 検証を済ませた引数（ものを指す入力は、見分ける値）
 * @returns {string}
 */
function stampOf(registry, entry, ids) {
  const scoped = scopesOf(registry, entry).map(({ field }) => [ids[field]].flat().map((id) => registry.versions.get(scopeKey(entry.name, field, id)) ?? 0).join(','))
  return [registry.versions.get(entry.name) ?? 0, ...scoped].join(' ')
}

/** 同じものの別の形を読む状態（ものを指す引数が、1つ）で、その形を変えると宣言した操作が、まだ1度も結果を出していないときの、古さの印 */
const UNTOUCHED = '0 0'

/** @param {Registry} registry @param {Remembered} remembered @returns {boolean} 古くなったか（操作が変えた、外から知らされた） */
const isStale = (registry, remembered) => remembered.stale || remembered.stamp !== stampOf(registry, remembered.entry, remembered.ids)

/**
 * 覚えの写しを作る。読みには行かない。
 * @param {Registry} registry セッションの覚えを持つ写し
 * @param {StateEntry} entry 外から読む状態
 * @param {unknown} input 引数
 * @param {RunCaller} caller
 * @returns {Snapshot}
 */
function snapshotOf(registry, entry, input, caller) {
  /** @type {ElementError | null} */
  let refusal
  try {
    refusal = gateRefusal(registry, entry, caller)
  } catch (error) {
    refusal = { code: 'failed', message: messageOf(error) }
  }
  const key = keyFor(registry, entry, input)
  const remembered = key === null ? undefined : registry.memory?.entries.get(key)
  if (remembered === undefined) return { ...NOT_LOADED, refusal }
  try {
    return {
      phase: phaseOf(remembered),
      stale: isStale(registry, remembered),
      value: remembered.value === undefined ? null : project(entry.slot().json, filterVisible(registry, entry, remembered.value, caller)),
      error: remembered.error,
      ...pagingOf(entry, remembered),
      arrived: remembered.arrived,
      revision: remembered.revision,
      refusal,
    }
  } catch (error) {
    return { ...NOT_LOADED, phase: 'refused', error: { code: 'failed', message: messageOf(error) }, revision: remembered.revision, refusal }
  }
}

/**
 * @param {StateEntry} entry 外から読む状態
 * @param {Remembered} remembered
 * @returns {{ more: Partial<Record<Toward, boolean>>, next: Partial<Page> }}
 *   宣言した向きごとの、続きがあるかと、続きを読むときに渡す値。続きの無い状態は、どちらも空
 */
function pagingOf(entry, remembered) {
  const pages = entry.external?.pages ?? []
  const keyName = pages.length === 0 ? null : pageKeyOf(entry.name, entry.slot().shape)
  const edges = keyName !== null && Array.isArray(remembered.value) ? edgesOf(remembered.value, keyName) : { before: null, after: null }
  return {
    more: Object.fromEntries(pages.map((toward) => [toward, remembered.more[toward]])),
    next: Object.fromEntries(pages.map((toward) => [toward, edges[toward]])),
  }
}

/**
 * 読むページを確かめる。
 * @param {External} external
 * @param {unknown} page セッションの読む口に渡されたページ
 * @returns {{ ok: true, value: Page } | { ok: false, issues: Issue[] }}
 */
function cursorOf(external, page) {
  const given = isRecord(page) ? page : {}
  /** @type {Issue[]} */
  const issues = []
  /** @type {Page} */
  const value = { before: null, after: null }
  for (const [name, edge] of Object.entries(given)) {
    if (edge === null || edge === undefined) continue
    const toward = PAGE_WORDS.find((word) => word === name)
    if (toward === undefined || !external.pages.includes(toward)) issues.push({ path: [name], message: 'この状態は、その向きには、続きを読めません' })
    else if (typeof edge !== 'string' || edge === '') issues.push({ path: [name], message: '項目を見分ける値（空でない文字列）を渡します' })
    else value[toward] = edge
  }
  if (value.before !== null && value.after !== null) issues.push({ path: ['before'], message: 'before と after は、どちらか一方だけを渡します' })
  return issues.length === 0 ? { ok: true, value } : { ok: false, issues }
}

/**
 * 外から読む状態を読んで、セッションの覚えに書く。セッションの読む口（load）と、操作の実行の前の読み（指したものの、別の形と、新しくない一覧）が、この1つを使う。
 * 確かめる順は、操作と同じ（引数の検証 → 読める条件 → ものを指す入力の解決 → 指したものの条件）。断りの種類の決め方も同じ。
 * @param {Registry} registry セッションの覚えを持つ写し
 * @param {StateEntry} entry 外から読む状態
 * @param {unknown} input 引数
 * @param {unknown} page ページ
 * @param {RunCaller} caller
 * @param {boolean} nested ほかの読みか実行の、条件を確かめるための読みか。真なら、この読みの条件のために、さらに別の状態を読むことは、しない
 * @returns {Promise<LoadResult>} 拒否されない
 */
async function load(registry, entry, input, page, caller, nested) {
  const memory = /** @type {Memory} */ (registry.memory)
  const external = /** @type {External} */ (entry.external)
  /** @param {ElementError} error @returns {LoadResult} */
  const refused = (error) => ({ ok: false, error })
  /** @type {Loaded | null} */
  let slot
  /** @type {EntityRef[]} */
  let refs
  /** @type {Validation} */
  let checked
  try {
    slot = external.input === null ? null : external.input()
    refs = slot === null ? [] : inputRefs(registry, `state ${entry.name} の input`, slot.shape)
    checked = await checkInput(slot, input)
  } catch (error) {
    return refused({ code: 'failed', message: messageOf(error) })
  }
  const cursor = cursorOf(external, page)
  if (!checked.ok || !cursor.ok) {
    return refused({ code: 'invalid_input', message: '入力が正しくありません', issues: [...(checked.ok ? [] : checked.issues), ...(cursor.ok ? [] : cursor.issues)] })
  }
  const ids = /** @type {Record<string, unknown>} */ (checked.value)
  const toward = cursor.value.after !== null ? 'after' : cursor.value.before !== null ? 'before' : null
  const key = memoryKey(entry.name, ids)
  const remembered = memory.entries.get(key) ?? fresh(entry, key, ids, stampOf(registry, entry, ids))
  // 覚えたものを使わず、条件（derived）を作り直す（操作の実行と同じ）
  /** @type {Registry} */
  const scoped = { ...registry, memos: new WeakMap() }
  const admitted = await admitOrRead(scoped, entry, refs, ids, caller, nested)
  if (!admitted.ok) {
    // 初めから読もうとして断られたら、断られたことを覚える。続きを読もうとして断られたときは、読めた分を残す
    if (toward === null) {
      memory.entries.set(key, remembered)
      // 断られたことも、いまの時点の答え（古くなった印を、消す。古くなった覚えを読み直す側が、断られた覚えを、繰り返し読みに行かないように）
      Object.assign(remembered, { settled: 'refused', error: admitted.error, value: undefined, revision: remembered.revision + 1, stale: false, stamp: stampOf(registry, entry, ids) })
      notify(registry)
    }
    return refused(admitted.error)
  }
  memory.entries.set(key, remembered)
  const { generation } = remembered
  const stamp = stampOf(registry, entry, ids)
  Object.assign(remembered, { input: { ...ids, ...admitted.resolved }, admitted: true, reading: remembered.reading + 1, revision: remembered.revision + 1 })
  if (toward === null) Object.assign(remembered, { stale: false, pushed: false, early: [] })
  // 外から届く変化は、読み始める前から受ける（読んでいるあいだに届いた項目を、取りこぼさない）
  syncWatches(registry, memory)
  notify(registry)

  /** @type {{ value: unknown } | { error: ElementError }} */
  let outcome
  try {
    const value = await external.read(remembered.input, cursor.value)
    outcome = external.pages.length > 0 && !Array.isArray(value) ? { error: { code: 'failed', message: `state ${entry.name} の read は、項目の並びを返します` } } : { value }
  } catch (error) {
    outcome = { error: errorOf(error) }
  }
  // 読んでいるあいだに忘れられた覚えには、書かない（結果は、そのまま返す）
  const kept = remembered.generation === generation && memory.entries.get(key) === remembered
  if (kept) Object.assign(remembered, { reading: remembered.reading - 1, revision: remembered.revision + 1 })
  try {
    if ('error' in outcome) {
      if (kept && toward === null) Object.assign(remembered, { settled: 'refused', error: outcome.error, value: undefined, stamp })
      return refused(outcome.error)
    }
    const json = entry.slot().json
    if (external.pages.length === 0) {
      // 読んでいるあいだに、外から新しい値が届いていたら、遅れて着いた応答で、上書きしない
      if (kept && !remembered.pushed) Object.assign(remembered, { value: outcome.value })
      if (kept) Object.assign(remembered, { settled: 'loaded', error: null, stamp, pushed: false })
      if (kept && stamp === stampOf(registry, entry, ids)) absorbRead(registry, entry, outcome.value, caller)
      return { ok: true, value: project(json, filterVisible(registry, entry, outcome.value, caller)) }
    }
    const read = /** @type {unknown[]} */ (outcome.value)
    const keyName = /** @type {string} */ (pageKeyOf(entry.name, entry.slot().shape))
    /** @type {Remembered} 覚えに書かないときは、このページだけの、仮の覚えから、続きの有無を答える */
    const held = kept ? remembered : { ...fresh(entry, key, ids, stamp), value: undefined }
    // 続きは、基準の項目（渡した、見分ける値）が、覚えている並びの中にあるときだけ、つなぐ。覚えていない所から読んだページは、そのページだけの並びにする
    const continued = toward !== null && held.settled === 'loaded' && Array.isArray(held.value) && held.value.some((item) => isRecord(item) && item[keyName] === cursor.value[toward])
    if (toward === null) {
      // 読んでいるあいだに外から届いた項目を、先頭の手前に足す（応答にもう入っている項目は、足さない）
      const merged = withArrived(read, held.early, keyName)
      Object.assign(held, { value: merged.items, arrived: merged.added, more: { before: true, after: read.length > 0 }, early: [] })
    } else {
      const value = joined(continued ? /** @type {unknown[]} */ (held.value) : undefined, read, cursor.value, keyName)
      // 空のページが返った向きは、終わる。ただし、基準の項目が、もう端でない（読んでいるあいだに、その先に項目が届いた）なら、終わりにしない
      const ended = read.length === 0 && (!continued || edgesOf(value, keyName)[toward] === cursor.value[toward])
      Object.assign(held, {
        value,
        more: { ...(continued ? held.more : { before: true, after: true }), ...(ended ? { [toward]: false } : {}) },
        ...(continued ? {} : { arrived: 0 }),
      })
    }
    Object.assign(held, { settled: 'loaded', error: null, stamp })
    if (kept && stamp === stampOf(registry, entry, ids)) absorbRead(registry, entry, read, caller)
    return { ok: true, value: project(json, filterVisible(registry, entry, read, caller)), ...pagingOf(entry, held) }
  } catch (error) {
    if (kept && toward === null) Object.assign(remembered, { settled: 'refused', error: { code: 'failed', message: messageOf(error) }, value: undefined, stamp })
    return refused({ code: 'failed', message: messageOf(error) })
  } finally {
    // 読んでいるあいだに古くなった覚え（操作が変えた、外から知らされた）は、古くなった印が付いたまま残る（コアは、読み直さない）
    notify(registry)
  }
}

/**
 * 外から読む状態を読めたとき、読んだ値の中の、ものの、別の形の項目を、その形の覚えに入れる（absorb）。
 * 同じものの別の形を読む状態そのものの値は、入れない。読んでいるあいだに古くなった値（操作が変えた）は、呼ぶ側が、渡さない。
 * @param {Registry} registry セッションの覚えを持つ写し
 * @param {StateEntry} entry 読んだ状態
 * @param {unknown} value 読んだ値（続きのある一覧は、いま読んだページ）
 * @param {RunCaller} caller
 */
function absorbRead(registry, entry, value, caller) {
  const forms = formStates(registry)
  if (forms.length === 0 || forms.some((form) => form.entry === entry)) return
  absorb(registry, entry.slot().shape, value, caller)
}

/**
 * 見るのをやめていたセッションが、また見始めるとき、受ける口を持つ状態の覚えに、古くなった印を付ける。
 * 見ていないあいだに書いた覚え（読み、済むと成り立つことで入れた値）は、書いた後の変化が届いていない。
 * @param {Memory} memory セッションの覚え
 */
function markUnwatched(memory) {
  for (const remembered of memory.entries.values()) {
    if ((remembered.entry.external?.watch ?? null) !== null) remembered.stale = true
  }
}

/**
 * 外から届く変化を受ける口（watch）を、見ているセッションに合わせる。
 * このセッションが見ている（通知を受けていて、読んだ覚えがある）状態と引数の組は、まだ受けていなければ、受け始める。
 * 見るのをやめたセッションの覚えには、古くなった印を付ける。見ているセッションが無くなった組は、止める関数を呼んで、やめる。
 * @param {Registry} registry
 * @param {Memory} memory セッションの覚え
 */
function syncWatches(registry, memory) {
  for (const [key, watching] of registry.watches) {
    for (const member of watching.members) {
      if (member.memory !== memory) continue
      // もう変化が届かないので、次に見るときには、値が古いかもしれない
      if (memory.watchers === 0) member.remembered.stale = true
      else if (memory.entries.get(key) === member.remembered) continue
      watching.members.delete(member)
    }
    if (watching.members.size > 0) continue
    registry.watches.delete(key)
    try {
      watching.stop()
    } catch {
      // NOTE: 止める関数の失敗で、読むことや、ほかの状態を止めることを、止めない
    }
  }
  if (memory.watchers === 0) return
  for (const remembered of memory.entries.values()) {
    const watch = remembered.entry.external?.watch ?? null
    if (watch === null || !remembered.admitted) continue
    const known = registry.watches.get(remembered.key)
    if (known !== undefined) {
      if (![...known.members].some((member) => member.remembered === remembered)) known.members.add({ memory, remembered })
      continue
    }
    /** @type {Watching} */
    const watching = { members: new Set([{ memory, remembered }]), stop: () => {} }
    registry.watches.set(remembered.key, watching)
    try {
      const stop = watch(remembered.input, (change) => { told(registry, remembered.entry, watching, change) })
      if (typeof stop === 'function') watching.stop = /** @type {() => void} */ (stop)
    } catch {
      // NOTE: 受け始めるのに失敗しても、読んだ値は、そのまま使える。変化は、届かない
    }
  }
}

/**
 * 外から届いた変化を、見ているセッションの覚えに書く。作者の watch が、tell を呼ぶたびに来る。
 * @param {Registry} registry
 * @param {StateEntry} entry 外から読む状態
 * @param {Watching} watching その状態と引数を見ているセッション
 * @param {unknown} change 何も無ければ「古くなった」。{ value } は新しい値。{ before: 項目の並び } は、先頭の手前に届いた項目
 * @throws 決めた形でないものを渡したとき。{ before } を、pages に before を書いていない状態に渡したとき
 */
function told(registry, entry, watching, change) {
  const wrong = () => new Error(`state ${entry.name} の watch: tell には、何も渡さない（古くなった）か、{ value: 新しい値 } か、{ before: 先頭の手前に届いた項目の並び } を渡します`)
  if (change !== undefined && !isRecord(change)) throw wrong()
  const arrived = change !== undefined && 'before' in change ? change.before : null
  if (change !== undefined && !('value' in change) && !Array.isArray(arrived)) throw wrong()
  if (Array.isArray(arrived) && !entry.external?.pages.includes('before')) throw new Error(`state ${entry.name} の watch: tell({ before }) は、pages に before を書いた状態だけが使えます`)
  for (const { remembered } of watching.members) {
    remembered.revision += 1
    if (change === undefined) {
      // 試し書き（語の一式・段 4a の 減 2）: 古くなった印を付けて、知らせるだけ。読み直すのは、値が要る側（画面、読む人、条件を確かめる実行）
      remembered.stale = true
    } else if (Array.isArray(arrived)) {
      const keyName = /** @type {string} */ (pageKeyOf(entry.name, entry.slot().shape))
      // 初めから読んでいる途中に届いた項目は、応答が着いたときにも足す（応答に入っていなければ、取りこぼしになる）
      if (remembered.reading > 0) remembered.early = [...arrived, ...remembered.early]
      if (Array.isArray(remembered.value)) {
        const merged = withArrived(remembered.value, arrived, keyName)
        Object.assign(remembered, { value: merged.items, arrived: remembered.arrived + merged.added })
      }
    } else {
      Object.assign(remembered, { value: change.value, settled: 'loaded', error: null, pushed: remembered.reading > 0, stale: false, stamp: stampOf(registry, entry, remembered.ids) })
    }
  }
  notify(registry)
}

/**
 * 同じものの別の形を読む状態。引数が、もの X を指す入力1つだけ（1つのものを指す、必須の入力）で、スキーマが、X の別の形である、外から読む状態。
 * NOTE: 最初に要るときに、1度だけ探す（スキーマが derived でも、その状態が、どのものの形を読むかは、変わらないものとして扱う）
 * @param {Registry} registry
 * @returns {FormState[]} 宣言の順
 */
function formStates(registry) {
  if (registry.forms.found !== null) return registry.forms.found
  registry.forms.found = [...registry.entries.values()].flatMap((entry) => {
    if (entry.type !== 'state' || entry.external === null || entry.external.input === null) return []
    const input = entry.external.input().shape
    const refs = inputRefs(registry, `state ${entry.name} の input`, input)
    const shape = unwrap(entry.slot().shape)
    if (input.kind !== 'object' || input.fields.length !== 1 || refs.length !== 1 || refs[0].many || !refs[0].required) return []
    if ((shape.kind !== 'object' && shape.kind !== 'variant') || shape.entity !== refs[0].entity) return []
    const [held] = heldInShape(`state ${entry.name} の schema`, shape)
    return [{ entry, entity: refs[0].entity, field: refs[0].field, key: held.key, keys: fieldKeys(shape) }]
  })
  return registry.forms.found
}

/**
 * その名前のものの、別の形を読む状態のうち、呼び出し元に見えているもの（内部の呼び出しは、すべて）。
 * @param {Registry} registry
 * @param {string} entityName
 * @param {RunCaller} caller
 * @returns {FormState[]}
 */
function formsOf(registry, entityName, caller) {
  return formStates(registry).filter((form) => form.entity === entityName && (caller === INTERNAL_CALLER || isPresentedTo(form.entry, caller)))
}

/**
 * 手元のものに、このセッションが覚えている、別の形の項目を足す。覚えが無い（まだ読んでいない、古くなった）形は、足さない。
 * 試し書き（語の一式・段 4a の 直 1）: 手元のものが、新しくない覚えの中にしか無いとき（stale に、その覚えを渡す）、その項目の値は、条件を確かめるのに使わない。
 * 別の形の項目は、新しい覚えがあれば、その値を使い、無ければ、まだ分からないものとして外す（その形を読む状態を読めば、分かる）。
 * ほかの項目は、値を残したまま、新しくない項目として記す（doubtful。解決には使える。条件が掛かれば、そのものを持つ状態を、読んでから確かめる）。
 * @param {Registry} registry セッションの覚えを持つ写し（覚えの無い宣言そのものなら、何も足さない）
 * @param {string} entityName ものの名前
 * @param {Record<string, unknown>} instance 手元のもの（状態の値の中の実体）
 * @param {string} key ものの見分ける項目の名前
 * @param {RunCaller} caller
 * @param {readonly Remembered[]} [stale] 手元のものが、新しくない覚えの中にしか無いとき、そのものを持つ覚え
 * @returns {Record<string, unknown>} 足す項目も、新しくない項目も無ければ、手元のものそのもの（写しを作らない）
 */
function enriched(registry, entityName, instance, key, caller, stale = []) {
  const { memory } = registry
  if (memory === null) return instance
  /** @type {Record<string, unknown>[]} 覚えている、別の形の値 */
  const extras = []
  /** @type {string[]} 手元のものに入っているが、まだ分からないものとして扱う項目 */
  const doubted = []
  for (const form of formsOf(registry, entityName, caller)) {
    const memoKey = memoryKey(form.entry.name, { [form.field]: instance[key] })
    const remembered = memory.entries.get(memoKey)
    if (remembered !== undefined && remembered.settled === 'loaded' && !isStale(registry, remembered) && isRecord(remembered.value)) {
      extras.push(remembered.value)
    } else if (stale.length > 0 || remembered?.stale === true || stampOf(registry, form.entry, { [form.field]: instance[key] }) !== UNTOUCHED) {
      // その形を変えると宣言した操作が、結果を出したあと（か、外から、古くなったと知らされたあと）は、手元のものに入っている、その形の項目も、信じない。
      // 手元のものが、新しくない覚えの中にしか無いときも、同じ
      doubted.push(...form.keys.filter((fieldKey) => fieldKey !== form.key && instance[fieldKey] !== undefined))
    }
  }
  if (extras.length === 0 && doubted.length === 0 && stale.length === 0) return instance
  const merged = { ...instance }
  for (const fieldKey of doubted) delete merged[fieldKey]
  Object.assign(merged, ...extras)
  if (stale.length > 0) {
    // 新しい覚えから足した項目と、見分ける項目を除いた残りが、新しくない項目
    const fresh = new Set([key, ...extras.flatMap((extra) => Object.keys(extra))])
    const keys = new Set(Object.keys(merged).filter((fieldKey) => !fresh.has(fieldKey)))
    if (keys.size > 0) doubtful.set(merged, { keys, holders: stale })
  }
  return merged
}

/**
 * ものの、別の形の値を、このセッションの覚えに入れる（読みには行かない）。済むと成り立つこと（ensures）で、項目の値が決まったときと、
 * 読んだ値の中に、その形の項目が入っていたときに使う。その形を読む状態を、この呼び出し元が読めない（読める条件に合わない）なら、入れない。
 * @param {Registry} registry セッションの覚えを持つ写し
 * @param {FormState} form その形を読む状態
 * @param {Record<string, unknown>} instance ものの実体（その状態の read に、引数として渡る値。外から届く変化を受ける口も、これを受ける）
 * @param {string} id ものの見分ける値
 * @param {Record<string, unknown>} value その形の値
 * @param {RunCaller} caller
 */
function remember(registry, form, instance, id, value, caller) {
  const { memory } = registry
  if (memory === null) return
  try {
    if (gateRefusal(registry, form.entry, caller) !== null) return
  } catch {
    return
  }
  const ids = { [form.field]: id }
  const key = memoryKey(form.entry.name, ids)
  const remembered = memory.entries.get(key) ?? fresh(form.entry, key, ids, '')
  memory.entries.set(key, remembered)
  Object.assign(remembered, {
    input: { [form.field]: instance }, admitted: true, value, settled: 'loaded', error: null, stale: false,
    // 読んでいる途中なら、遅れて着いた応答で、上書きしない
    pushed: remembered.reading > 0, stamp: stampOf(registry, form.entry, ids), revision: remembered.revision + 1,
  })
}

/**
 * 読んだ値の中の、ものの、別の形の項目を、その形の覚えに入れる（試し書き: 語の一式・段 2 の 追 2）。
 * 値の中の、ものの実体が、別の形の項目を、すべて持っていれば、その形を読んだのと同じに覚える。1つでも欠けていれば、何もしない（まだ分からないまま）。
 * @param {Registry} registry セッションの覚えを持つ写し
 * @param {Shape} shape 値の形（状態のスキーマか、操作の結果のスキーマを読んだもの）
 * @param {unknown} value 読んだ値（作者の元の値）
 * @param {RunCaller} caller
 */
function absorb(registry, shape, value, caller) {
  const { memory } = registry
  if (memory === null || value === null || value === undefined) return
  let learned = false
  for (const form of formStates(registry)) {
    if (caller !== INTERNAL_CALLER && !isPresentedTo(form.entry, caller)) continue
    const rest = form.keys.filter((fieldKey) => fieldKey !== form.key)
    if (rest.length === 0) continue
    for (const instance of instancesOf(shape, value, form.entity)) {
      const id = instance[form.key]
      if (typeof id !== 'string' || !rest.every((fieldKey) => instance[fieldKey] !== undefined)) continue
      remember(registry, form, instance, id, Object.fromEntries(form.keys.map((fieldKey) => [fieldKey, instance[fieldKey]])), caller)
      learned = true
    }
  }
  // 覚えた形が、外から届く変化を受ける口を持てば、見ているセッションは、受け始める
  if (learned) syncWatches(registry, memory)
}

/**
 * 済むと成り立つこと（ensures）を書く先（指したものの、別の形）に、いちばん新しく始まった実行の番号を付ける。run を呼ぶ直前に呼ぶ。
 * 同じものの、同じ形について、あとから始まった実行が在れば、先に始まった実行は、済んでも、ensures を、覚えに書かない（ensuring。古くなった印だけが残り、読み手が、読み直す）。
 * 先に始まった実行（やめる）が、あとから始まった実行（聞き直す）より遅く済んだときに、古い「済むと成り立つこと」で、新しい様子を、書き戻さないため
 * @param {Registry} registry
 * @param {ReadonlyMap<string, Ensured>} ensured 入力の項目ごとの、済むと成り立つこと
 * @param {Record<string, unknown>} resolved { 項目名: 実体 }
 * @param {RunCaller} caller
 * @returns {Map<string, number>} 書く先（scopeKey）から、この実行の番号へ
 */
function claim(registry, ensured, resolved, caller) {
  /** @type {Map<string, number>} */
  const turns = new Map()
  for (const { ref, condition } of ensured.values()) {
    if (condition === null) continue
    for (const thing of pointedBy(ref, resolved)) {
      for (const form of formsOf(registry, ref.entity, caller)) {
        const id = thing[form.key]
        if (typeof id !== 'string') continue
        const scope = scopeKey(form.entry.name, form.field, id)
        const turn = (registry.claims.get(scope) ?? 0) + 1
        registry.claims.set(scope, turn)
        turns.set(scope, turn)
      }
    }
  }
  return turns
}

/**
 * 済むと成り立つこと（ensures）を、このセッションの覚えに書く支度をする。操作の最後の結果が出たときに、古くする印（touch）の前に呼び、返した関数を、あとに呼ぶ。
 * 前: 指したものが、手元に、別の形の項目をすべて持っていて、覚えが無ければ、その値を覚えに写す（このあと、古くなったことを、覚えが運べるようにする）。
 * あと: 指したものの、別の形ごとに、
 * - その形の項目（見分ける項目を除く）が、すべて、1つの値に決まれば、その値を、読んだのと同じに覚える（読み直さない。追 3）
 * - 一部だけが決まれば、覚えている値の、その項目だけを書き換える（古くなったかは、changes の宣言のとおり）
 * - いくつかの値のどれか、としか決まらない項目があれば、その形の覚えを、古くする（まだ分からない、に戻す）
 * @param {Registry} registry セッションの覚えを持つ写し
 * @param {OperationEntry} entry
 * @param {ReadonlyMap<string, Ensured>} ensured 入力の項目ごとの、済むと成り立つこと（関数で書いたものも、呼んだあと）
 * @param {Record<string, unknown>} resolved { 項目名: 実体 }
 * @param {RunCaller} caller
 * @param {ReadonlyMap<string, number>} turns この実行が、始まるときに付けた番号（claim）。あとから始まった実行が在る書く先には、書かない
 * @returns {(() => void) | null} あとに呼ぶ関数。書くものが無ければ null
 */
function ensuring(registry, entry, ensured, resolved, caller, turns) {
  const { memory } = registry
  if (memory === null || ensured.size === 0) return null
  /** @type {{ form: FormState, thing: Record<string, unknown>, id: string, key: string, rest: string[], settled: Map<string, unknown>, open: boolean }[]} */
  const plans = []
  for (const { ref, condition } of ensured.values()) {
    if (condition === null) continue
    /** @type {Map<string, unknown>} 1つの値に決まる項目 */
    const settled = new Map()
    /** @type {Set<string>} いくつかの値のどれか、としか決まらない項目 */
    const open = new Set()
    for (const { narrowing } of condition.requirements) {
      if (narrowing.kind === 'equals') settled.set(narrowing.key, narrowing.value)
      else if (narrowing.kind === 'absent') settled.set(narrowing.key, null)
      else for (const fieldKey of narrowedKeys(narrowing)) open.add(fieldKey)
    }
    for (const fieldKey of open) settled.delete(fieldKey)
    for (const thing of pointedBy(ref, resolved)) {
      for (const form of formsOf(registry, ref.entity, caller)) {
        const id = thing[form.key]
        const rest = form.keys.filter((fieldKey) => fieldKey !== form.key)
        if (typeof id !== 'string' || !rest.some((fieldKey) => settled.has(fieldKey) || open.has(fieldKey))) continue
        const key = memoryKey(form.entry.name, { [form.field]: id })
        // 手元のものが、その形の項目をすべて持っていて、覚えが無ければ、いまの値を、覚えに写す
        if (!memory.entries.has(key) && rest.every((fieldKey) => thing[fieldKey] !== undefined)) {
          remember(registry, form, thing, id, Object.fromEntries(form.keys.map((fieldKey) => [fieldKey, thing[fieldKey]])), caller)
        }
        plans.push({ form, thing, id, key, rest, settled, open: rest.some((fieldKey) => open.has(fieldKey)) })
      }
    }
  }
  if (plans.length === 0) return null
  return () => {
    for (const { form, thing, id, key, rest, settled, open } of plans) {
      // あとから始まった実行が在れば、書かない（古くなった印のまま。読み手が、読み直す）
      if (turns.get(scopeKey(form.entry.name, form.field, id)) !== registry.claims.get(scopeKey(form.entry.name, form.field, id))) continue
      if (open) {
        const scope = scopeKey(form.entry.name, form.field, id)
        registry.versions.set(scope, (registry.versions.get(scope) ?? 0) + 1)
      }
      const decided = Object.fromEntries(rest.filter((fieldKey) => settled.has(fieldKey)).map((fieldKey) => [fieldKey, settled.get(fieldKey)]))
      if (rest.every((fieldKey) => settled.has(fieldKey))) {
        remember(registry, form, thing, id, { [form.key]: id, ...decided }, caller)
        continue
      }
      const remembered = memory.entries.get(key)
      if (remembered !== undefined && isRecord(remembered.value)) Object.assign(remembered, { value: { ...remembered.value, ...decided }, revision: remembered.revision + 1 })
    }
    syncWatches(registry, memory)
  }
}

/**
 * ものの項目のうち、手元に値が無く、このセッションが、まだ読んでいない（か、古くなった）、別の形を読む状態を読めば、分かるもの。
 * @param {Registry} registry
 * @param {string} entityName
 * @param {Record<string, unknown>} thing 指したもの（覚えている別の形の項目を、足したあとのもの）
 * @param {RunCaller} caller
 * @returns {Map<string, WantedRead>} 項目の名前から、読む状態と引数へ。無ければ空
 */
function readableKeys(registry, entityName, thing, caller) {
  /** @type {Map<string, WantedRead>} */
  const readable = new Map()
  if (registry.memory === null) return readable
  for (const form of formsOf(registry, entityName, caller)) {
    const id = thing[form.key]
    if (typeof id !== 'string') continue
    const remembered = registry.memory.entries.get(memoryKey(form.entry.name, { [form.field]: id }))
    if (remembered !== undefined && remembered.settled === 'loaded' && !isStale(registry, remembered)) continue
    for (const fieldKey of form.keys) {
      if (thing[fieldKey] === undefined && !readable.has(fieldKey)) readable.set(fieldKey, { state: form.entry, input: { [form.field]: id } })
    }
  }
  return readable
}

/** @param {import('./condition.js').Narrowing} narrowing @returns {string[]} 狭め方が読む、ものの項目の名前 */
const narrowedKeys = (narrowing) => (narrowing.kind === 'anyOf' ? narrowing.options.flat().map((one) => one.key) : narrowing.kind === 'none' ? [] : [narrowing.key])

/**
 * この呼び出し元が、いま、この操作を実行できるか。Session の can と、配置（まとまりがいま使えるか）が、この1つの判定を使う。
 * @param {Registry} registry
 * @param {OperationEntry} entry この呼び出し元に present されている操作
 * @param {Record<string, unknown>} ids { 項目名: ID }。ものを指す入力
 * @param {RunCaller} caller
 * @returns {boolean} 実行条件（状態と、呼び出し元に依る条件）が成り立ち、項目を解決できて、指したものが条件に合えば真。確かめる途中で例外になったら偽
 */
function isInvocable(registry, entry, ids, caller) {
  try {
    if (entry.settled !== null && !entry.settled(caller)) return false
    const refs = loadedRefs(registry, entry)
    const resolved = resolveRefs(registry, refs, ids, caller)
    // まだ読んでいない項目についての条件は、合わないとは言えないので、実行できるものとして答える（実行すれば、コアが読んでから確かめる）
    return resolved !== null && refs.every((ref) => {
      const conditions = conditionsNow(registry, ref, caller)
      return pointedBy(ref, resolved).every((thing) => verdictOf(registry, conditions, ref, thing, caller) !== 'unmet')
    })
  } catch {
    return false
  }
}

/**
 * @param {Registry} registry
 * @param {StateEntry | OperationEntry} entry present 済みのもの
 * @param {RunCaller} caller
 * @returns {Atom} 配置の規則が読む、この時点の宣言と状態の事実
 */
function atomOf(registry, entry, caller) {
  const label = /** @type {string} */ (/** @type {Presentation} */ (entry.presentation).name())
  if (entry.type === 'state') {
    const holds = heldInShape(`state ${entry.name} の schema`, entry.slot().shape).map((held) => held.name)
    return { type: 'state', name: entry.name, label, derivedFrom: entry.sources, holds }
  }
  const refs = loadedRefs(registry, entry)
  const changes = { changes: changesOf(registry, entry) }
  return {
    type: 'operation',
    name: entry.name,
    label,
    takesInput: entry.input !== null,
    // ものの操作: ものを1つ指す入力のうち、最初に書いたものが指すもの（subjectOf と同じ決まり）
    subject: refs.find((ref) => !ref.many)?.entity ?? null,
    readOnly: isReadOnly(changes),
    rereads: rereadNames(changes),
    dependsOn: dependedStates(registry, entry),
    touches: changes.changes.map((change) => change.name),
    ready: isInvocable(registry, entry, {}, caller),
  }
}

/**
 * 操作が依る状態の名前。実行条件を derived で書いた操作の、依存先の状態と、その状態を derived で決めている元の状態（たどれるだけ）。
 * @param {Registry} registry
 * @param {Pick<Gated, 'depends'>} entry
 * @returns {string[]} たどった順。同じ名前は一度だけ。実行条件を derived で書いていない操作は空
 */
function dependedStates(registry, entry) {
  return statesBehind(registry, entry.depends)
}

/**
 * 状態の名前から、その状態を derived で決めている元の状態を、たどれるだけたどる。
 * @param {Registry} registry
 * @param {readonly string[]} names derived の依存先の状態の名前
 * @returns {string[]} names と、その元の状態。たどった順。同じ名前は一度だけ
 */
function statesBehind(registry, names) {
  /** @type {string[]} */
  const found = []
  /** @param {readonly string[]} sources */
  const follow = (sources) => {
    for (const name of sources) {
      // 同じ状態は一度だけたどる（2つの道から同じ元の状態に着いても、たどり終わる）
      if (found.includes(name)) continue
      found.push(name)
      const source = registry.entries.get(name)
      if (source?.type === 'state') follow(source.sources)
    }
  }
  follow(names)
  return found
}

/**
 * 先に済ませる操作の名前。この操作が依る状態を変える操作（changes に、そのまま書いたものも、reread も）のうち、この操作自身を除いたもの。
 * 呼び出し元ごとに決める。その呼び出し元に present されていない操作は含めない（見えないものの名前を出さない）。
 * 宣言から決まり、いまの状態には依らない。断るときのエラーと、describe の操作の表現が、この1つの求め方を使う。
 * @param {Registry} registry
 * @param {Gated} entry 操作か、外から読む状態（読める条件が依る状態を変える操作を、答える）
 * @param {RunCaller} caller アプリ内部からの呼び出し（handle.invoke）には、宣言したすべての操作が見えているものとして扱う
 * @returns {string[]} 宣言の順。実行条件を derived で書いていない操作は空
 */
function firstOf(registry, entry, caller) {
  const depended = dependedStates(registry, entry)
  return [...registry.entries.values()]
    .filter((other) => other.type === 'operation' && other !== entry
      && (caller === INTERNAL_CALLER || isPresentedTo(other, caller))
      && changesOf(registry, other).some((change) => depended.includes(change.name)))
    .map((other) => other.name)
}

/**
 * @param {Registry} registry
 * @param {StateEntry | OperationEntry} entry present 済みのもの
 * @param {RunCaller} caller 先に済ませる操作と、結果が項目である一覧は、この呼び出し元に見えているものだけを出す
 * @returns {View} この時点の値で derived を解決した、ただのデータ
 */
function viewOf(registry, entry, caller) {
  const { name, purpose, shortName, done, extensions } = /** @type {Presentation} */ (entry.presentation)
  const text = {
    name: /** @type {string} */ (name()),
    purpose: /** @type {string | null} */ (purpose()),
    ...(shortName === null ? {} : { shortName: shortName() }),
    ...(done === null ? {} : { done: done() }),
  }
  if (entry.type === 'state') {
    const { json, shape } = entry.slot()
    const empty = /** @type {Presentation} */ (entry.presentation).empty
    return {
      type: 'state',
      name: entry.name,
      text,
      schema: json,
      key: keyOf(entry.name, shape),
      // 語を足していない状態の表現は、前と同じ鍵だけを持つ
      ...(entry.external === null ? {} : { external: externalViewOf(registry, entry, entry.external, caller) }),
      ...(empty === null ? {} : { empty: empty() }),
      ...(extensions === null ? {} : { extensions }),
    }
  }
  const input = entry.input === null ? null : entry.input()
  const refs = input === null ? [] : inputRefs(registry, `operation ${entry.name} の input`, input.shape)
  const unfilled = (text.done?.match(/\{([^{}]*)\}/g) ?? []).map((place) => place.slice(1, -1)).filter((place) => !refs.some((ref) => ref.field === place))
  if (unfilled.length > 0) throw new Error(`${entry.name} の done の {${unfilled.join('}、{')}} は、ものを指す入力の名前ではありません（在るのは ${refs.map((ref) => ref.field).join(' / ') || '無し'}）`)
  return {
    type: 'operation',
    name: entry.name,
    text,
    ...inputViewOf(registry, input, refs, caller),
    yields: entry.yields === null ? null : entry.yields().json,
    changes: changesOf(registry, entry).map((change) => ({ ...change })),
    [FIRST]: firstOf(registry, entry, caller),
    // 見えない一覧の名前は、出さない
    [ITEM_OF]: entry.item !== null && isPresentedTo(entry.item, caller) ? entry.item.name : null,
    // 語を足していない操作の表現は、前と同じ鍵だけを持つ
    ...(entry.ensures === null ? {} : {
      ensures: Object.fromEntries([...ensuredOf(registry, entry, refs)].map(([field, { condition }]) => [field, condition === null ? { byInput: /** @type {const} */ (true) } : { condition: condition.json }])),
    }),
    ...(entry.confirm === null ? {} : { confirm: entry.confirm.fixed === null ? { byInput: /** @type {const} */ (true) } : { question: entry.confirm.fixed() } }),
    ...(/** @type {Presentation} */ (entry.presentation).weight === null ? {} : { weight: /** @type {WeightName} */ (/** @type {Presentation} */ (entry.presentation).weight) }),
    ...(extensions === null ? {} : { extensions }),
  }
}

/**
 * 入力（操作の入力と、外から読む状態の引数）の表現。
 * @param {Registry} registry
 * @param {Loaded | null} input 入力のスキーマ。無ければ null
 * @param {readonly EntityRef[]} refs その中の、ものを指す項目
 * @param {RunCaller} caller
 * @returns {{ input: JsonSchema | null, refs: Record<string, EntityRefView> }}
 */
function inputViewOf(registry, input, refs, caller) {
  // derived で決める条件は、この呼び出し元の、この時点の値で出す。入力の JSON Schema の、番号の目印は、その時の条件に置き換える
  const computed = refs.some((ref) => ref.dynamics.length > 0)
  return {
    input: input === null ? null : computed ? withConditionsNow(registry, input.json, caller) : input.json,
    refs: Object.fromEntries(refs.map((ref) => {
      const condition = allOf(conditionsNow(registry, ref, caller).map((found) => found.json))
      const label = kindLabelOf(registry, ref.entity, caller)
      return [ref.field, {
        entity: ref.entity,
        many: ref.many,
        ...(condition === null ? {} : { condition }),
        ...(ref.checks.length === 0 ? {} : { checks: ref.checks.map((part) => part.description) }),
        ...(label === null ? {} : { label }),
      }]
    })),
  }
}

/**
 * @param {Registry} registry
 * @param {StateEntry} entry
 * @param {External} external
 * @param {RunCaller} caller
 * @returns {ExternalView}
 */
function externalViewOf(registry, entry, external, caller) {
  const input = external.input === null ? null : external.input()
  const refs = input === null ? [] : inputRefs(registry, `state ${entry.name} の input`, input.shape)
  const form = formStates(registry).find((found) => found.entry === entry)
  return {
    ...inputViewOf(registry, input, refs, caller),
    pages: [...external.pages],
    watched: external.watch !== null,
    of: form === undefined ? null : { entity: form.entity, field: form.field },
  }
}

/**
 * 並べた条件の JSON Schema を、1つにまとめる（すべて満たすこと）。
 * @param {readonly JsonSchema[]} conditions 並べた条件。allOf にまとめてあるものは、ほどいて並べ直す
 * @returns {JsonSchema | null} 1つなら、そのまま。2つ以上なら allOf。無ければ null
 */
function allOf(conditions) {
  const flat = conditions.flatMap((condition) => (Array.isArray(condition.allOf) ? /** @type {JsonSchema[]} */ (condition.allOf) : [condition]))
  return flat.length === 0 ? null : flat.length === 1 ? flat[0] : { allOf: flat }
}

/**
 * 入力の JSON Schema の、derived で決める条件の目印（番号）を、この呼び出し元の、この時点の条件に置き換えた写し。表現（describe）に出すためのもの。
 * 目印のある項目の x-entity-condition は、書いた条件と、derived が返した条件を、まとめたものになる（どちらも無ければ、鍵ごと無い）。
 * @param {Registry} registry
 * @param {JsonSchema} json 入力全体の JSON Schema
 * @param {RunCaller} caller
 * @returns {JsonSchema}
 */
function withConditionsNow(registry, json, caller) {
  /** @param {unknown} node @returns {unknown} */
  const rewrite = (node) => {
    if (Array.isArray(node)) return node.map(rewrite)
    if (!isRecord(node)) return node
    const numbers = node[ENTITY_DERIVED_KEY]
    if (!Array.isArray(numbers)) return Object.fromEntries(Object.entries(node).map(([key, inner]) => [key, rewrite(inner)]))
    const written = /** @type {JsonSchema | undefined} */ (node[ENTITY_CONDITION_KEY])
    const condition = allOf([...(written === undefined ? [] : [written]), ...numbers.flatMap((number) => {
      const found = conditionNow(registry, /** @type {Dynamic} */ (registry.dynamics.get(number)), caller)
      return found === null ? [] : [found.json]
    })])
    return {
      ...Object.fromEntries(Object.entries(node).filter(([key]) => key !== ENTITY_DERIVED_KEY && key !== ENTITY_CONDITION_KEY)),
      ...(condition === null ? {} : { [ENTITY_CONDITION_KEY]: condition }),
    }
  }
  return /** @type {JsonSchema} */ (rewrite(json))
}

/**
 * derived で決める条件の、この呼び出し元の、いまの値。依存先の状態を変えると宣言した操作が、結果を出したあとの、最初の1回だけ、derived を計算し、
 * 返ったスキーマを JSON Schema に直して読む。そのほかは、覚えている値を返す（作者の関数も、JSON Schema への変換も、走らない）。
 * caller に依る derived は、呼び出し元ごとに覚え、依らない derived は、app に1つだけ覚える。
 * 覚えを使うのは、描画の側。操作の実行は、覚えの無い Registry の写しを渡すので、必ず計算し直す（execute）。
 * @param {Registry} registry
 * @param {Dynamic} dynamic
 * @param {RunCaller} who
 * @returns {Condition | null} null は、いまは条件なし（derived が null を返した）
 * @throws derived の計算が失敗したとき、返した値が、形を狭めたスキーマでも null でもないとき、コアの読めない狭め方のとき、相手の形に無い項目を書いたとき。
 *   依存先が変わるまで、同じ例外を投げ直す
 */
function conditionNow(registry, dynamic, who) {
  const { part } = dynamic
  // 宣言の表（entries）は、app に1つ。セッションごとの写し（覚えを入れた Registry）をまたいで、同じ鍵になる
  const owner = callerParts.has(part) ? who : registry.entries
  const memos = registry.memos.get(owner) ?? new Map()
  registry.memos.set(owner, memos)
  const stamp = statesBehind(registry, derivedSources.get(part) ?? []).map((name) => registry.versions.get(name) ?? 0).join(' ')
  /** @type {Memo | undefined} */
  let memo = memos.get(part)
  if (memo === undefined || memo.stamp !== stamp) {
    try {
      const value = part.compute(who)
      memo = { stamp, checked: new Set(), condition: value === null ? null : narrowedCondition(dynamic.where, dynamic.prepare(value)) }
    } catch (error) {
      memo = { stamp, checked: new Set(), error }
    }
    memos.set(part, memo)
  }
  if (!('error' in memo) && memo.condition !== null && !memo.checked.has(dynamic)) {
    // 同じ derived を、別の場所（ref の条件と、where）に書いたときは、場所ごとに、相手の形に無い項目が無いことを、一度だけ確かめる
    try {
      assertKnownFields(dynamic.where, memo.condition, dynamic.subject, dynamic.known())
      memo.checked.add(dynamic)
    } catch (error) {
      memo = { stamp, checked: memo.checked, error }
      memos.set(part, memo)
    }
  }
  if ('error' in memo) throw memo.error
  return memo.condition
}

/**
 * ものを指す入力の、いまの宣言の条件の並び。書いた条件（形を狭めたスキーマ）と、derived が、この呼び出し元に、いま返している条件。
 * @param {Registry} registry
 * @param {EntityRef} ref
 * @param {RunCaller} caller
 * @returns {Condition[]} すべて満たすこと。無ければ空
 */
function conditionsNow(registry, ref, caller) {
  return [...(ref.condition === null ? [] : [ref.condition]), ...ref.dynamics.flatMap((dynamic) => {
    const found = conditionNow(registry, dynamic, caller)
    return found === null ? [] : [found]
  })]
}

/**
 * @param {Registry} registry
 * @param {OperationEntry} entry
 * @returns {EntityRef[]} いまの入力のスキーマの、ものを指す項目
 */
function loadedRefs(registry, entry) {
  return entry.input === null ? [] : inputRefs(registry, `operation ${entry.name} の input`, entry.input().shape)
}

/**
 * @param {Registry} registry
 * @param {OperationEntry | StateEntry} entry 操作か、状態
 * @returns {EntityRef[]} 操作の入力か、外から読む状態の引数の、ものを指す項目。同期の read の状態と、引数の無い状態は空
 */
function inputRefsOf(registry, entry) {
  if (entry.type === 'operation') return loadedRefs(registry, entry)
  const input = entry.external?.input ?? null
  return input === null ? [] : inputRefs(registry, `state ${entry.name} の input`, input().shape)
}

/**
 * @param {StateEntry | OperationEntry} entry
 * @param {RunCaller} caller
 */
function isPresentedTo(entry, caller) {
  return audienceOf(entry).some((kind) => kind === caller.kind)
}

/**
 * @param {StateEntry | OperationEntry} entry
 * @returns {readonly ActorKind[]} present している相手の種類。present していなければ空
 */
const audienceOf = (entry) => (entry.presentation === null ? [] : entry.presentation.to ?? ACTOR_KINDS)

/**
 * 組み立ての終わりに、present した操作と一覧の、derived で書いた条件が、見せていない状態に依っていないことを確かめる。
 * すべての宣言が済んでから確かめるので、present の順（操作を先に present して、あとから状態を present する）には依らない。
 * derived の入力は、ここでは読まない（読むたびに形が決まる。operation が、読むたびに確かめる）。
 * @param {Registry} registry
 * @throws 条件が、その操作（一覧）を present している相手に、見せていない状態に依るとき（assertShown）
 */
function assertPresentedConditions(registry) {
  for (const entry of registry.presented) {
    if (entry.type === 'operation') {
      if (entry.inputFixed) assertRefsShown(registry, entry, loadedRefs(registry, entry))
      continue
    }
    if (entry.external !== null && entry.external.input !== null && entry.external.inputFixed) {
      assertRefsShown(registry, entry, inputRefs(registry, `state ${entry.name} の input`, entry.external.input().shape))
    }
    const where = entry.presentation?.where ?? null
    if (where?.kind === 'derived') assertShown(registry, entry, where.dynamic.part, `${entry.name} の where（derived）`, 'どの項目が見えるかから、その状態の値が読めます')
  }
}

/**
 * 組み立ての終わりに、操作の ensures（済むと成り立つこと）を、1度読んで確かめる。すべての宣言が済んでから確かめるので、宣言の順には依らない。
 * 関数で書いた項目（入力による）は、ここでは、どの入力のものかだけを確かめる（返すスキーマは、実行のときに確かめる）。
 * @param {Registry} registry
 * @throws ものを指す入力でない項目を書いたとき、スキーマが、形を狭めたものでないとき、ものの形に無い項目を書いたとき
 */
function assertEnsured(registry) {
  for (const entry of registry.entries.values()) {
    if (entry.type === 'operation' && entry.ensures !== null) ensuredOf(registry, entry, loadedRefs(registry, entry))
  }
}

/**
 * @typedef {{ ref: EntityRef, condition: Condition | null }} Ensured
 *   済むと成り立つことの、入力の項目1つ分。condition は、指したものについての条件（関数で書いたものを、まだ呼んでいなければ null）
 */

/** @type {WeakMap<OperationEntry, Map<string, { entity: string, condition: Condition }>>} 操作から、スキーマで書いた ensures を読んだものへ（入力の項目名から）。1度だけ読む */
const ensuredCache = new WeakMap()

/** @param {unknown} written ensures の項目に書かれたもの @returns {boolean} 入力を受ける関数か（arktype の型は、関数だが、スキーマ） */
const isByInput = (written) => typeof written === 'function' && !('~standard' in written)

/**
 * その名前のものの形にある項目の名前。そのものを含む状態（別の形を読む状態も）の形から集める。
 * @param {Registry} registry
 * @param {string} name ものの名前
 * @returns {string[]}
 */
const entityKeys = (registry, name) => entityFields(holdersIn(registry, name).map(({ holder }) => holder.slot().shape), name).map((field) => field.key)

/**
 * ensures の項目に書かれたスキーマ（か、関数が返したスキーマ）を、条件として読む。確かめは、ref に並べる条件と同じ。
 * @param {Registry} registry
 * @param {OperationEntry} entry
 * @param {EntityRef} ref その項目の、ものを指す入力
 * @param {unknown} schema
 * @returns {Condition}
 * @throws スキーマでないとき、形を狭めたものでないとき、コアが読めない狭め方のとき、ものの形に無い項目を書いたとき、どれにも合わない形（never）のとき
 */
function ensuredCondition(registry, entry, ref, schema) {
  const where = `operation ${entry.name} の ensures の ${ref.field}`
  const prepare = declaredEntities.get(ref.entity)?.prepare ?? ((/** @type {unknown} */ same) => same)
  const condition = narrowedCondition(where, prepare(schema))
  if (condition.requirements.some(({ narrowing }) => narrowing.kind === 'none')) throw new Error(`${where} に、どれにも合わない形（never）は書けません。済むと成り立つ値を書きます`)
  assertKnownFields(where, condition, `もの ${ref.entity} の形`, entityKeys(registry, ref.entity))
  return condition
}

/**
 * 操作の ensures を、入力の項目ごとに読む。スキーマで書いた項目は、条件にする。関数で書いた項目は、input を渡せば、呼んで、返ったスキーマを条件にする。
 * @param {Registry} registry
 * @param {OperationEntry} entry
 * @param {readonly EntityRef[]} refs いまの入力のスキーマの、ものを指す項目
 * @param {Record<string, unknown> | null} [input] 検証と解決を済ませた入力（run に渡すのと同じ）。null なら、関数で書いた項目は、呼ばない
 * @returns {Map<string, Ensured>} 入力の項目名から。ensures を書いていない操作は空
 * @throws ものを指す入力でない項目を書いたとき。スキーマ（か、関数が返したもの）が、ensuredCondition の確かめに通らないとき
 */
function ensuredOf(registry, entry, refs, input = null) {
  /** @type {Map<string, Ensured>} */
  const ensured = new Map()
  if (entry.ensures === null) return ensured
  const cache = ensuredCache.get(entry) ?? new Map()
  ensuredCache.set(entry, cache)
  for (const [field, written] of Object.entries(entry.ensures)) {
    const ref = refs.find((candidate) => candidate.field === field)
    if (ref === undefined) {
      throw new Error(`operation ${entry.name} の ensures の ${field} は、ものを指す入力ではありません（ものを指す入力: ${refs.map((candidate) => candidate.field).join('、') || 'なし'}）`)
    }
    if (isByInput(written)) {
      ensured.set(field, { ref, condition: input === null ? null : ensuredCondition(registry, entry, ref, /** @type {(input: Record<string, unknown>) => unknown} */ (written)(input)) })
      continue
    }
    const known = cache.get(field)
    const read = known !== undefined && known.entity === ref.entity ? known : { entity: ref.entity, condition: ensuredCondition(registry, entry, ref, written) }
    cache.set(field, read)
    ensured.set(field, { ref, condition: read.condition })
  }
  return ensured
}

/**
 * 操作の、ものを指す入力に並べた、derived の条件が、見せていない状態に依っていないことを確かめる。
 * @param {Registry} registry
 * @param {OperationEntry | StateEntry} entry 操作か、外から読む状態。だれにも present していないもの（内部からだけ呼ぶ操作）は、確かめない
 * @param {readonly EntityRef[]} refs その入力の、指す項目
 * @throws assertShown と同じ
 */
function assertRefsShown(registry, entry, refs) {
  for (const ref of refs) {
    for (const { part } of ref.dynamics) {
      assertShown(registry, entry, part, `${entry.type} ${entry.name} の入力 ${ref.field} の条件（derived）`, '条件が依る状態の値は、その相手の表現（入力の条件）と、断る文言に出ます')
    }
  }
}

/**
 * 決まり（第5版）: derived で書いた条件（ref の条件と、present の where）は、その操作（一覧）を present している相手の種類それぞれに、見せている状態にだけ依れる。
 * 表示指示（present）のない状態は非公開なので、その値が、条件を通して外へ出ないようにする。依存先の caller は、状態ではなく、本人の値なので、確かめない。
 * @param {Registry} registry
 * @param {StateEntry | OperationEntry} entry 条件を書いた操作か、一覧の状態。present している相手が、確かめる相手
 * @param {Derived<unknown>} part 条件の derived
 * @param {string} written 例外の文言に出す、条件を書いた場所
 * @param {string} leak 例外の文言に出す、見せていない状態の値の、外への出方
 * @throws 依存先の状態（導いた状態を通して依る、元の状態を含む）が、相手のだれかに、present されていないか、where で絞って present されているとき。
 *   文言は、どの条件が、どの状態に依っていて、どの相手に見せていないかと、直し方を言う
 */
function assertShown(registry, entry, part, written, leak) {
  const audience = audienceOf(entry)
  for (const direct of derivedSources.get(part) ?? []) {
    const unshown = audience.flatMap((kind) => unshownBehind(registry, direct, kind).map((found) => ({ ...found, kind })))
    if (unshown.length === 0) continue
    const [{ name, filtered }] = unshown
    const kinds = [...new Set(unshown.filter((found) => found.name === name && found.filtered === filtered).map((found) => found.kind))].join('・')
    const through = direct !== name
    const depends = `${written}は、${through ? `状態 ${direct} を通して、` : ''}状態 ${name} に依りますが、`
    throw new Error(filtered
      ? `${depends}${name} は、${kinds} に、where で絞って present しています。絞られて見えない項目の値が、条件から読めます。条件が依る値を、絞らずに present している状態に分けるか、${entry.name} を ${kinds} に present しないようにします（present の to）`
      : `${depends}${name} は、${kinds} に present していません。${leak}。${through ? `${direct} か ` : ''}${name} を ${kinds} にも present するか、${entry.name} を ${kinds} に present しないようにします（present の to）。呼び出し元自身の値は、${CALLER_WORD} に依る derived で書けます`)
  }
}

/**
 * 状態と、その状態を derived で決めている元の状態のうち、その種類の相手に、値を見せていないもの。
 * 絞り込まずに present している状態は、見せている（そこで止まる。作者が、その値を見せると決めている）。
 * 見せていない状態が、導いた状態（read が derived）なら、元の状態へたどる（元の状態が、すべて見えていれば、見えている値から決まる）。
 * @param {Registry} registry
 * @param {string} name 状態の名前
 * @param {ActorKind} kind
 * @returns {{ name: string, filtered: boolean }[]} 見せていない状態。filtered は、where で絞って present している（絞られて見えない項目がある）か。すべて見せていれば空
 */
function unshownBehind(registry, name, kind) {
  const source = /** @type {StateEntry} */ (registry.entries.get(name))
  const presented = audienceOf(source).includes(kind)
  if (presented && source.presentation?.where === null) return []
  if (source.sources.length > 0) return source.sources.flatMap((deeper) => unshownBehind(registry, deeper, kind))
  return [{ name, filtered: presented }]
}

/**
 * present されている状態の、この呼び出し元に見える値。where を書いた一覧は、その条件に合う項目だけ。
 * @param {Registry} registry
 * @param {StateEntry} entry
 * @param {RunCaller} caller
 */
function visibleValue(registry, entry, caller) {
  return filterVisible(registry, entry, entry.read(), caller)
}

/**
 * 状態の値のうち、この呼び出し元に見える分。where を書いた一覧は、その条件に合う項目だけ。
 * @param {Registry} registry
 * @param {StateEntry} entry
 * @param {unknown} value 作者の元の値（同期の read の値か、外から読んで覚えた値）
 * @param {RunCaller} caller
 */
function filterVisible(registry, entry, value, caller) {
  const where = entry.presentation?.where ?? null
  if (where === null) return value
  if (!Array.isArray(value)) throw new Error(`${entry.name} は一覧状態ではないので where で絞り込めません`)
  if (where.kind === 'check') return value.filter((item) => passes(where.part, item))
  const condition = where.kind === 'fixed' ? where.condition : conditionNow(registry, where.dynamic, caller)
  return condition === null ? value : value.filter((item) => condition.requirements.every((requirement) => requirement.allows(item)))
}

/**
 * ものを指す入力を、ID から作者の実体へ解決する。
 * そのものを含む状態のうち、呼び出し元に見えているもの（内部の呼び出しは、すべて）の値の中から探す。どの状態で見つかっても、同じものとして扱う。
 * @param {Registry} registry
 * @param {readonly EntityRef[]} refs
 * @param {Record<string, unknown>} ids { 項目名: ID }。複数のものを指す項目は、ID の配列
 * @param {RunCaller} caller
 * @returns {Record<string, unknown> | null} { 項目名: 実体 }（複数のものを指す項目は、実体の配列）。解決できない項目があれば null。省ける項目を省いたら、その項目は入らない
 */
function resolveRefs(registry, refs, ids, caller) {
  /** @type {Record<string, unknown>} */
  const resolved = {}
  for (const ref of refs) {
    const { field, required } = ref
    const id = ids[field]
    if (!required && (id === undefined || id === null)) continue
    const pool = poolOf(registry, ref.entity, caller)
    /** @param {unknown} wanted */
    const find = (wanted) => {
      const matches = pool.filter(({ instance, key }) => instance[key] === wanted)
      // 新しい出どころ（同期に読む状態か、古くなっていない覚え）に在れば、それを使う。新しくない覚えの中にしか無いものも、解決には使う（項目の値は、条件に使わない）
      const found = matches.find((match) => match.source === null) ?? matches.at(0)
      if (found === undefined) return undefined
      const stale = found.source === null ? [] : matches.flatMap((match) => (match.source === null ? [] : [match.source]))
      // このセッションが覚えている、別の形の項目を足す（覚えが無ければ、手元の実体そのもの）
      return enriched(registry, ref.entity, found.instance, found.key, caller, [...new Set(stale)])
    }
    const found = ref.many ? (Array.isArray(id) ? id.map(find) : [undefined]) : find(id)
    if (found === undefined || (Array.isArray(found) && found.includes(undefined))) return null
    resolved[field] = found
  }
  return resolved
}

/**
 * その名前のものの実体のうち、呼び出し元に見えているもの。そのものを含む状態のうち、呼び出し元に見えているもの（内部の呼び出しは、すべて）の値の中から集める。
 * @param {Registry} registry
 * @param {string} name ものの名前
 * @param {RunCaller} caller
 * @returns {Pooled[]} 実体と、見分ける項目の名前と、出どころの覚えが新しくないとき、その覚え。状態の宣言の順、値の中で見つけた順。同じものが、2つの状態に出ていれば、2つ入る
 */
function poolOf(registry, name, caller) {
  return holdersIn(registry, name).flatMap((/** @returns {Pooled[]} */ ({ holder, key }) => {
    if (caller !== INTERNAL_CALLER && !isPresentedTo(holder, caller)) return []
    if (holder.external === null) {
      const value = caller === INTERNAL_CALLER ? holder.read() : visibleValue(registry, holder, caller)
      return instancesOf(holder.slot().shape, value, name).map((instance) => ({ instance, key, source: null }))
    }
    // 外から読む状態の中のものは、このセッションが読んで覚えた分だけが、見えている。同じものの別の形を読む状態の値は、ものの実体には数えない（項目として足す）
    if (registry.memory === null || formStates(registry).some((form) => form.entry === holder)) return []
    const shape = holder.slot().shape
    return [...registry.memory.entries.values()].flatMap((remembered) => {
      if (remembered.entry !== holder || remembered.value === undefined) return []
      const source = isStale(registry, remembered) ? remembered : null
      return instancesOf(shape, caller === INTERNAL_CALLER ? remembered.value : filterVisible(registry, holder, remembered.value, caller), name).map((instance) => ({ instance, key, source }))
    })
  }))
}

/**
 * 入力が指したものの並び。
 * @param {EntityRef} ref
 * @param {Record<string, unknown>} resolved resolveRefs が返した { 項目名: 実体 }
 * @returns {Record<string, unknown>[]} 省ける入力を省いたら空。1つのものを指す入力は、1つ
 */
function pointedBy(ref, resolved) {
  if (!Object.hasOwn(resolved, ref.field)) return []
  return /** @type {Record<string, unknown>[]} */ (ref.many ? resolved[ref.field] : [resolved[ref.field]])
}

/**
 * check の関数を、指したもの1つだけを渡して呼ぶ。
 * @param {Check<never>} part
 * @param {Record<string, unknown>} thing 指したものの値
 * @returns {boolean}
 * @throws 関数が、真偽を、同期に返さなかったとき（Promise を返したときを含む）
 */
function passes(part, thing) {
  const result = /** @type {unknown} */ (part.test(/** @type {never} */ (thing)))
  if (typeof result === 'boolean') return result
  // NOTE: 返された Promise は待たない。拒否されても、捕まえられない拒否にしない
  if (isThenable(result)) void Promise.resolve(result).catch(() => {})
  throw new Error(`${CHECK}「${part.description}」の関数は、真偽を、同期に返します（返したのは、${isThenable(result) ? 'Promise' : typeof result}）`)
}

/**
 * ものの値が、入力に並べた条件に合うか。実行できるかと、いま指せるものを答えるときに使う（合わない所は集めない）。
 * 宣言の条件を先に確かめ、合わなければ、check の関数は呼ばない。
 * 合わない宣言の条件が、どれも、このセッションがまだ読んでいない項目（別の形を読む状態を読めば分かる項目）についてのものなら、合わないとは言わず、まだ分からない、と答える。
 * @param {Registry} registry
 * @param {readonly Condition[]} conditions その入力の、いまの宣言の条件（conditionsNow で読んだもの。ものごとには、読み直さない）
 * @param {EntityRef} ref
 * @param {Record<string, unknown>} thing
 * @param {RunCaller} caller
 * @returns {'met' | 'unmet' | 'unknown'}
 */
function verdictOf(registry, conditions, ref, thing, caller) {
  const requirements = conditions.flatMap((condition) => condition.requirements)
  // 新しくない項目についての条件は、合うとも、合わないとも言わない（まだ分からない）。関数の条件は、新しくない項目が1つでもあれば、呼ばない
  const doubt = doubtful.get(thing)
  const doubted = doubt === undefined ? [] : requirements.filter((requirement) => narrowedKeys(requirement.narrowing).some((key) => doubt.keys.has(key)))
  const failing = requirements.filter((requirement) => !doubted.includes(requirement) && !requirement.allows(thing))
  if (failing.length > 0) {
    const readable = readableKeys(registry, ref.entity, thing, caller)
    const waiting = readable.size > 0 && failing.every((requirement) => {
      const keys = narrowedKeys(requirement.narrowing)
      return keys.length > 0 && keys.every((key) => readable.has(key))
    })
    if (!waiting) return 'unmet'
  }
  if (doubt !== undefined && (doubted.length > 0 || ref.checks.length > 0)) return 'unknown'
  if (!ref.checks.every((part) => passes(part, thing))) return 'unmet'
  return failing.length > 0 ? 'unknown' : 'met'
}

/**
 * 指したものが、入力に並べた条件に合うかを確かめて、合わない条件を集める。断るときに使う（宣言の条件も、関数の条件も、すべて確かめる）。
 * 文言は、ここで作る。宣言の条件は、項目の表示名と狭め方から、関数の条件は、説明文から。検証ライブラリの文言は、出さない。
 * 合わない宣言の条件のうち、このセッションがまだ読んでいない項目（別の形を読む状態を読めば分かる項目）だけについてのものは、合わない条件には数えず、読む状態を集める。
 * @param {Registry} registry
 * @param {readonly EntityRef[]} refs
 * @param {Record<string, unknown>} resolved resolveRefs が返した { 項目名: 実体 }
 * @param {RunCaller} caller 項目の表示名は、この呼び出し元に見えている状態の形から読む
 * @param {boolean} final 真なら、まだ読んでいない項目についての条件も、合わない条件に数える（読んだあとの確かめ。読む状態が無いときも、こうなる）
 * @returns {{ unmet: { clause: string, issue: Unmet }[], unknown: WantedRead[] }}
 *   unmet は、合わない条件（clause は、その条件を言う文）。unknown は、確かめるために読む状態と引数（同じ組は一度だけ）。すべて合えば、どちらも空
 */
function unmetOf(registry, refs, resolved, caller, final) {
  /** @type {Map<string, WantedRead>} 覚えの鍵から、読む状態と引数へ */
  const unknown = new Map()
  const unmet = refs.flatMap((ref) => {
    const requirements = conditionsNow(registry, ref, caller).flatMap((condition) => condition.requirements)
    return pointedBy(ref, resolved).flatMap((thing, index) => {
      const at = [ref.field, ...(ref.many ? [index] : [])]
      // 新しくない項目（試し書き: 段 4a の 直 1）についての条件は、合うとも、合わないとも言わず、そのものを持つ状態を、読んでから確かめる。
      // 関数の条件は、ものの全体を受け取るので、新しくない項目が1つでもあれば、同じ。読んだあとの確かめ（final）では、手元の値で決める
      const doubt = final ? undefined : doubtful.get(thing)
      const doubted = doubt === undefined ? [] : requirements.filter((requirement) => narrowedKeys(requirement.narrowing).some((key) => doubt.keys.has(key)))
      const held = doubt !== undefined && (doubted.length > 0 || ref.checks.length > 0)
      if (held) for (const holder of doubt.holders) unknown.set(holder.key, { state: holder.entry, input: holder.ids })
      const failing = requirements.filter((requirement) => !doubted.includes(requirement) && !requirement.allows(thing))
      const readable = final || failing.length === 0 ? null : readableKeys(registry, ref.entity, thing, caller)
      const narrowings = failing.flatMap((requirement) => {
        const keys = narrowedKeys(requirement.narrowing)
        if (readable === null || keys.length === 0 || !keys.every((key) => readable.has(key))) return [requirement.narrowing]
        for (const key of keys) {
          const wanted = /** @type {WantedRead} */ (readable.get(key))
          unknown.set(memoryKey(wanted.state.name, wanted.input), wanted)
        }
        return []
      })
      const fields = narrowings.length === 0 ? [] : labelledFields(registry, ref.entity, caller)
      return [
        ...narrowings.map((narrowing) => {
          const clause = clauseOf(narrowing, fields)
          return { clause, issue: { path: 'key' in narrowing ? [...at, narrowing.key] : at, message: `条件「${clause}」に合いません`, narrowing } }
        }),
        ...(held ? [] : ref.checks).filter((part) => !passes(part, thing)).map((part) => ({
          clause: part.description,
          issue: { path: at, message: `条件「${part.description}」に合いません`, check: part.description },
        })),
      ]
    })
  })
  return { unmet, unknown: [...unknown.values()] }
}

/**
 * その名前のものの形の項目。表示名の出どころ。そのものを含む状態のうち、呼び出し元に見えているもの（内部の呼び出しは、すべて）の形から集める。
 * @param {Registry} registry
 * @param {string} name ものの名前
 * @param {RunCaller} caller
 * @returns {import('./shape.js').Field[]}
 */
function labelledFields(registry, name, caller) {
  const holders = holdersIn(registry, name).filter(({ holder }) => caller === INTERNAL_CALLER || isPresentedTo(holder, caller))
  return entityFields(holders.map(({ holder }) => holder.slot().shape), name)
}

/**
 * 入力全体を、ライブラリの validate に1回通す。
 * 宣言に無い項目は、ライブラリの挙動（zod と valibot は黙って落とし、arktype は残す）に任せず、ここで断る。
 * @param {Loaded | null} loaded 入力のスキーマ。入力の無い操作は null
 * @param {unknown} input
 * @returns {Validation | Promise<Validation>} validate が Promise を返したときだけ Promise
 */
function checkInput(loaded, input) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, issues: [{ path: [], message: '項目名から値への対応が必要です' }] }
  }
  const declared = loaded === null ? [] : /** @type {ObjectShape} */ (loaded.shape).fields.map((field) => field.key)
  /** @type {Issue[]} */
  const undeclared = Object.keys(input).filter((key) => !declared.includes(key)).map((key) => ({ path: [key], message: '宣言されていない項目です' }))
  /** @param {Validation} checked @returns {Validation} */
  const merge = (checked) => (undeclared.length === 0 ? checked : { ok: false, issues: [...undeclared, ...(checked.ok ? [] : checked.issues)] })
  if (loaded === null) return merge({ ok: true, value: {} })
  const checked = validate(loaded.schema, input)
  return checked instanceof Promise ? checked.then(merge) : merge(checked)
}

/** この呼び出し元に present されていない操作を、呼んだときと、断りを聞いたときの文言 */
const NO_SUCH_OPERATION = 'その名前の操作はありません'

/**
 * 条件（when）の断り。操作の実行条件と、外から読む状態の読める条件が、同じ決め方を使う。
 * @param {Registry} registry
 * @param {Gated} entry 操作か、外から読む状態
 * @param {RunCaller} caller
 * @returns {ElementError | null} 条件が成り立てば（か、条件を書いていなければ）null
 */
function gateRefusal(registry, entry, caller) {
  if (entry.settled === null || entry.settled(caller)) return null
  // 先に済ませる操作があれば、名前を添える。見えている前提の無い呼び出し元には、何も添えない
  const first = firstOf(registry, entry, caller)
  const details = first.length === 0 ? {} : { [FIRST]: first }
  // 条件が caller に依るなら、呼び出し元のせいの断りとして返す。caller と状態の両方に依る条件は、どちらのせいかを分けられないので、
  // 呼び出し元のせいとして返し、状態に依る分の、先に済ませる操作も添える
  return entry.byCaller
    ? { code: 'not_permitted', message: entry.type === 'state' ? 'この呼び出し元は、この状態を読めません' : 'この呼び出し元は、この操作を実行できません', ...details }
    : { code: 'unavailable', message: entry.type === 'state' ? 'いまはこの状態を読めません' : 'いまはこの操作を実行できません', ...details }
}

/**
 * @typedef {{ ok: true, resolved: Record<string, unknown> } | { ok: false, error: ElementError }} Admitted
 *   確かめの結果。通れば、resolved に { 項目名: 実体 }。断るなら、その断り
 * @typedef {Admitted | { ok: false, unknown: WantedRead[] }} Admission
 *   unknown は、合わない条件は無いが、まだ読んでいない項目についての条件が残っているとき。確かめるために読む状態と引数
 */

/**
 * 入力の検証のあとの確かめ。実行条件（状態と、呼び出し元に依る条件）→ ものを指す入力の解決 → 指したものの宣言の条件と関数の条件、の順。
 * 操作の実行（execute）と、実行せずに断りを答える口（Session の refusal）と、外から読む状態を読むとき（load）が、この1つを使う（判定・種類・文言・添えるものを、2か所に書かない）。
 * @param {Registry} registry 実行は、覚えの無い写しを渡す（derived の条件を作り直す）。描画の側は、そのまま渡す（覚えた条件を使う）
 * @param {(OperationEntry | StateEntry) & Gated} entry この呼び出し元に present されている操作か、外から読む状態
 * @param {readonly EntityRef[]} refs 入力のスキーマの、ものを指す項目
 * @param {Record<string, unknown>} ids { 項目名: ID }。複数のものを指す項目は、ID の配列
 * @param {RunCaller} caller
 * @param {boolean} final 真なら、まだ読んでいない項目についての条件も、合わない条件として断る（読んだあとの確かめ）
 * @param {boolean} [complete] ids が、検証を済ませた入力の全体か（実行のとき、真）。偽（描画の側の先読み。ものを指す入力だけ）なら、
 *   入力を受ける関数で書いた ensures を、呼べなかったときに、「もう済んでいる」かを、確かめずに済ませる
 * @returns {Admission} 確かめる途中の例外は、failed の断りにする
 */
function admit(registry, entry, refs, ids, caller, final, complete = false) {
  /** @param {ErrorCode} code @param {string} message @param {Omit<ElementError, 'code' | 'message'>} [details] 添えるもの。無い項目は、鍵ごと持たせない */
  const refused = (code, message, details = {}) => ({ ok: /** @type {const} */ (false), error: { code, message, ...details } })
  try {
    // 状態に依る条件は、指す先を探すより先に確かめる。成り立たないあいだは、指す先が見えていないことが多く、先に済ませる操作を案内できなくなるため
    const gated = gateRefusal(registry, entry, caller)
    if (gated !== null) return { ok: false, error: gated }
    const resolved = resolveRefs(registry, refs, ids, caller)
    if (resolved === null) return refused('unresolved_reference', '指定した項目は、一覧にありません')
    // 断る理由は、指したものの側にある。先に済ませる操作は添えず、どの入力のものが、どの条件に合わないかを添える
    const { unmet, unknown } = unmetOf(registry, refs, resolved, caller, final)
    if (unmet.length > 0) {
      // 合わなかった項目が、済むと成り立つこと（ensures）に書いた項目だけで、どれも、もう成り立っていれば、「もう済んでいる」と断る
      const done = entry.type === 'operation' ? doneAlready(registry, entry, refs, ids, resolved, unmet.map((found) => found.issue), caller, complete) : null
      if (done !== null) return refused('already_done', done)
      const clauses = [...new Set(unmet.map((found) => found.clause))]
      return refused('unavailable', `指したものは、条件${clauses.map((clause) => `「${clause}」`).join('')}に合いません`, { issues: unmet.map((found) => found.issue) })
    }
    if (unknown.length > 0) return { ok: false, unknown }
    return { ok: true, resolved }
  } catch (error) {
    return refused('failed', messageOf(error))
  }
}

/**
 * 確かめて、まだ読んでいない項目についての条件が残ったら、その形を読む状態を読んでから、もう1度確かめる。
 * 試し書き（語の一式・段 3 の 追 4）: 指す入力を解決できなかったら、そのものを項目に持つ、外から読む状態のうち、引数なしで読めるものを、先に読んでから（初めのページだけ）、もう1度、解決する。
 * 読むものが無ければ、同期に結果を返す（前と同じ。確かめと run の呼び出しのあいだに、ほかの操作が割り込まない）。
 * @param {Registry} registry セッションの覚えを持つ写し
 * @param {(OperationEntry | StateEntry) & Gated} entry
 * @param {readonly EntityRef[]} refs
 * @param {Record<string, unknown>} ids
 * @param {RunCaller} caller
 * @param {boolean} final 真なら、読みに行かずに、1度で決める
 * @param {boolean} [complete] ids が、検証を済ませた入力の全体か（admit と同じ）
 * @returns {Admitted | Promise<Admitted>} 読んだときだけ Promise。別の形を読む状態に断られたら、その断り。一覧を読めなかった・読んでも無かったときは、前と同じ断り
 */
function admitOrRead(registry, entry, refs, ids, caller, final, complete = false) {
  const first = admit(registry, entry, refs, ids, caller, final, complete)
  const lists = final || first.ok || !('error' in first) || first.error.code !== 'unresolved_reference' ? [] : unreadHolders(registry, refs, ids, caller)
  if (!('unknown' in first) && lists.length === 0) return first
  return (async () => {
    /** @type {Admission} */
    let admitted = first
    if (lists.length > 0) {
      // NOTE: 一覧を読めなかったとき（断り・失敗）は、その断りを運ばない。もう1度、解決して、無ければ、前と同じ「一覧にありません」で断る
      await Promise.all(lists.map((holder) => load(registry, holder, {}, {}, caller, true)))
      admitted = admit(registry, entry, refs, ids, caller, false, complete)
    }
    if (!('unknown' in admitted)) return admitted
    const results = await Promise.all(admitted.unknown.map((wanted) => load(registry, wanted.state, wanted.input, {}, caller, true)))
    const refusedRead = results.find((result) => !result.ok)
    if (refusedRead !== undefined && !refusedRead.ok) return { ok: false, error: refusedRead.error }
    return /** @type {Admitted} */ (admit(registry, entry, refs, ids, caller, true, complete))
  })()
}

/**
 * 指す入力を解決できなかったときに、先に読む状態（試し書き: 語の一式・段 3 の 追 4）。
 * 手元（同期に読む状態と、セッションの覚え）に無いものを指した入力ごとに、そのものを項目に持つ、外から読む状態のうち、
 * 呼び出し元に見えていて、引数なしで読めて（引数が無いか、何も渡さなくても検証を通る）、読める条件に合い、まだ読めていない（読んでいない・断られた・古くなった）ものを集める。
 * 読めていて、古くなっていない状態は、読み直さない（覚えている分に無いものは、指せないまま）。同じものの別の形を読む状態は、数えない。
 * @param {Registry} registry セッションの覚えを持つ写し
 * @param {readonly EntityRef[]} refs
 * @param {Record<string, unknown>} ids { 項目名: ID }
 * @param {RunCaller} caller
 * @returns {StateEntry[]} 同じ状態は一度だけ。無ければ空
 */
function unreadHolders(registry, refs, ids, caller) {
  const { memory } = registry
  if (memory === null) return []
  /** @type {Set<StateEntry>} */
  const found = new Set()
  for (const ref of refs) {
    const id = ids[ref.field]
    if (!ref.required && (id === undefined || id === null)) continue
    const pool = poolOf(registry, ref.entity, caller)
    const wanted = ref.many ? (Array.isArray(id) ? id : []) : [id]
    if (wanted.every((one) => pool.some(({ instance, key }) => instance[key] === one))) continue
    for (const { holder } of holdersIn(registry, ref.entity)) {
      if (holder.external === null || (caller !== INTERNAL_CALLER && !isPresentedTo(holder, caller))) continue
      if (formStates(registry).some((form) => form.entry === holder)) continue
      // 引数なしで読める状態は、何も渡さずに、覚えの鍵を作れる（必須の引数があれば、検証を通らない）
      const key = keyFor(registry, holder, {})
      if (key === null || !isReadable(registry, holder, caller)) continue
      const remembered = memory.entries.get(key)
      if (remembered !== undefined && remembered.settled === 'loaded' && !isStale(registry, remembered)) continue
      found.add(holder)
    }
  }
  return [...found]
}

/**
 * @param {Registry} registry
 * @param {StateEntry} entry 外から読む状態
 * @param {RunCaller} caller
 * @returns {boolean} 読める条件（when）に合うか。条件を確かめられなかった（derived が失敗した）ときは、偽
 */
function isReadable(registry, entry, caller) {
  try {
    return gateRefusal(registry, entry, caller) === null
  } catch {
    return false
  }
}

/**
 * 「もう済んでいる」か（試し書き: 語の一式・段 2 の 追 1）。指したものが条件に合わず、合わなかった条件が、どれも、その操作の ensures に書いた入力の、
 * ensures に書いた項目についてのもので、指したものが、その項目の ensures の値を、もう満たしているとき、済んでいることを言う文言を返す。
 * @param {Registry} registry
 * @param {OperationEntry} entry
 * @param {readonly EntityRef[]} refs
 * @param {Record<string, unknown>} ids 入力（実行のときは、検証を済ませた入力の全体）
 * @param {Record<string, unknown>} resolved { 項目名: 実体 }
 * @param {readonly Unmet[]} unmet 合わなかった条件
 * @param {RunCaller} caller
 * @param {boolean} complete ids が、入力の全体か
 * @returns {string | null} 断りの文言。もう済んでいる、とは言えなければ null（ensures を書いていない操作は、いつも null）
 * @throws 実行のとき（complete が真）に、関数で書いた ensures が失敗したか、読めないスキーマを返したとき
 */
function doneAlready(registry, entry, refs, ids, resolved, unmet, caller, complete) {
  if (entry.ensures === null) return null
  /** @type {Map<string, Ensured>} */
  let ensured
  try {
    ensured = ensuredOf(registry, entry, refs, { ...ids, ...resolved })
  } catch (error) {
    if (complete) throw error
    return null
  }
  /** @type {string[]} */
  const clauses = []
  for (const issue of unmet) {
    const narrowing = 'narrowing' in issue ? issue.narrowing : null
    const found = ensured.get(String(issue.path[0]))
    if (narrowing === null || !('key' in narrowing) || found === undefined || found.condition === null) return null
    const { ref, condition } = found
    const thing = pointedBy(ref, resolved)[ref.many ? Number(issue.path[1]) : 0]
    const about = condition.requirements.filter((requirement) => narrowedKeys(requirement.narrowing).includes(narrowing.key))
    if (thing === undefined || about.length === 0 || !about.every((requirement) => requirement.allows(thing))) return null
    const fields = labelledFields(registry, ref.entity, caller)
    clauses.push(...about.map((requirement) => clauseOf(requirement.narrowing, fields)))
  }
  return `指したものは、もう${[...new Set(clauses)].map((clause) => `「${clause}」`).join('')}です`
}

/**
 * 操作を実行する。入力の検証が同期に終われば、確認（入力 → 状態に依る条件 → 参照 → 指したものの宣言の条件と関数の条件）と run の呼び出しまでを同期に済ませる。
 * 検証が Promise のときはそれを待つが、条件・参照の解決・run の呼び出しは一続きで同期に行うので、その間にほかの操作は割り込まない。
 * 試し書き（語の一式・段 1）: 指したものの条件が、手元のものに無い項目についてのもので、その形を読む状態があるときは、その状態を読んでから（待ってから）、もう1度確かめて、run を呼ぶ。
 * @param {Registry} declared
 * @param {OperationEntry | null} entry null は、この呼び出し元に present されていない操作
 * @param {RunCaller} caller
 * @param {unknown} input
 * @param {boolean} [confirmed] 確かめ済みの印。確かめ（confirm）を宣言した操作を、これなしで呼ぶと、実行せずに、問いの文を付けて断る
 * @returns {{ elements: AsyncIterable<Element>, last: Promise<Element> }}
 */
function execute(declared, entry, caller, input, confirmed = false) {
  const channel = createChannel()
  /** @param {ErrorCode} code @param {string} message @param {Omit<ElementError, 'code' | 'message'>} [details] 添えるもの。無い項目は、鍵ごと持たせない */
  const turnDown = (code, message, details = {}) => {
    channel.push({ last: true, error: { code, message, ...details } })
  }
  if (entry === null) {
    turnDown('not_presented', NO_SUCH_OPERATION)
    return channel
  }
  // アプリ内部からの呼び出し（handle.invoke）は、セッションを持たない。この実行のあいだだけの覚えを使う
  const registry = declared.memory === null ? { ...declared, memory: createMemory() } : declared

  /** @type {EntityRef[]} 検証に使ったのと同じ時点のスキーマの、ものを指す項目 */
  let inputRefsNow = []
  /** @param {Record<string, unknown>} values 検証を済ませた入力 @param {Admitted} admitted */
  const conclude = (values, admitted) => {
    if (!admitted.ok) {
      channel.push({ last: true, error: admitted.error })
      return
    }
    const refs = admitted.resolved
    const given = { ...values, ...refs }
    /** @type {Map<string, Ensured>} 済むと成り立つこと。入力を受ける関数で書いたものは、ここで呼ぶ（失敗したら、実行しない） */
    let ensured
    try {
      ensured = ensuredOf(registry, entry, inputRefsNow, given)
      // 確かめは、ほかの確かめを、すべて通ったあと（断られる呼び出しに、確かめを求めない）。アプリ内部からの呼び出しは、確かめない
      const question = confirmed || caller === INTERNAL_CALLER ? null : questionOf(entry, given)
      if (question !== null) {
        channel.push({ last: true, error: { code: CONFIRMATION_REQUIRED, message: CONFIRMATION_MESSAGE, question } })
        return
      }
    } catch (error) {
      turnDown('failed', messageOf(error))
      return
    }
    /** この操作が指した、ものの見分ける値（ものの名前から。指したものの中のものを含む）。ものを指す引数を持つ状態の覚えは、指したものの分だけ、古くする */
    const pointed = pointedIds(registry, inputRefsNow, values, refs)

    /** @type {ReadonlyMap<string, number>} この実行が、済むと成り立つことを書く先に付けた番号 */
    let turns = new Map()
    /** @param {boolean} last @param {unknown} value */
    const emit = (last, value) => {
      channel.push({ last, value: entry.yields === null ? null : project(entry.yields().json, value) })
      // 済むと成り立つことは、最後の結果が出たあとに、覚えに書く。古くする印（touch）より前に、手元の値を覚えに写し、あとに、決まった値を書く
      const settle = last ? ensuring(registry, entry, ensured, refs, caller, turns) : null
      touch(registry, entry, pointed)
      settle?.()
      if (entry.yields !== null && formStates(registry).length > 0) absorb(registry, shapeOf(entry.yields().json), value, caller)
      // 試し書き（語の一式・段 4a の 減 2）: 古くなった覚えを、コアは、読み直さない。通知を受けた側が、古くなった印（覚えの写しの stale）を見て、要るものを読む
      notify(registry)
    }
    /** @param {unknown} error */
    const fail = (error) => {
      // 作者の断り（refuse）は、種類と添えたものを、そのまま運ぶ。ほかの例外は、failed
      const refusal = errorOf(error)
      channel.push({ last: true, error: refusal })
      // 試し書き（語の一式・段 4a の 減 1）: 作者の断りは、何も変えなかったものとして扱い、changes に書いた状態の全体は、古くしない。ほかの例外は、変更のあとの失敗が、ありうるので、古くする。
      // 状態のせいの断り（unavailable・already_done）は、サーバーが「手元の値は違う」と教えたものなので、指したものの分だけを、古くする（次に条件が掛かれば、読んでから確かめる）
      if (!isRefusal(error)) touch(registry, entry, pointed)
      else if (refusal.code === 'unavailable' || refusal.code === 'already_done') touch(registry, entry, pointed, true)
      notify(registry)
    }
    turns = claim(registry, ensured, refs, caller)
    try {
      const result = entry.run({ ...values, ...refs }, caller)
      if (isIterator(result, Symbol.asyncIterator) || isThenable(result)) {
        // NOTE: 失敗は fail が要素に変えるので、この Promise は拒否されない。実行は読み手を待たずに進める
        void driveAsync(result, emit, fail)
      } else if (isIterator(result, Symbol.iterator)) {
        for (let step = result.next(); ; step = result.next()) {
          emit(step.done === true, step.value)
          if (step.done) break
        }
      } else {
        emit(true, result)
      }
    } catch (error) {
      fail(error)
    }
  }
  /** @param {Validation} checked */
  const proceed = (checked) => {
    if (!checked.ok) return turnDown('invalid_input', '入力が正しくありません', { issues: checked.issues })
    const values = /** @type {Record<string, unknown>} */ (checked.value)
    // 実行のときは、derived の条件（ref の条件と、指す先を探すときの where）を、覚えたものを使わず、作り直す（描画は先読み、実行が正）。
    // 覚えの無い写しで確かめるので、この実行のあいだは、derived ごとに1回だけ走り、描画の側（can・candidates・describe・read・refusal）の覚えは、変わらない
    const admitted = admitOrRead({ ...registry, memos: new WeakMap() }, entry, inputRefsNow, values, caller, false, true)
    // NOTE: admitOrRead の Promise は、断りを値で返すので、拒否されない。conclude の中の失敗だけを failed にする
    if (admitted instanceof Promise) void admitted.then((settled) => { conclude(values, settled) }).catch((error) => { turnDown('failed', messageOf(error)) })
    else conclude(values, admitted)
  }

  try {
    const loaded = entry.input === null ? null : entry.input()
    inputRefsNow = loaded === null ? [] : inputRefs(registry, `operation ${entry.name} の input`, loaded.shape)
    const checking = checkInput(loaded, input)
    // NOTE: proceed は失敗を要素に変えるので拒否されない。validate 自体の拒否だけを failed にする
    if (checking instanceof Promise) void checking.then(proceed, (error) => turnDown('failed', messageOf(error)))
    else proceed(checking)
  } catch (error) {
    turnDown('failed', messageOf(error))
  }
  return channel
}

/**
 * @param {PromiseLike<unknown> | AsyncIterator<unknown, unknown>} result async 関数か async ジェネレーターの結果
 * @param {(last: boolean, value: unknown) => void} emit
 * @param {(error: unknown) => void} fail
 */
async function driveAsync(result, emit, fail) {
  try {
    if (isThenable(result)) {
      emit(true, await result)
      return
    }
    for (;;) {
      const step = await result.next()
      emit(step.done === true, step.value)
      if (step.done) return
    }
  } catch (error) {
    fail(error)
  }
}

/**
 * 一回の実行の結果の列。要素を溜めておき、読み手はいつ・何度読み始めても最初から読める。
 * 最後の要素（last: true）のあとに push した要素は捨てる。
 */
function createChannel() {
  /** @type {Element[]} */
  const elements = []
  /** @type {(() => void)[]} */
  let waiting = []
  /** @type {PromiseWithResolvers<Element>} */
  const { promise: last, resolve: resolveLast } = Promise.withResolvers()
  let closed = false

  /** @param {Element} element */
  const push = (element) => {
    if (closed) return
    closed = element.last
    elements.push(Object.freeze(element))
    if (closed) resolveLast(element)
    const wakers = waiting
    waiting = []
    for (const wake of wakers) wake()
  }
  async function* read() {
    for (let index = 0; ; index += 1) {
      while (index === elements.length) await new Promise((resolve) => { waiting.push(() => resolve(null)) })
      yield elements[index]
      if (elements[index].last) return
    }
  }
  return { push, last, elements: { [Symbol.asyncIterator]: read } }
}

/**
 * 操作が指したもの（試し書き: 語の一式・段 4a の 減 3）。入力が指したものと、その中に入っている、ほかの種類のもの（申請の中のユーザー、など）の、見分ける値を集める。
 * @param {Registry} registry
 * @param {readonly EntityRef[]} refs 操作の入力の、ものを指す項目
 * @param {Record<string, unknown>} values 検証を済ませた入力（ものを指す入力は、見分ける値）
 * @param {Record<string, unknown>} resolved { 項目名: 実体 }
 * @returns {Map<string, unknown[]>} ものの名前から、見分ける値へ。同じ値は一度だけ。省いた入力の分は、入らない
 */
function pointedIds(registry, refs, values, resolved) {
  /** @type {Map<string, unknown[]>} */
  const pointed = new Map()
  /** @param {string} entity @param {unknown} id */
  const add = (entity, id) => {
    if (id === undefined || id === null) return
    const ids = pointed.get(entity) ?? []
    if (!ids.includes(id)) ids.push(id)
    pointed.set(entity, ids)
  }
  for (const ref of refs) {
    for (const id of [values[ref.field]].flat()) add(ref.entity, id)
    const things = pointedBy(ref, resolved)
    if (things.length === 0) continue
    // 指したものの形の、項目の中にあるもの。ものの形は、そのものを含む状態の形から読む（どの状態から来たものでも、同じ形として扱う）
    const fields = entityFields(holdersIn(registry, ref.entity).map(({ holder }) => holder.slot().shape), ref.entity)
    for (const field of fields) {
      for (const held of heldInShape(`もの ${ref.entity} の ${field.key}`, field.shape)) {
        for (const thing of things) {
          for (const instance of instancesOf(field.shape, thing[field.key], held.name)) add(held.name, instance[held.key])
        }
      }
    }
  }
  return pointed
}

/**
 * 操作が結果を出したことを、その操作が変えると宣言した対象（読み直すだけのものも含む）に、記す。derived の条件は、これを見て、計算し直すかを決める。
 * 外から読む状態の覚えは、これを見て、古くなったかを決める。
 * 試し書き（語の一式・段 4a の 減 3）: 状態が、引数に、ものを指す入力を持ち、操作が、同じ種類のものを指していれば（指したものの中に、その種類のものが入っている場合を含む）、
 * そのものを引数にした覚えだけを、古くする（段 1 は、同じものの別の形を読む状態だけ、こうしていた）。引数の無い状態と、結び付かない引数の状態は、全部を古くする。
 * @param {Registry} registry
 * @param {OperationEntry} entry
 * @param {ReadonlyMap<string, readonly unknown[]>} pointed その操作が指した、ものの見分ける値（ものの名前から）
 * @param {boolean} [onlyPointed] 真なら、指したものを引数にした覚えだけを、古くする（引数の無い状態と、結び付かない引数の状態は、古くしない）。
 *   操作が、状態のせいの断りで断られたとき。何も変わっていないが、指したものの手元の値は、サーバーと違う
 */
function touch(registry, entry, pointed, onlyPointed = false) {
  /** @param {string} name */
  const advance = (name) => { registry.versions.set(name, (registry.versions.get(name) ?? 0) + 1) }
  for (const { name } of changesOf(registry, entry)) {
    const target = registry.entries.get(name)
    const scopes = target?.type === 'state' && target.external !== null ? scopesOf(registry, target) : []
    const bound = scopes.flatMap(({ field, entity }) => (pointed.get(entity) ?? []).map((id) => scopeKey(name, field, id)))
    if (bound.length > 0) for (const scope of bound) advance(scope)
    else if (!onlyPointed) advance(name)
  }
}

/** @param {Registry} registry */
function notify(registry) {
  for (const { listener } of [...registry.subscriptions]) {
    try {
      listener()
    } catch {
      // NOTE: 観測者の失敗で操作の進行を止めない
    }
  }
}

/**
 * @param {unknown} value
 * @param {symbol} method
 * @returns {value is Iterator<unknown, unknown> & AsyncIterator<unknown, unknown>}
 */
const isIterator = (value, method) => typeof value === 'object' && value !== null
  && typeof /** @type {Record<symbol | string, unknown>} */ (value)[method] === 'function'
  && typeof /** @type {Record<string, unknown>} */ (value).next === 'function'

/** @param {unknown} value @returns {value is PromiseLike<unknown>} */
const isThenable = (value) => typeof value === 'object' && value !== null && typeof /** @type {Record<string, unknown>} */ (value).then === 'function'

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

/** @param {unknown} error Error でない値は中身を外へ出さない */
const messageOf = (error) => (error instanceof Error ? error.message : '操作に失敗しました')

/**
 * @template TValue
 * @param {TValue} value プレーンデータ
 * @returns {TValue} 内側まで凍結した写し
 */
function frozenClone(value) {
  if (typeof value !== 'object' || value === null) return value
  if (Array.isArray(value)) return /** @type {TValue} */ (Object.freeze(value.map(frozenClone)))
  return /** @type {TValue} */ (Object.freeze(Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, frozenClone(inner)]))))
}
