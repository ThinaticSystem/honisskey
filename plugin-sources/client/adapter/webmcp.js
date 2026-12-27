/**
 * WebMCP アダプター。present された操作と状態を、`document.modelContext`（無ければ `navigator.modelContext`）のツールとして登録する。
 * 呼び出し元の種類は agent。定義を列挙するだけで作り、題材を知らない。
 * JSON Schema は解釈しない。describe() が返したものを、$schema だけ外してツールの定義へ置く。独自キー（x-…）も選択肢の値も、元のまま渡す。
 * 操作の changes の変え方も解釈しない。読むだけかどうかと、変える対象の名前は、コアの isReadOnly / changedNames に聞く。
 * 先に済ませる操作は、コアが返したもの（describe の操作の表現と、断るときのエラー）を読んで、ツールの名前にして添える。
 * ツールの説明に、先に呼ぶツールを添え、断るときは、コアのエラーの、先に済ませる操作の名前を、先に呼ぶツールの名前に直して返す（ほかは、そのまま）。
 * 先に済ませる操作の無い操作のツールの定義は、変わらない。
 * 結果が一覧の項目である操作は、コアが返したもの（describe の操作の表現の項目と、結果を渡せる操作を読む関数）を読んで、
 * ツールの説明に、どの一覧の項目かと、渡せるツールと入力の項目を添える。結果のスキーマは、変えない。
 * ものを指す入力に条件があれば、コアが返したもの（describe の操作の表現の refs）を読んで、ツールの説明に、人が読める文で添える。
 * 入力のスキーマには、条件の JSON Schema が、独自キーのまま載っている（JSON Schema は解釈しないので、何もしない）。
 *
 * 外から読む状態（describe の状態の表現が external を持つもの）は、読むだけのツールにする。入力のスキーマは、引数と、続きを読むときの値（before・after）。
 * 読むのは、セッションの読む口（load）。続きのある一覧の結果は、いま読んだページ（value）と、向きごとの続きの有無（more）と、次に渡す値（next）。
 * このツールで読んだあとに、その状態の覚えが変わったら（外から変化が届いた、古くなった）、ツールの説明に、そのことを添える（いまの決まりのとおり、内容の変わったツールとして登録し直す）。読み直しは、しない。
 * 外から読む状態を持つ定義のツールにだけ、失敗の形に、作者の断りが添えるもの（出どころ、待つ秒数）を載せる（語を足していない定義のツールの定義は、変わらない）。
 *
 * 試し書き（語の一式・段 2）: 済むと成り立つこと・排他な操作の組・確かめ・重みは、ツールの説明に添える（どれも書いていない操作のツールの定義は、変わらない）。
 * 確かめ（describe の操作の表現の confirm）を宣言した操作のツールは、確かめ済みの印を、入力では受けない（呼ぶ側のエージェントが、自分で付けられないようにする）。
 * 印を作るのは、利用者に問うポート（options.confirm。問いの文を受けて、実行するかを返す）だけ。コアが、確かめが要ると断ったら、ポートに問い、
 * 実行すると返ったときだけ、印を付けて呼び直す。ポートが無いか、実行しないと返ったら、実行せずに、問いの文を付けた断りを返す。
 *
 * 名前とスキーマは状態で変わりうるので、変更の通知のたびに describe() を取り直し、内容が前回と違うツールだけを登録し直す。
 * どのツールも、成功と失敗を同じ形の値で返す。ブラウザーの実物は、execute が拒否した Error の中身を呼び出し側へ渡さないため。
 */
import { CONFIRMATION_REQUIRED, FIRST, ITEM_OF, changedNames, holdersOf, isReadOnly, resultOf, takersOf, withoutDialect } from '../core/index.js'
import { conditionNote, ensuresNotes, exclusiveWith } from './condition.js'

/**
 * @typedef {import('../core/app.js').Definition} Definition
 * @typedef {import('../core/app.js').Session} Session
 * @typedef {import('../core/app.js').View} View
 * @typedef {import('../core/app.js').OperationView} OperationView
 * @typedef {import('../core/app.js').StateView} StateView
 * @typedef {import('../core/app.js').Element} Element
 * @typedef {import('../core/standard.js').Issue} Issue
 */

/**
 * @typedef {{ adapter: 'webmcp', code: 'registration_failed', subject: string, message: string }} Diagnostic
 *   subject は、登録し直せなかったツールの元になった操作か状態の名前。describe() そのものが失敗したときは、定義の名前
 * @typedef {{ consequential?: readonly string[], untrusted?: readonly string[] }} WebmcpSettings
 *   consequential は、変更すると取り返しのつかない対象（state / target）の名前。操作が変える対象だけと比べる。
 *   外から読み直すだけの対象は、ここに名前があっても、その操作を重大にしない。
 *   untrusted は、結果に信頼できない内容を含む操作・状態の名前
 * @typedef {{ maxInputBytes: number, maxResultBytes: number, confirm: Confirm | null }} Limits
 *   maxInputBytes・maxResultBytes は、JSON にしたときの UTF-8 のバイト数。confirm は、利用者に問うポート（無ければ null）
 * @typedef {{ name: string, title: string, description: string, inputSchema: object, outputSchema: object,
 *   annotations: { readOnlyHint: boolean, untrustedContentHint: boolean, consequentialHint: boolean },
 *   execute: (input?: unknown, client?: unknown) => Promise<ToolResult> }} Tool
 *   草案の ModelContextTool。execute の2つ目は、草案の ModelContextClient（利用者とのやり取りを求める口 requestUserInteraction を持つ）
 * @typedef {(question: string) => Promise<boolean> | boolean} Confirm
 *   利用者に問うポート。問いの文を受けて、利用者が、実行すると答えたかを返す。エージェントの入力からは、呼べない
 * @typedef {{ ok: true, value: unknown, more?: object, next?: object }
 *   | { ok: true, delivered: false }
 *   | { ok: false, error: { code: string, message: string, issues?: readonly Issue[], question?: string } & Partial<Record<typeof FIRST, readonly string[]>> }} ToolResult
 *   ツールが返す値。値を返さない操作の value は null。
 *   delivered: false は、変更を伴う（読むだけでない）操作が成功したが、結果が上限を超えていて渡せなかったこと。
 *   失敗の error は、コアのエラーの形のまま。ただし error.first は、先に呼ぶツールの名前（コアの、先に済ませる操作の名前を、ツールの名前に直したもの）
 * @typedef {{ name: string, input: Record<string, unknown>, revision: number }} Read
 *   このアダプターのツールで読んだ、外から読む状態1つ分。revision は、読み終えたときの、覚えの写しの値
 * @typedef {{ reads: Map<string, Read>, refresh: () => void }} Tracking
 *   reads は、読んだ状態（状態の名前と引数の JSON から）。refresh は、ツールの説明を、いまの内容に合わせて登録し直す
 * @typedef {{ registerTool: (tool: Tool, options: { signal: AbortSignal }) => unknown }} ModelContext
 *   登録先。使うのは registerTool だけ。草案では、同じ名前の登録は断られ、解除は options.signal の abort で行う
 */

/**
 * @typedef {object} WebmcpAdapter
 * @property {'webmcp'} name
 * @property {() => boolean} available 登録先があるか
 * @property {(definition: Definition, settings?: WebmcpSettings) => Promise<void>} mount
 *   すべてのツールの登録が終わると解決する。登録を一つでも断られたら拒否される。
 *   そのあとは、変更の通知のたびに、内容の変わったツールだけを、解除してから同じ名前で登録し直す
 * @property {() => void} close 変更の通知を受けるのをやめ、登録したツールをすべて解除する
 */

/**
 * @param {object} [options]
 * @param {ModelContext | null} [options.modelContext]
 *   登録先。無ければ document.modelContext、それも無ければ navigator.modelContext
 * @param {(() => string | null) | null} [options.identify] 身元を返すポート。mount のたびに一度呼ぶ
 * @param {(diagnostic: Diagnostic) => void} [options.report] 通知のあとの登録し直しの失敗の報告先。mount の中の失敗は、mount の拒否で伝える
 * @param {number} [options.maxInputBytes] 入力の上限。超えた入力は実行せずに input_too_large を返す
 * @param {number} [options.maxResultBytes] 結果の上限
 * @param {Confirm | null} [options.confirm]
 *   利用者に問うポート（試し書き: 語の一式・段 2）。確かめを宣言した操作のツールが、確かめ済みの印を得る、ただ1つの口。省くと、確かめが要る操作は、実行せずに断る
 * @returns {WebmcpAdapter}
 */
export function webmcp({
  modelContext = null,
  identify = null,
  report = () => {},
  maxInputBytes = Infinity,
  maxResultBytes = Infinity,
  confirm = null,
} = {}) {
  const context = () => modelContext ?? defaultModelContext(globalThis)
  /** @type {(() => void)[]} */
  const unsubscribes = []
  return {
    name: 'webmcp',
    available: () => canRegister(context()),
    mount: async (definition, settings = {}) => {
      const target = context()
      if (!canRegister(target)) throw new Error('WebMCP の登録先（document.modelContext か navigator.modelContext の registerTool）がありません')
      const session = definition.connect({ kind: 'agent', client: null, identity: identify?.() ?? null })
      const limits = { maxInputBytes, maxResultBytes, confirm }
      /** @type {Map<string, { content: string, controller: AbortController }>} ツール名 → 登録した（登録中の）内容と、その解除の口。content は execute を除く全部を JSON にしたもの */
      const registered = new Map()
      /** @type {Tracking} */
      const tracking = { reads: new Map(), refresh: () => {} }

      /**
       * いまの describe() と、登録した内容を比べ、違うツールだけを登録する。
       * @returns {{ subject: string, registration: Promise<void> }[]} 始めた登録。変わっていなければ空
       */
      const registerChanged = () => session.describe().flatMap((view, _index, views) => {
        const tool = toolOf(definition.name, session, view, views, settings, limits, tracking)
        // execute は関数なので JSON に入らない。残るのは名前・title・説明・inputSchema・outputSchema・annotations
        const content = JSON.stringify(tool)
        const previous = registered.get(tool.name)
        if (previous?.content === content) return []
        // 草案の registerTool は同じ名前を断るので、前の登録を先に解除する
        previous?.controller.abort()
        const entry = { content, controller: new AbortController() }
        // 登録が終わる前に次の通知が来ても、同じ内容を二度登録しないよう、先に覚える
        registered.set(tool.name, entry)
        const registration = (async () => {
          try {
            await target.registerTool(tool, { signal: entry.controller.signal })
          } catch (error) {
            // 断られた内容は忘れて、次の通知でもう一度試す
            if (registered.get(tool.name) === entry) registered.delete(tool.name)
            throw error
          }
        })()
        return [{ subject: view.name, registration }]
      })

      unsubscribes.push(() => {
        for (const { controller } of registered.values()) controller.abort()
        registered.clear()
      })
      await Promise.all(registerChanged().map(({ registration }) => registration))
      tracking.refresh = () => {
        /** @param {string} subject @param {unknown} error */
        const reportFailure = (subject, error) => {
          report({ adapter: 'webmcp', code: 'registration_failed', subject, message: error instanceof Error ? error.message : '登録に失敗しました' })
        }
        // NOTE: 通知の中からは失敗を返せないので、report へ渡す。登録は待たずに進める
        try {
          for (const { subject, registration } of registerChanged()) void registration.catch((error) => { reportFailure(subject, error) })
        } catch (error) {
          reportFailure(definition.name, error)
        }
      }
      unsubscribes.push(session.subscribe(() => { tracking.refresh() }))
    },
    close: () => {
      for (const unsubscribe of unsubscribes.splice(0)) unsubscribe()
    },
  }
}

/**
 * @param {{ readonly document?: unknown, readonly navigator?: unknown }} globals 実行環境のグローバル
 * @returns {unknown} document.modelContext。無ければ navigator.modelContext。どちらも無ければ null
 */
const defaultModelContext = (globals) => modelContextOf(globals.document) ?? modelContextOf(globals.navigator) ?? null

/** @param {unknown} holder @returns {unknown} holder.modelContext。無ければ null */
const modelContextOf = (holder) => (typeof holder === 'object' && holder !== null && 'modelContext' in holder ? holder.modelContext ?? null : null)

/** @param {unknown} candidate @returns {candidate is ModelContext} */
const canRegister = (candidate) => typeof candidate === 'object' && candidate !== null && 'registerTool' in candidate && typeof candidate.registerTool === 'function'

/**
 * @param {string} appName
 * @param {Session} session
 * @param {View} view いまの時点の表現。ツールは、この表現のまま登録し、表現が変われば作り直す
 * @param {readonly View[]} views 同じ呼び出し元の、すべての表現。結果を渡せるツールを、コアに聞くために渡す
 * @param {WebmcpSettings} settings
 * @param {Limits} limits
 * @param {Tracking} tracking
 * @returns {Tool}
 */
function toolOf(appName, session, view, views, settings, limits, tracking) {
  const description = view.text.purpose ?? view.text.name
  // 作者の断りが添えるものを、失敗の形に載せるのは、外から読む状態を持つ定義だけ
  const authored = views.some((candidate) => candidate.type === 'state' && candidate.external !== undefined)
  if (view.type === 'operation') {
    return {
      name: toolNameOf(appName, view.name),
      title: view.text.name,
      description: `${description}${pointedNote(appName, view.refs, views)}${firstNote(appName, view)}${itemNote(appName, view, views)}${wordNote(appName, view, views)}`,
      ...operationTool(appName, session, view, settings, limits, authored),
    }
  }
  const empty = view.empty === undefined ? '' : `（0 件のとき: ${view.empty}）`
  return {
    name: toolNameOf(appName, view.name),
    title: view.text.name,
    description: view.external === undefined ? `${description}${empty}` : `${description}${pointedNote(appName, view.external.refs, views)}${empty}${changedNote(session, view, tracking)}`,
    ...(view.external === undefined ? stateTool(session, view, settings, limits) : externalTool(session, view, view.external, settings, limits, tracking)),
  }
}

/**
 * @param {Session} session
 * @param {StateView} view 外から読む状態
 * @param {Tracking} tracking
 * @returns {string} ツールの説明に添える、前に読んだあとに、覚えが変わったこと。変わっていなければ空
 */
function changedNote(session, view, tracking) {
  const changed = [...tracking.reads.values()].some((read) => {
    if (read.name !== view.name) return false
    const now = session.loaded(read.name, read.input)
    // 試し書き（語の一式・段 4a の 減 2）: 古くなった覚えを、コアは、読み直さない。古くなった印が付いたことも、値が変わったこととして、説明に添える（読み直しは、しない）
    return now.phase !== 'loading' && (now.revision !== read.revision || now.stale)
  })
  return changed ? '（前に読んだあとに、値が変わっています。もう1度読むと、いまの値が返ります）' : ''
}

/** 重みの言い方 */
const WEIGHT_NOTES = Object.freeze({ primary: '主な操作', danger: '危険な操作' })

/**
 * @param {string} appName
 * @param {OperationView} view
 * @param {readonly View[]} views
 * @returns {string} ツールの説明に添える、語の一式・段 2 の語（済むと成り立つこと・確かめ・重み）と、導いたもの（どちらか一方だけ呼べるツール）。どれも無ければ空
 */
function wordNote(appName, view, views) {
  const notes = [
    ...ensuresNotes(view, views),
    ...exclusiveWith(view, views).map(({ label, others }) => `どちらか一方だけ呼べるツール: ${others.map((name) => toolNameOf(appName, name)).join('、')}（${label} について）`),
    ...(view.confirm === undefined ? [] : [
      `${'question' in view.confirm ? `実行の前に、利用者に確かめる: ${view.confirm.question}` : '実行の前に、利用者に確かめることがある（入力による）'}。確かめ済みの印は、入力では渡せない`,
    ]),
    ...(view.weight === undefined ? [] : [WEIGHT_NOTES[view.weight]]),
  ]
  return notes.length === 0 ? '' : `（${notes.join('。')}）`
}

/**
 * 草案の ModelContextClient の、利用者とのやり取りを求める口があれば、その中で問う。無ければ、じかに問う。
 * @param {Confirm} confirm 利用者に問うポート
 * @param {string} question 問いの文
 * @param {unknown} client execute の2つ目の引数
 * @returns {Promise<boolean>} 利用者が、実行すると答えたか。真そのものでなければ、偽
 */
async function ask(confirm, question, client) {
  const interact = typeof client === 'object' && client !== null && 'requestUserInteraction' in client && typeof client.requestUserInteraction === 'function'
    ? /** @type {(callback: () => unknown) => unknown} */ (client.requestUserInteraction.bind(client))
    : null
  return await (interact === null ? confirm(question) : interact(() => confirm(question))) === true
}

/** @param {string} appName @param {string} name 操作か状態の名前 @returns {string} そのツールの名前 */
const toolNameOf = (appName, name) => `${appName}_${name}`

/**
 * @param {string} appName
 * @param {OperationView} view
 * @returns {string} ツールの説明に添える、先に呼ぶツール。先に済ませる操作が無ければ空
 */
const firstNote = (appName, view) => (view[FIRST].length === 0 ? '' : `（先に呼ぶツール: ${view[FIRST].map((name) => toolNameOf(appName, name)).join('、')}）`)

/**
 * @param {string} appName
 * @param {OperationView} view
 * @param {readonly View[]} views
 * @returns {string} ツールの説明に添える、結果がどの一覧（を読むツール）の項目かと、その結果を渡せるツールと入力の項目。
 *   結果が一覧の項目でも、ものでもないか、その一覧（ものなら、そのものを含む状態のどれも）が、この呼び出し元に見えなければ空
 */
function itemNote(appName, view, views) {
  const listName = view[ITEM_OF]
  const result = resultOf(view)
  // 結果のものを含む状態が1つも見えない呼び出し元には、ものの名前も、渡せるツールも出さない（渡しても、指す先を探せずに断られる）
  if (listName === null && (result === null || holdersOf(views, result.entity).length === 0)) return ''
  const takers = takersOf(views, view).map((taker) => `${toolNameOf(appName, taker.operation)} の ${taker.field}`)
  // 結果が、もの（か、その並び）のときは、ものの名前で言う。一覧の項目のときは、一覧を読むツールの名前で言う
  const subject = listName !== null ? `${toolNameOf(appName, listName)} の項目` : `${/** @type {NonNullable<typeof result>} */ (result).entity}${result?.many ? ' の並び' : ''}`
  return `（結果は ${subject}${takers.length === 0 ? '' : `。渡せるツール: ${takers.join('、')}`}）`
}

/**
 * @param {string} appName
 * @param {Readonly<Record<string, import('../core/app.js').EntityRefView>>} refs 入力（操作の入力か、外から読む状態の引数）の、ものを指す項目
 * @param {readonly View[]} views
 * @returns {string} ツールの説明に添える、ものを指す入力ごとの、そのものを返すツール（そのものを含む状態を読むツール）と、指すものの条件。ものを指す入力が無ければ空
 */
function pointedNote(appName, refs, views) {
  const notes = Object.entries(refs).flatMap(([field, ref]) => {
    const holders = holdersOf(views, ref.entity)
    const readers = holders.map((holder) => toolNameOf(appName, holder.state)).join('、')
    const details = [...(readers === '' ? [] : [`${readers} が返すもの`]), ...[conditionNote(ref, views)].filter((note) => note !== '')]
    // ものの種類の表示名（コアが、呼び名を宣言したものにだけ添える）があれば、ものの名前の前に出す
    const subject = ref.label === undefined ? ref.entity : `${ref.label}（${ref.entity}）`
    return [`${field} は ${subject} の ${holders[0]?.key ?? 'id'}${ref.many ? ' の配列' : ''}${details.length === 0 ? '' : `（${details.join('。')}）`}`]
  })
  return notes.length === 0 ? '' : `（${notes.join('。')}）`
}

/**
 * @param {string} appName
 * @param {Session} session
 * @param {OperationView} view
 * @param {WebmcpSettings} settings
 * @param {Limits} limits
 * @param {boolean} authored 外から読む状態を持つ定義か（失敗の形に、作者の断りが添えるものを載せる）
 * @returns {Omit<Tool, 'name' | 'title' | 'description'>}
 */
function operationTool(appName, session, view, settings, { maxInputBytes, maxResultBytes, confirm }, authored) {
  const readOnly = isReadOnly(view)
  const changed = changedNames(view)
  return {
    inputSchema: view.input === null ? NO_INPUT_SCHEMA : withoutDialect(view.input),
    outputSchema: resultSchema(view.yields === null ? { type: 'null' } : withoutDialect(view.yields), readOnly, view[FIRST].length > 0, authored, view.confirm !== undefined),
    annotations: {
      readOnlyHint: readOnly,
      untrustedContentHint: settings.untrusted?.includes(view.name) ?? false,
      consequentialHint: changed.some((name) => settings.consequential?.includes(name) ?? false),
    },
    execute: async (input = {}, client = null) => {
      if (jsonByteLength(input) > maxInputBytes) {
        return failure('input_too_large', `入力が上限（${maxInputBytes}バイト）を超えています。実行していません`)
      }
      let last = await lastOf(session.invoke(view.name, input))
      // 確かめが要る断りは、利用者に問うポートがあれば、問う。実行すると返ったときだけ、確かめ済みの印を付けて、呼び直す
      if ('error' in last && last.error.code === CONFIRMATION_REQUIRED && confirm !== null) {
        const { question = last.error.message } = last.error
        if (!await ask(confirm, question, client)) return { ok: false, error: { code: CONFIRMATION_REQUIRED, message: DECLINED_MESSAGE, question } }
        last = await lastOf(session.invoke(view.name, input, { confirmed: true }))
      }
      if ('error' in last) {
        // エラーは、そのまま返す。先に済ませる操作が添えられていれば、その名前だけを、先に呼ぶツールの名前に直す
        const first = last.error[FIRST]
        return { ok: false, error: first === undefined ? last.error : { ...last.error, [FIRST]: first.map((name) => toolNameOf(appName, name)) } }
      }
      if (jsonByteLength(last.value) <= maxResultBytes) return { ok: true, value: last.value }
      // 状態を変えたあとに失敗を返すと、再実行で変更が重なる。渡せなかったことは成功の中で伝える
      return readOnly ? resultTooLarge(maxResultBytes) : { ok: true, delivered: false }
    },
  }
}

/**
 * @param {Session} session
 * @param {StateView} view
 * @param {WebmcpSettings} settings
 * @param {Limits} limits
 * @returns {Omit<Tool, 'name' | 'title' | 'description'>}
 */
function stateTool(session, view, settings, { maxResultBytes }) {
  return {
    inputSchema: NO_INPUT_SCHEMA,
    outputSchema: resultSchema(withoutDialect(view.schema), true),
    annotations: {
      readOnlyHint: true,
      untrustedContentHint: settings.untrusted?.includes(view.name) ?? false,
      consequentialHint: false,
    },
    execute: async () => {
      const result = session.read(view.name)
      if (!result.ok) return { ok: false, error: result.error }
      return jsonByteLength(result.value) <= maxResultBytes ? { ok: true, value: result.value } : resultTooLarge(maxResultBytes)
    },
  }
}

/** 続きを読むときの値を渡す、入力の項目の説明 */
const PAGE_NOTES = Object.freeze({ before: '続きを読む。この項目の手前', after: '続きを読む。この項目の次から' })

/**
 * 外から読む状態を読むツール。読むだけ。入力は、引数と、続きを読むときの値。
 * @param {Session} session
 * @param {StateView} view
 * @param {NonNullable<StateView['external']>} external
 * @param {WebmcpSettings} settings
 * @param {Limits} limits
 * @param {Tracking} tracking
 * @returns {Omit<Tool, 'name' | 'title' | 'description'>}
 */
function externalTool(session, view, external, settings, { maxInputBytes, maxResultBytes }, tracking) {
  const declared = external.input === null ? NO_INPUT_SCHEMA : withoutDialect(external.input)
  const pageProperties = Object.fromEntries(external.pages.map((toward) => [toward, { type: 'string', description: PAGE_NOTES[toward] }]))
  const paging = external.pages.length === 0 ? {} : {
    more: { type: 'object', properties: Object.fromEntries(external.pages.map((toward) => [toward, { type: 'boolean' }])), additionalProperties: false },
    next: { type: 'object', properties: Object.fromEntries(external.pages.map((toward) => [toward, { type: ['string', 'null'] }])), additionalProperties: false },
  }
  const result = resultSchema(withoutDialect(view.schema), true, false, true)
  return {
    inputSchema: external.pages.length === 0 ? declared : { ...declared, properties: { .../** @type {{ properties?: object }} */ (declared).properties, ...pageProperties } },
    outputSchema: { ...result, properties: { .../** @type {{ properties: object }} */ (result).properties, ...paging } },
    annotations: {
      readOnlyHint: true,
      untrustedContentHint: settings.untrusted?.includes(view.name) ?? false,
      consequentialHint: false,
    },
    execute: async (given = {}) => {
      if (jsonByteLength(given) > maxInputBytes) return failure('input_too_large', `入力が上限（${maxInputBytes}バイト）を超えています。読んでいません`)
      const record = typeof given === 'object' && given !== null ? /** @type {Record<string, unknown>} */ (given) : {}
      // 続きを読むときの値は、引数とは別に渡す
      const input = Object.fromEntries(Object.entries(record).filter(([name]) => !external.pages.some((toward) => toward === name)))
      const page = Object.fromEntries(external.pages.flatMap((toward) => (record[toward] === undefined ? [] : [[toward, record[toward]]])))
      const loaded = await session.load(view.name, typeof given === 'object' && given !== null ? input : given, page)
      // 読んだことを覚えて、ツールの説明を、いまの内容に合わせる（前に添えた「値が変わっています」は、読んだので消える）
      tracking.reads.set(`${view.name} ${JSON.stringify(input)}`, { name: view.name, input, revision: session.loaded(view.name, input).revision })
      tracking.refresh()
      if (!loaded.ok) return { ok: false, error: loaded.error }
      const delivered = { ok: /** @type {const} */ (true), value: loaded.value, ...(external.pages.length === 0 ? {} : { more: loaded.more ?? {}, next: loaded.next ?? {} }) }
      return jsonByteLength(delivered) <= maxResultBytes ? delivered : resultTooLarge(maxResultBytes)
    },
  }
}

/** 入力を取らないツールの inputSchema */
const NO_INPUT_SCHEMA = Object.freeze({ type: 'object', properties: Object.freeze({}), required: Object.freeze([]), additionalProperties: false })

const ERROR_SCHEMA = {
  type: 'object',
  properties: {
    code: { type: 'string' },
    message: { type: 'string' },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        // narrowing と check は、指したものが条件に合わなくて断るときだけ。合わなかった宣言の条件（狭め方）か、関数の条件の説明文
        properties: { path: { type: 'array', items: { type: ['string', 'integer'] } }, message: { type: 'string' }, narrowing: { type: 'object' }, check: { type: 'string' } },
        required: ['path', 'message'],
        additionalProperties: false,
      },
    },
  },
  required: ['code', 'message'],
  additionalProperties: false,
}

/** 作者の断りが添えるものの JSON Schema。出どころ（サーバーの断りの名前と、見分ける値）と、待つ秒数 */
const AUTHORED_PROPERTIES = {
  origin: { anyOf: [{ type: 'object', properties: { code: { type: 'string' }, id: { type: ['string', 'null'] } }, required: ['code', 'id'], additionalProperties: false }, { type: 'null' }] },
  retryAfter: { type: 'number' },
}

/** 利用者が、問いに、実行しないと答えたときの、断りの文言 */
const DECLINED_MESSAGE = '利用者が、実行しないと答えました。実行していません'

/** 名前の並び（先に呼ぶツールの名前）の JSON Schema */
const NAMES_SCHEMA = { type: 'array', items: { type: 'string' } }

/**
 * @param {object} valueSchema 成功したときの値の JSON Schema
 * @param {boolean} readOnly 読むだけのツールか（状態の読取と、コアの isReadOnly が真の操作）。変更を伴うツールだけが delivered を持つ
 * @param {boolean} [hasFirst] 先に済ませる操作を持つ操作のツールか。そのツールだけが、error に、先に呼ぶツールの名前の並びを持つ
 * @param {boolean} [authored] 外から読む状態を持つ定義のツールか。そのツールだけが、error に、作者の断りが添えるもの（出どころ、待つ秒数）を持つ
 * @param {boolean} [confirming] 確かめを宣言した操作のツールか。そのツールだけが、error に、問いの文を持つ
 * @returns {object} ToolResult の JSON Schema。ok が真なら value か delivered、偽なら error を持つ
 */
const resultSchema = (valueSchema, readOnly, hasFirst = false, authored = false, confirming = false) => ({
  type: 'object',
  properties: {
    ok: { type: 'boolean' },
    value: valueSchema,
    ...(readOnly ? {} : { delivered: { const: false } }),
    error: hasFirst || authored || confirming
      ? {
        ...ERROR_SCHEMA,
        properties: { ...ERROR_SCHEMA.properties, ...(hasFirst ? { [FIRST]: NAMES_SCHEMA } : {}), ...(authored ? AUTHORED_PROPERTIES : {}), ...(confirming ? { question: { type: 'string' } } : {}) },
      }
      : ERROR_SCHEMA,
  },
  required: ['ok'],
  additionalProperties: false,
})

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

/** @param {unknown} value JSON にできる値 */
const jsonByteLength = (value) => new TextEncoder().encode(JSON.stringify(value)).length

/**
 * @param {string} code
 * @param {string} message
 * @returns {ToolResult}
 */
const failure = (code, message) => ({ ok: false, error: { code, message } })

/** @param {number} maxResultBytes */
const resultTooLarge = (maxResultBytes) => failure('result_too_large', `結果が上限（${maxResultBytes}バイト）を超えていて渡せません`)
