/**
 * rest アダプター。定義を列挙して、127.0.0.1 だけで待ち受ける HTTP の表現を作る。
 * 呼び出し元の種類は machine。題材による分岐を持たない。
 * 名前とスキーマは状態で変わりうるので、経路も OpenAPI の文書も、要求のたびにその時点の describe() から決める。
 * JSON Schema は解釈しない。describe() が返したものを、$schema だけ外して文書へ置く。独自キー（x-…）も選択肢の値も、元のまま渡す。
 * 定義が配置を持つとき（session.arrange() が区画の並びを返すとき）は、OpenAPI の文書に、区画の名前を tags として付ける。
 * 先頭の tags の並びが、その時点の区画の順。名前を借りた区画は、借りた名前が tags の名前になる。ほかの配置（役目を果たし終えた、強調）は写さない。
 * 先に済ませる操作は、コアが返したもの（describe の操作の表現）を読んで、OpenAPI のその操作に、独自キー（x-first。operationId の並び）で添える。
 * 断るときは、コアのエラーをそのまま本文に返す（先に済ませる操作の名前が入っている）。先に済ませる操作を持つ操作が1つも無い文書は、変わらない。
 * 結果が一覧の項目である操作は、コアが返したもの（describe の操作の表現の項目）を読んで、OpenAPI のその操作に、独自キー（x-item-of。状態の名前）で添える。応答は、変えない。
 * 外から読む状態（describe の状態の表現が external を持つもの）は、GET の問い合わせの引数で、引数と、続きを読むときの値（before・after）を受け、セッションの読む口（load）で読む。
 * 続きのある一覧の応答は、{ value, more, next }（いま読んだページ、向きごとの続きの有無、次に渡す値）。続きの無い状態の応答は、値そのもの。断りは、操作と同じ状態コード。
 * 読んだ値の覚えは、セッションごとなので、セッションを、利用者ID（identify が返した身元）ごとに1つ持ち、要求をまたいで使う（読んだ一覧の中のものを、次の要求で指せる）。
 * 断りの種類のうち、待てば通る断り（rate_limited）は 429 と Retry-After、もう済んでいる断り（already_done）は 409。
 * 外から読む状態を持つ定義の文書にだけ、足した種類と、作者の断りが添えるもの（出どころ、待つ秒数）と、429 の応答を載せる（語を足していない定義の文書は、変わらない）。
 * 試し書き（語の一式・段 2）: 確かめ（describe の操作の表現の confirm）を宣言した操作は、確かめ済みの印を、要求のヘッダー（x-confirmed: true）で受ける（本文の入力には、入れない）。
 * 印なしで呼ばれたら、実行せずに、428 と、問いの文（error.question）を返す。済むと成り立つこと・排他な操作の組・確かめ・重みは、OpenAPI のその操作に、
 * 説明の文（description）と、独自キー（x-ensures・x-exclusive-with・x-confirm・x-weight）で添える（どれも書いていない操作の文書は、変わらない）。
 */
import { createServer } from 'node:http'
import { CONFIRMATION_REQUIRED, ENTITY_KEY, FIRST, ITEM_OF, parseText, shapeOf, withoutDialect } from '../core/index.js'
import { ensuresNotes, exclusiveWith } from './condition.js'

/**
 * @typedef {import('../core/app.js').Definition} Definition
 * @typedef {import('../core/app.js').Session} Session
 * @typedef {import('../core/app.js').View} View
 * @typedef {import('../core/app.js').OperationView} OperationView
 * @typedef {import('../core/app.js').StateView} StateView
 * @typedef {import('../core/app.js').ElementError} ElementError
 * @typedef {import('../core/app.js').Element} Element
 * @typedef {import('../core/app.js').ErrorCode} ErrorCode
 * @typedef {import('../core/arrangement.js').Zone} Zone
 */

/**
 * @typedef {{ method: string, url: string, headers: Readonly<Record<string, string | string[] | undefined>> }} IdentifiedRequest
 *   identify が受け取る、要求のうち身元の判定に使える部分
 */

/**
 * @typedef {object} RestOptions
 * @property {number} [port] 待ち受けるポート。0 なら空いているポートを割り当てる
 * @property {(request: IdentifiedRequest) => string | null} [identify] 要求ごとに身元を返す。省くと身元なし
 * @property {number} [maxBodyBytes] 要求の本文の上限（バイト）。超えた要求は読み切らずに拒否する
 */

/**
 * @typedef {object} RestAdapter
 * @property {'rest'} name
 * @property {() => boolean} available このモジュールを読み込めた実行環境（Node）なら、いつでも真
 * @property {(definition: Definition) => Promise<void>} mount
 *   待ち受けを始めると解決する。一つのアダプターが受け持つ定義は一つで、二つ目の mount は拒否する
 * @property {() => string | null} url 待ち受けているあいだの `http://127.0.0.1:<port>`
 * @property {() => Promise<void>} close 待ち受けをやめ、開いている接続を切る
 */

/**
 * @typedef {object} Context 一つの mount が、要求をまたいで持つもの
 * @property {Definition} definition
 * @property {Session} anonymous 経路と文書を決めるための、身元の無いセッション。何を出すかは呼び出し元の種類で決まり、身元には依らない
 * @property {(request: IdentifiedRequest) => string | null} identify
 * @property {number} maxBodyBytes
 * @property {Map<string | null, Session>} sessions 利用者IDから、その利用者のセッションへ（利用者IDの無い呼び出し元は、1つを分け合う）
 */

const LOOPBACK = '127.0.0.1'
const NDJSON = 'application/x-ndjson'
/** 呼び出し元のせいの断り。状態コードは、利用者IDが無ければ 401、あれば 403（statusOf） */
const NOT_PERMITTED = 'not_permitted'
/** @type {Readonly<Record<Exclude<ErrorCode, typeof NOT_PERMITTED>, number>>} */
const STATUS = { invalid_input: 400, not_presented: 404, unresolved_reference: 409, unavailable: 409, failed: 422, rate_limited: 429, already_done: 409, [CONFIRMATION_REQUIRED]: 428 }
/** 語を足していない定義の文書に載せる、失敗の種類（前と同じ並び） */
const PLAIN_CODES = ['invalid_input', 'not_presented', 'unresolved_reference', 'unavailable', 'failed', NOT_PERMITTED]
/** 外から読む状態を持つ定義の文書に、足して載せる種類。作者の断りが使う */
const AUTHORED_CODES = ['rate_limited', 'already_done']
/** もう済んでいる断り。済むと成り立つこと（ensures）を書いた操作では、コアも返す */
const ALREADY_DONE = 'already_done'
// NOTE: x-confirmed は仮の名前。変えるときは、この定数の値だけを変える
/** 確かめ済みの印を渡す、要求のヘッダーの名前。値は true */
const CONFIRMED_HEADER = 'x-confirmed'
// NOTE: x-ensures・x-exclusive-with・x-confirm・x-weight は仮の名前。変えるときは、これらの定数の値だけを変える
/** OpenAPI の操作に、済むと成り立つこと（入力の項目名から、形を狭めた JSON Schema か、入力によること）を添える独自キー */
const ENSURES_EXTENSION = 'x-ensures'
/** OpenAPI の操作に、同じ事実について、どちらか一方だけ実行できる操作（operationId の並び）を添える独自キー */
const EXCLUSIVE_EXTENSION = 'x-exclusive-with'
/** OpenAPI の操作に、実行の前の確かめ（問いの文か、入力によること）を添える独自キー */
const CONFIRM_EXTENSION = 'x-confirm'
/** OpenAPI の操作に、重み（primary か danger）を添える独自キー */
const WEIGHT_EXTENSION = 'x-weight'
/**
 * @param {ErrorCode} code コアが返した失敗の種類
 * @param {boolean} identified 要求に、利用者ID（identify が返した身元）があるか
 * @returns {number} 状態コード。呼び出し元のせいの断りは、利用者IDが無ければ 401（認証が要る）、あれば 403（その利用者には、実行できない）
 */
const statusOf = (code, identified) => (code === NOT_PERMITTED ? (identified ? 403 : 401) : STATUS[code])
const HEADERS = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
// 未知のパスも、present していない名前も、合わないメソッドも、この一つの応答にして、存在を伝えない
const NOT_FOUND = { error: { code: 'not_presented', message: '見つかりません' } }
const OVERSIZED_DRAIN_IN_MS = 1_000

const FAILURE_SCHEMA = {
  type: 'object',
  properties: {
    code: { type: 'string', enum: PLAIN_CODES },
    message: { type: 'string' },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        // narrowing と check は、指したものが条件に合わなくて断るときだけ。合わなかった宣言の条件（狭め方）か、関数の条件の説明文
        properties: { path: { type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'integer' }] } }, message: { type: 'string' }, narrowing: { type: 'object' }, check: { type: 'string' } },
        required: ['path', 'message'],
        additionalProperties: false,
      },
    },
  },
  required: ['code', 'message'],
  additionalProperties: false,
}
/** OpenAPI の操作に、先に済ませる操作（operationId の並び）を添える独自キー */
const FIRST_EXTENSION = `x-${FIRST}`
// NOTE: x-item-of は仮の名前。変えるときは、この定数の値だけを変える
/** OpenAPI の操作に、結果がどの一覧の項目か（状態の名前）を添える独自キー */
const ITEM_OF_EXTENSION = 'x-item-of'
/** 先に済ませる操作を持つ操作がある文書の、失敗の形。断るときの本文に、先に済ませる操作の名前（operationId）が入りうる */
const FAILURE_WITH_FIRST_SCHEMA = {
  ...FAILURE_SCHEMA,
  properties: { ...FAILURE_SCHEMA.properties, [FIRST]: { type: 'array', items: { type: 'string' } } },
}
/**
 * 外から読む状態を持つ定義の文書の、失敗の形。足した種類と、作者の断りが添えるもの（出どころ、待つ秒数）を持つ
 * @param {typeof FAILURE_SCHEMA} plain
 */
const authoredFailure = (plain) => ({
  ...plain,
  properties: {
    ...plain.properties,
    code: { type: 'string', enum: [...PLAIN_CODES, ...AUTHORED_CODES] },
    origin: { anyOf: [{ type: 'object', properties: { code: { type: 'string' }, id: { type: ['string', 'null'] } }, required: ['code', 'id'], additionalProperties: false }, { type: 'null' }] },
    retryAfter: { type: 'number' },
  },
})
/**
 * 済むと成り立つこと・確かめを書いた操作を持つ定義の文書の、失敗の形。コアが返す種類（もう済んでいる・確かめが要る）と、問いの文を足す。
 * @param {{ properties: { code: { type: string, enum: string[] } } }} failure ここまでの、失敗の形
 * @param {readonly View[]} views
 * @returns {object} どちらも書いていない定義では、受け取ったもの、そのまま
 */
function wordedFailure(failure, views) {
  const operations = views.flatMap((view) => (view.type === 'operation' ? [view] : []))
  const confirming = operations.some((view) => view.confirm !== undefined)
  const known = failure.properties.code.enum
  const added = [...(operations.some((view) => view.ensures !== undefined) && !known.includes(ALREADY_DONE) ? [ALREADY_DONE] : []), ...(confirming ? [CONFIRMATION_REQUIRED] : [])]
  if (added.length === 0) return failure
  return { ...failure, properties: { ...failure.properties, code: { type: 'string', enum: [...known, ...added] }, ...(confirming ? { question: { type: 'string' } } : {}) } }
}
/** @param {readonly View[]} views @returns {boolean} 外から読む状態を持つ定義か */
const hasExternal = (views) => views.some((view) => view.type === 'state' && view.external !== undefined)
/** 外から読む状態の、続きを読むときの値を渡す、問い合わせの引数の説明 */
const PAGE_NOTES = Object.freeze({ before: '続きを読む。この項目の手前', after: '続きを読む。この項目の次から' })
// NOTE: x-empty は仮の名前。変えるときは、この定数の値だけを変える
/** OpenAPI の状態に、空のときの文を添える独自キー */
const EMPTY_EXTENSION = 'x-empty'
const ERROR_SCHEMA = {
  type: 'object',
  properties: { error: { $ref: '#/components/schemas/Failure' } },
  required: ['error'],
  additionalProperties: false,
}

/**
 * @param {RestOptions} [options]
 * @returns {RestAdapter}
 */
export function rest({ port = 0, identify = () => null, maxBodyBytes = 4 * 1024 * 1024 } = {}) {
  /** @type {import('node:http').Server | null} */
  let server = null
  return {
    name: 'rest',
    available: () => true,
    mount: (definition) => new Promise((resolve, reject) => {
      if (server !== null) throw new Error('rest アダプターには、すでに定義が mount されています')
      /** @type {Context} */
      const context = { definition, anonymous: definition.connect({ kind: 'machine', client: null, identity: null }), identify, maxBodyBytes, sessions: new Map() }
      const starting = createServer((request, response) => {
        // NOTE: 失敗は handle の中で応答に変えるので、この Promise は拒否されない
        void handle(context, request, response)
      })
      server = starting
      starting.once('error', (error) => {
        server = null
        reject(error)
      })
      starting.listen(port, LOOPBACK, () => { resolve() })
    }),
    url: () => {
      // 待ち受けていないあいだの address() は null。TCP で待ち受けているあいだは、ポートを持つオブジェクト
      const address = server?.address() ?? null
      return typeof address === 'object' && address !== null ? `http://${LOOPBACK}:${address.port}` : null
    },
    close: () => new Promise((resolve) => {
      if (server === null) {
        resolve()
        return
      }
      const closing = server
      server = null
      closing.close(() => { resolve() })
      closing.closeAllConnections()
    }),
  }
}

/** @param {View} view @returns {string} この状態か操作の経路 */
const routeOf = (view) => `/${view.type === 'state' ? 'states' : 'operations'}/${view.name}`

/**
 * @param {string} title
 * @param {readonly View[]} views machine に present された操作と状態の、いまの時点の表現
 * @param {readonly Zone[] | null} zones 配置。あれば、名前のある区画を tags にする（文書の先頭の tags が区画の順、経路の tags が入っている区画）
 * @returns {Record<string, unknown>} OpenAPI 3.1 の文書
 */
function openApi(title, views, zones) {
  /** @param {unknown} schema */
  const json = (schema) => ({ 'application/json': { schema } })
  /** @param {string} description */
  const failure = (description) => ({ description, content: json({ $ref: '#/components/schemas/Error' }) })
  const notFound = failure('present されていない名前')
  const widened = hasExternal(views)
  const waiting = widened ? { 429: failure('回数の制限で、いまは通らない。待てば通る（Retry-After に、待つ秒数）') } : {}
  /** @type {Map<string, string[]>} 操作か状態の名前から、それが入っている区画の名前へ。名前の無い区画のものは入らない。ものの操作は、そのものを含む状態のある区画すべて */
  const zoneNames = new Map()
  for (const zone of zones ?? []) {
    if (zone.name === null) continue
    for (const placed of zone.items.flatMap((item) => [item, ...item.attached])) {
      const names = zoneNames.get(placed.name) ?? []
      if (!names.includes(zone.name)) zoneNames.set(placed.name, [...names, zone.name])
    }
  }
  const entities = entityComponents(views)
  /** @type {Record<string, unknown>} */
  const paths = {}
  for (const view of views) {
    const zoneName = zoneNames.get(view.name)
    // 済むと成り立つことと、どちらか一方だけ実行できる操作は、説明の文にも出す（どちらも無い操作の説明は、前と同じ）
    const worded = view.type !== 'operation' ? [] : [
      ...ensuresNotes(view, views),
      ...exclusiveWith(view, views).map(({ label, others }) => `どちらか一方だけ実行できる操作: ${others.join('、')}（${label} について）`),
    ]
    const described = [...(view.text.purpose === null ? [] : [view.text.purpose]), ...worded]
    const shared = {
      ...(zoneName === undefined ? {} : { tags: zoneName }),
      operationId: view.name,
      summary: view.text.name,
      ...(described.length === 0 ? {} : { description: described.join('\n') }),
    }
    if (view.type === 'state' && view.external !== undefined) {
      const { external } = view
      const value = entities.linked(withoutDialect(view.schema))
      const properties = external.input === null ? {} : /** @type {Record<string, unknown>} */ (external.input.properties ?? {})
      const required = external.input === null || !Array.isArray(external.input.required) ? [] : external.input.required
      // 続きのある一覧の応答は、いま読んだページと、向きごとの続きの有無と、次に渡す値
      const paged = {
        type: 'object',
        properties: {
          value,
          more: { type: 'object', properties: Object.fromEntries(external.pages.map((toward) => [toward, { type: 'boolean' }])), additionalProperties: false },
          next: { type: 'object', properties: Object.fromEntries(external.pages.map((toward) => [toward, { type: ['string', 'null'] }])), additionalProperties: false },
        },
        required: ['value', 'more', 'next'],
        additionalProperties: false,
      }
      paths[routeOf(view)] = {
        get: {
          ...shared,
          ...(view.empty === undefined ? {} : { [EMPTY_EXTENSION]: view.empty }),
          parameters: [
            ...fieldsOf(external.input).map((field) => ({ name: field.key, in: 'query', required: required.includes(field.key), schema: properties[field.key] })),
            ...external.pages.map((toward) => ({ name: toward, in: 'query', required: false, description: PAGE_NOTES[toward], schema: { type: 'string' } })),
          ],
          responses: {
            200: { description: external.pages.length === 0 ? '状態の値' : '読んだページと、続きの有無', content: json(external.pages.length === 0 ? value : paged) },
            400: failure('引数が正しくない'),
            401: failure('利用者IDの無い呼び出し元には、読めない'),
            403: failure('この利用者には、読めない'),
            404: notFound,
            409: failure('指定した項目が見えている一覧に無い、または、いまは読めない'),
            422: failure('読もうとしたが失敗した'),
            ...waiting,
          },
        },
      }
    } else if (view.type === 'state') {
      paths[routeOf(view)] = {
        get: {
          ...shared,
          ...(view.empty === undefined ? {} : { [EMPTY_EXTENSION]: view.empty }),
          responses: { 200: { description: '状態の値', content: json(entities.linked(withoutDialect(view.schema))) }, 404: notFound },
        },
      }
    } else {
      paths[routeOf(view)] = {
        post: {
          ...shared,
          // 先に済ませる操作。経路の名前ではなく、operationId で並べる
          ...(view[FIRST].length === 0 ? {} : { [FIRST_EXTENSION]: view[FIRST] }),
          // 結果が、どの一覧の項目か。標準の links は、本文の中の1項目へは渡せないので、使わない
          ...(view[ITEM_OF] === null ? {} : { [ITEM_OF_EXTENSION]: view[ITEM_OF] }),
          ...wordExtensions(view, views),
          // 確かめ済みの印は、本文の入力の外（ヘッダー）で受ける
          ...(view.confirm === undefined ? {} : {
            parameters: [{ name: CONFIRMED_HEADER, in: 'header', required: false, description: '確かめ済みの印。利用者が、問いに、実行すると答えたあとに、true を付ける。付けなければ、実行せずに、問いの文を返す', schema: { type: 'string', enum: ['true'] } }],
          }),
          // 入力の無い操作は、本文を取らない
          ...(view.input === null ? {} : { requestBody: { content: json(withoutDialect(view.input)) } }),
          responses: {
            ...successResponses(view, entities.linked),
            400: failure('入力が正しくない'),
            401: failure('利用者IDの無い呼び出し元には、実行できない'),
            403: failure('この利用者には、実行できない'),
            404: notFound,
            409: failure('指定した項目が見えている一覧に無い、または、いまは実行できない'),
            422: failure('実行したが失敗した'),
            ...(view.confirm === undefined ? {} : { 428: failure(`確かめが要る。実行していない。問いの文（question）を、利用者に確かめてから、${CONFIRMED_HEADER}: true を付けて、もう1度呼ぶ`) }),
            ...waiting,
          },
        },
      }
    }
  }
  return {
    openapi: '3.1.0',
    info: { title, version: '1' },
    ...(zones === null ? {} : { tags: zones.flatMap((zone) => (zone.name === null ? [] : [{ name: zone.name }])) }),
    paths,
    components: { schemas: { Failure: failureSchema(views), Error: ERROR_SCHEMA, ...entities.schemas } },
  }
}

/** @param {readonly View[]} views @returns {object} その定義の、失敗の形 */
function failureSchema(views) {
  const plain = views.some((view) => view.type === 'operation' && view[FIRST].length > 0) ? FAILURE_WITH_FIRST_SCHEMA : FAILURE_SCHEMA
  return wordedFailure(hasExternal(views) ? authoredFailure(plain) : plain, views)
}

/**
 * 操作に書いた、語の一式・段 2 の語と、そこから導いたものを、OpenAPI の操作に添える独自キー。
 * @param {OperationView} view
 * @param {readonly View[]} views
 * @returns {Record<string, unknown>} どの語も書いていない操作は空
 */
function wordExtensions(view, views) {
  const exclusive = exclusiveWith(view, views).flatMap(({ others }) => others)
  return {
    ...(view.ensures === undefined ? {} : {
      [ENSURES_EXTENSION]: Object.fromEntries(Object.entries(view.ensures).map(([field, ensured]) => [field, 'condition' in ensured ? { condition: withoutDialect(ensured.condition) } : ensured])),
    }),
    ...(exclusive.length === 0 ? {} : { [EXCLUSIVE_EXTENSION]: [...new Set(exclusive)] }),
    ...(view.confirm === undefined ? {} : { [CONFIRM_EXTENSION]: view.confirm }),
    ...(view.weight === undefined ? {} : { [WEIGHT_EXTENSION]: view.weight }),
  }
}

/**
 * @param {import('../core/standard.js').JsonSchema | null} input 外から読む状態の、引数の JSON Schema
 * @returns {import('../core/shape.js').Field[]} 引数の項目。引数が無ければ空
 */
function fieldsOf(input) {
  const shape = input === null ? null : shapeOf(input)
  return shape?.kind === 'object' ? shape.fields : []
}

/**
 * もの（名前の付いた形。JSON Schema の x-entity）を、components の schemas に、ものの名前で置く。
 * 状態と結果の JSON Schema の中の、同じ形の所は、そこへの参照（$ref）に置き換える。同じものの、別の形の所は、そのまま残す。
 * ものを持たない定義では、何も置かず、何も置き換えない。
 * @param {readonly View[]} views
 * @returns {{ schemas: Record<string, unknown>, linked: (schema: Record<string, unknown>) => Record<string, unknown> }}
 *   schemas は、ものの名前から、最初に出た形へ。linked は、JSON Schema の中の、その形と同じ所を、参照に置き換えた写しを返す
 */
function entityComponents(views) {
  /** @type {Record<string, unknown>} */
  const schemas = {}
  /** @type {Map<string, string>} ものの名前から、置いた形の JSON の文字列へ */
  const placed = new Map()
  /** @param {unknown} node @returns {unknown} */
  const link = (node) => {
    if (Array.isArray(node)) return node.map(link)
    if (typeof node !== 'object' || node === null) return node
    const inner = Object.fromEntries(Object.entries(node).map(([key, value]) => [key, key === 'x-labels' || key === 'enum' || key === 'const' || key === 'default' ? value : link(value)]))
    const name = /** @type {Record<string, unknown>} */ (node)[ENTITY_KEY]
    if (typeof name !== 'string') return inner
    const text = JSON.stringify(inner)
    if (!placed.has(name)) {
      placed.set(name, text)
      schemas[name] = inner
    }
    return placed.get(name) === text ? { $ref: `#/components/schemas/${name}` } : inner
  }
  for (const view of views) link(withoutDialect(view.type === 'state' ? view.schema : view.yields ?? {}))
  return { schemas, linked: (schema) => /** @type {Record<string, unknown>} */ (link(schema)) }
}

/** @param {OperationView} view @param {(schema: Record<string, unknown>) => Record<string, unknown>} linked ものの形を、参照に置き換える */
function successResponses(view, linked) {
  if (view.yields === null) return { 204: { description: '実行した。結果の値は無い' } }
  const value = linked(withoutDialect(view.yields))
  const line = {
    anyOf: [
      { type: 'object', properties: { last: { type: 'boolean' }, value }, required: ['last', 'value'], additionalProperties: false },
      { type: 'object', properties: { last: { type: 'boolean' }, error: { $ref: '#/components/schemas/Failure' } }, required: ['last', 'error'], additionalProperties: false },
    ],
  }
  return {
    200: {
      description: `最後の要素の値。Accept が ${NDJSON} なら、途中の要素も含めて1行に1要素`,
      content: { 'application/json': { schema: value }, [NDJSON]: { schema: line } },
    },
  }
}

/**
 * @param {Context} context
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 */
async function handle(context, request, response) {
  try {
    const { method = '', url = '', headers } = request
    // 別の名前でこのサーバーへ向けさせた要求（DNS の付け替え）を受けない
    const port = request.socket.localPort
    if (headers.host !== `${LOOPBACK}:${port}` && headers.host !== `localhost:${port}`) return sendJson(response, 404, NOT_FOUND)
    // 起動時に一度作って使い回さない。言語のような状態が変わると、名前もスキーマも変わる
    const views = context.anonymous.describe()
    const identity = context.identify({ method, url, headers }) ?? null
    const identified = identity !== null
    // 読んだ値の覚えは、セッションごと。利用者IDごとに1つのセッションを、要求をまたいで使う
    // NOTE: shortcut: セッションは、止めるまで持ち続ける（利用者IDの数だけ増える）。利用者が多い所で使うときに、使われていないセッションを手放す決まりを足す
    const session = context.sessions.get(identity) ?? context.definition.connect({ kind: 'machine', client: null, identity })
    context.sessions.set(identity, session)
    // 試し書き（第4版）: 文書は、要求した呼び出し元の表現から作る。呼び出し元に依る条件（ものを指す入力の x-entity-condition）が、その呼び出し元の値で出る
    if (method === 'GET' && url === '/openapi.json') return sendJson(response, 200, openApi(context.definition.name, session.describe(), session.arrange()))
    // 問い合わせの引数を受けるのは、外から読む状態だけ。ほかの経路は、問い合わせの付いた要求を、前と同じく、見つからないものとして返す
    const [path, query = null] = url.split('?', 2)
    const external = views.find((candidate) => candidate.type === 'state' && candidate.external !== undefined && routeOf(candidate) === path)
    if (external?.type === 'state' && external.external !== undefined && method === 'GET') {
      const { input, page } = queryInput(external.external, new URLSearchParams(query ?? ''))
      const result = await session.load(external.name, input, page)
      if (!result.ok) return sendFailure(response, result.error, identified)
      return sendJson(response, 200, external.external.pages.length === 0 ? result.value : { value: result.value, more: result.more ?? {}, next: result.next ?? {} })
    }
    const view = views.find((candidate) => routeOf(candidate) === url)
    if (view === undefined || method !== (view.type === 'state' ? 'GET' : 'POST')) return sendJson(response, 404, NOT_FOUND)

    if (view.type === 'state') {
      const result = session.read(view.name)
      return result.ok ? sendJson(response, 200, result.value) : sendFailure(response, result.error, identified)
    }
    // ほかのサイトのページが、確認なしに送れる形（フォームや本文なし）の要求で操作を実行できないよう、JSON だけを受ける
    if (!/^application\/json\s*(;|$)/i.test(headers['content-type'] ?? '')) {
      return sendJson(response, 415, { error: { code: 'invalid_input', message: 'Content-Type は application/json にしてください' } })
    }
    const body = await readBody(request, context.maxBodyBytes)
    if (body === null) return refuseOversized(request, response, context.maxBodyBytes)
    /** @type {unknown} */
    let input
    try {
      input = body.trim() === '' ? {} : JSON.parse(body)
    } catch {
      return sendJson(response, 400, { error: { code: 'invalid_input', message: '本文を JSON として読めません' } })
    }
    // 確かめ済みの印は、ヘッダーで受ける。値が true のときだけ、印として扱う
    const elements = session.invoke(view.name, input, { confirmed: headers[CONFIRMED_HEADER] === 'true' })
    if ((headers.accept ?? '').includes(NDJSON)) return await streamElements(response, elements, identified)
    const last = await lastOf(elements)
    if ('error' in last) return sendFailure(response, last.error, identified)
    if (view.yields === null) {
      response.writeHead(204, HEADERS).end()
      return
    }
    return sendJson(response, 200, last.value)
  } catch {
    // NOTE: アダプターやポートの中の失敗は、理由を外へ出さない
    if (response.headersSent) {
      response.destroy()
      return
    }
    return sendJson(response, 500, { error: { code: 'failed', message: 'サーバーの内部で失敗しました' } })
  }
}

/**
 * 問い合わせの引数を、外から読む状態の引数と、ページにする。文字は、項目の形に合わせて値にする（検証は、コアがする）。
 * 宣言に無い名前の引数は、そのまま引数に入れる（コアが、宣言されていない項目として断る）。同じ名前を2度書いたら、あとのもの。
 * @param {NonNullable<StateView['external']>} external
 * @param {URLSearchParams} params
 * @returns {{ input: Record<string, unknown>, page: Record<string, string> }}
 */
function queryInput(external, params) {
  const fields = fieldsOf(external.input)
  /** @type {Record<string, unknown>} */
  const input = {}
  /** @type {Record<string, string>} */
  const page = {}
  for (const [name, text] of params) {
    const toward = external.pages.find((candidate) => candidate === name)
    const field = fields.find((candidate) => candidate.key === name)
    if (toward !== undefined) {
      page[toward] = text
      continue
    }
    const parsed = field === undefined ? null : parseText(field.shape, text)
    // 形に合わない文字は、文字のまま渡して、コアの検証に断らせる
    input[name] = parsed !== null && parsed.ok ? parsed.value : text
  }
  return { input, page }
}

/**
 * @param {AsyncIterable<Element>} elements 一回の実行の結果の列
 * @returns {Promise<Element>} 最後の要素
 * @throws 列が最後の要素なしに終わったとき（コアの約束が破れている）
 */
async function lastOf(elements) {
  for await (const element of elements) {
    if (element.last) return element
  }
  throw new Error('結果の列が、最後の要素なしに終わりました')
}

/**
 * 要素が出るたびに1行ずつ返す。状態コードは最初の要素で決まる（実行前の拒否なら、その種類のコード）。
 * @param {import('node:http').ServerResponse} response
 * @param {AsyncIterable<Element>} elements
 * @param {boolean} identified 要求に、利用者IDがあるか
 */
async function streamElements(response, elements, identified) {
  let started = false
  for await (const element of elements) {
    if (!started) {
      response.writeHead('error' in element ? statusOf(element.error.code, identified) : 200, {
        ...HEADERS, ...('error' in element ? retryHeader(element.error) : {}), 'content-type': `${NDJSON}; charset=utf-8`,
      })
      started = true
    }
    // 読み手が切断しても操作は最後まで進む。やめるのは書き込みだけ
    if (response.destroyed) break
    response.write(`${JSON.stringify(element)}\n`)
  }
  response.end()
}

/**
 * @param {import('node:http').IncomingMessage} request
 * @param {number} limitInBytes
 * @returns {Promise<string | null>} 本文。上限を超えたら、読むのをやめて null
 */
function readBody(request, limitInBytes) {
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const chunks = []
    let sizeInBytes = 0
    request.on('data', (/** @type {Buffer} */ chunk) => {
      sizeInBytes += chunk.length
      if (sizeInBytes <= limitInBytes) {
        chunks.push(chunk)
        return
      }
      request.removeAllListeners('data')
      request.pause()
      resolve(null)
    })
    request.on('end', () => { resolve(Buffer.concat(chunks).toString('utf8')) })
    request.on('error', reject)
  })
}

/**
 * 上限を超えた要求を拒否する。応答が相手へ届くよう、残りの本文は短い時間だけ読み捨ててから接続を切る。
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {number} limitInBytes
 */
function refuseOversized(request, response, limitInBytes) {
  const timer = setTimeout(() => { request.destroy() }, OVERSIZED_DRAIN_IN_MS)
  request.once('close', () => { clearTimeout(timer) })
  request.resume()
  response.writeHead(413, { ...HEADERS, 'content-type': 'application/json; charset=utf-8', connection: 'close' })
  response.end(JSON.stringify({ error: { code: 'invalid_input', message: `本文は ${limitInBytes} バイト以下にしてください` } }))
}

/**
 * @param {import('node:http').ServerResponse} response
 * @param {number} status
 * @param {unknown} body
 * @param {Record<string, string>} [headers] 足すヘッダー
 */
function sendJson(response, status, body, headers = {}) {
  response.writeHead(status, { ...HEADERS, ...headers, 'content-type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(body))
}

/**
 * @param {{ retryAfter?: number }} error コアが返した失敗
 * @returns {Record<string, string>} 待つ秒数が添えられていれば、Retry-After のヘッダー（秒。端数は切り上げ）。無ければ空
 */
const retryHeader = (error) => (error.retryAfter === undefined ? {} : { 'retry-after': String(Math.ceil(error.retryAfter)) })

/**
 * @param {import('node:http').ServerResponse} response
 * @param {{ code: ErrorCode, message: string, retryAfter?: number }} error
 *   コアが返した失敗。そのまま本文にする。検証エラーなら issues も、先に済ませる操作があれば、その名前も、作者の断りなら、出どころと待つ秒数も持つ
 * @param {boolean} identified 要求に、利用者IDがあるか
 */
function sendFailure(response, error, identified) {
  sendJson(response, statusOf(error.code, identified), { error }, retryHeader(error))
}
