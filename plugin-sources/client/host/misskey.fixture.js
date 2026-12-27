/**
 * 偽のホスト。ホストの口（adapter/misskey.contract.js の MisskeyHost）を持ち、呼ばれたことを控えるだけの object。テスト用の道具。
 * 偽の、成り行きを描くポート（follow）も持つ。始められた操作を実行して、成り行きを控えるだけで、何も描かない（文書の無い Node で、押したあとの流れを確かめるため）。
 * 本家の画面も、通信も、持たない。メニューを組み立てる・経路を描く、という本家の側の出来事は、テストが、ここの関数を呼んで起こす。
 * Node でも、ブラウザーでも、動く（文書に触れない。置く先の要素は、呼ぶ側が渡す）。
 * 利用者ごとの設定の置き場と、プラグインごとの保存（手元の Map）の口は、プラグインごとに束ねる（portsOf(名前)。host には、選択肢 plugin で名前を言ったときだけ、その分が載る）。
 * 本物のホストの、起動の門（載っているプラグインの一覧を読んで、サーバーで切られていないものを、1 つずつ起こす）と、同じ決まりの関数（launchHosted）も持つ。
 */

/**
 * @typedef {import('../adapter/misskey.contract.js').MisskeyHost} MisskeyHost
 * @typedef {import('../adapter/misskey.contract.js').HostNote} HostNote
 * @typedef {import('../adapter/misskey.contract.js').HostPage} HostPage
 * @typedef {import('../adapter/misskey.contract.js').MenuEntry} MenuEntry
 * @typedef {import('../adapter/misskey.contract.js').ProvideNoteMenu} ProvideNoteMenu
 * @typedef {import('../adapter/misskey.contract.js').Failure} Failure
 * @typedef {import('../adapter/misskey.contract.js').HostedPlugin} HostedPlugin
 * @typedef {import('../adapter/misskey.js').Following} Following
 */

/**
 * @typedef {['noteMenu'] | ['page', string] | ['navigation', string] | ['claimAchievement', string] | ['follow', string] | ['navigate', string] | ['persistent'] | ['place', string] | ['widget', string] | ['settings', string] | ['readStorage', string] | ['writeStorage', string]} Call
 *   呼ばれた口の名前と、控える引数（page と navigation と navigate は経路、claimAchievement は実績の名前、follow は操作の名前、place は置き場所の名前、widget はウィジェットの名前、settings と保存の口はプラグインの名前）
 * @typedef {{ ok: true } | { ok: false, failure: Failure }} Outcome
 *   follow で始めた実行の成り行き。failure は、断りを、Failure の形（出どころがあれば、その code と id。無ければ、コアの断りの種類と null）にしたもの
 * @typedef {object} FakeHost
 * @property {MisskeyHost} host ホストの口
 * @property {(name: string) => Pick<MisskeyHost, 'settings' | 'storage'>} portsOf その名前のプラグインの、設定の置き場と保存の口
 * @property {{ plugin: string, settings: import('../adapter/misskey.contract.js').HostSettings }[]} settingsSurfaces 足された設定の面と、足したプラグインの名前。足された順
 * @property {Map<string, unknown>} stored プラグインの名前から、保存されている値（書いていなければ、鍵ごと無い）
 * @property {(name: string, value: unknown) => void} writeStorage ほかの端末・タブが、その名前の保存に書いたことにする（見ている相手に知らせる）
 * @property {Call[]} calls 呼ばれた口。呼ばれた順
 * @property {HostPage[]} pages 登録されたページ。登録の順
 * @property {{ item: import('../adapter/misskey.contract.js').NavigationItem, indicated: boolean }[]} navigations 足されたナビゲーションの項目と、いま、印が付いているか。足された順
 * @property {(path: string) => boolean} navigationShown その経路へのナビゲーションの項目が、いま、出ているか（足されていない経路は、偽）
 * @property {{ surface: import('../adapter/misskey.contract.js').HostPersistent, shown: boolean }[]} persistents 足された、どのページにも残る面と、いま、出ているか。足された順
 * @property {(index: number, container: Element) => () => void} openPersistent
 *   本家が、足された面を、置く先の要素に置くことにする（本物のホストは、足されたときに、自分で用意した要素に置く。偽のホストは、文書に触れないので、テストが呼ぶ）。返るのは、外す関数。
 *   置く先の要素は、面が消えているあいだ、隠す（hidden 属性）
 * @property {(name: keyof import('../adapter/misskey.contract.js').Places, pointed: import('../adapter/misskey.contract.js').HostUser) => ((container: Element) => () => void)[]} openPlace
 *   本家が、その名前の置き場所を、指されたものについて描くことにする。返るのは、描くものが在ると答えた登録ごとの、置く関数（置く先の要素を渡すと、外す関数が返る）。
 *   どの登録も、描くものが無いと答えたら、空（本物のホストは、置く先の要素を、作らない）
 * @property {(name: keyof import('../adapter/misskey.contract.js').Places, changed: () => void) => void} watchPlace その名前の置き場所の登録の、答えが変わったら、changed を呼ばせる（本物のホストは、出ている置き場所を、聞き直す）
 * @property {import('../adapter/misskey.contract.js').HostWidget[]} widgets 足されたウィジェット。足された順
 * @property {(name: string) => boolean} widgetShown その名前のウィジェットが、いま、出ているか（一覧と、置いた先。足されていない名前は、偽）
 * @property {(name: string, container: Element) => () => void} openWidget
 *   本家が、その名前のウィジェットを、置くことにする（利用者が、欄に置いた）。container は、置く先の要素。返るのは、外す関数
 * @property {(note: HostNote, state: Promise<unknown>) => readonly (MenuEntry | Promise<MenuEntry>)[]} openNoteMenu
 *   本家が、ノートのメニューを組み立てることにする。state は、本家が、もう呼んである notes/state の答え。項目を出す関数が登録されていなければ、空
 * @property {(path: string, container: Element) => () => void} openPage
 *   本家が、その経路を描くことにする。container は、置く先の要素。返るのは、外す関数
 * @property {(following: Following) => void} follow 偽の、成り行きを描くポート。アダプターの組み立て（misskeyPlugin の 2 つめの引数、install の 2 つめの引数）に渡す
 * @property {() => Promise<Outcome[]>} outcomes follow で始めた実行を、始めた順に、すべて待った成り行き
 */

/**
 * @param {object} options
 * @param {string} options.origin API の送り先
 * @param {{ id: string, username: string, isAdmin?: boolean, isModerator?: boolean } | null} [options.user] いまの利用者。省くと、ログインしていない
 * @param {string | null} [options.token] 利用者のトークン
 * @param {string} [options.language] 表示の言語
 * @param {boolean} [options.animation] 動きの設定。省くと、動かす
 * @param {string | null} [options.plugin] host に、そのプラグインの settings と storage を載せる（本物のホストが、起こすプラグインごとに束ねて渡すもの）。省くと、host には載せない（古い形の入口と同じ）
 * @param {Record<string, unknown>} [options.stored] 初めから保存されている値（プラグインの名前から）
 * @returns {FakeHost}
 */
export function createFakeHost({ origin, user = null, token = null, language = 'ja-JP', animation = true, plugin = null, stored: initial = {} }) {
  /** @type {Call[]} */
  const calls = []
  /** @type {HostPage[]} */
  const pages = []
  /** @type {FakeHost['navigations']} */
  const navigations = []
  /** @type {FakeHost['persistents']} */
  const persistents = []
  /** @type {FakeHost['widgets']} */
  const widgets = []
  /** @type {Set<string>} 隠されているウィジェットの名前 */
  const hiddenWidgets = new Set()
  /** @type {FakeHost['settingsSurfaces']} */
  const settingsSurfaces = []
  /** @type {Map<string, unknown>} */
  const stored = new Map(Object.entries(initial))
  /** @type {Map<string, Set<(value: unknown) => void>>} プラグインの名前から、保存を見ている相手へ */
  const storageWatchers = new Map()
  const watchersOf = (/** @type {string} */ name) => storageWatchers.get(name) ?? storageWatchers.set(name, new Set()).get(name)
  /** 本物と同じに、書いた値は写して持ち、見ている相手（書いた本人を含む）に知らせる */
  const writeStorage = (/** @type {string} */ name, /** @type {unknown} */ value) => {
    stored.set(name, structuredClone(value))
    for (const watcher of [...watchersOf(name) ?? []]) watcher(structuredClone(value))
  }
  /** @type {FakeHost['portsOf']} */
  const portsOf = (name) => ({
    settings: (settings) => {
      calls.push(['settings', name])
      settingsSurfaces.push({ plugin: name, settings })
    },
    storage: {
      read: async () => {
        calls.push(['readStorage', name])
        return structuredClone(stored.get(name))
      },
      write: async (value) => {
        calls.push(['writeStorage', name])
        writeStorage(name, value)
      },
      watch: (changed) => {
        const watchers = watchersOf(name)
        watchers?.add(changed)
        return () => { watchers?.delete(changed) }
      },
    },
  })
  /** @type {Map<number, Element>} 足された順の番号から、置く先の要素へ（置いたものだけ） */
  const placedAt = new Map()
  /** @type {Set<string>} 隠されている、ナビゲーションの項目の経路 */
  const hidden = new Set()
  /** @type {Promise<Outcome>[]} */
  const settling = []
  /** @type {ProvideNoteMenu | null} */
  let provideNoteMenu = null
  /** @type {Record<keyof import('../adapter/misskey.contract.js').Places, import('../adapter/misskey.contract.js').PlaceProvider<import('../adapter/misskey.contract.js').HostUser>[]>} 置き場所の名前から、登録へ（登録の順） */
  const places = { avatar: [], 'user.header': [], 'user.popup': [], 'admin.user': [] }
  return {
    host: {
      user: () => user,
      language: () => language,
      origin,
      token: () => token,
      noteMenu: (provide) => {
        calls.push(['noteMenu'])
        provideNoteMenu = provide
      },
      page: (page) => {
        calls.push(['page', page.path])
        pages.push(page)
      },
      navigation: (item) => {
        calls.push(['navigation', item.path])
        const placed = { item, indicated: false }
        navigations.push(placed)
        return {
          indicate: (on) => { placed.indicated = on },
          show: (on) => {
            if (on) hidden.delete(item.path)
            else hidden.add(item.path)
          },
        }
      },
      persistent: (surface) => {
        calls.push(['persistent'])
        const placed = { surface, shown: false }
        const index = persistents.push(placed) - 1
        return {
          show: (on) => {
            placed.shown = on
            placedAt.get(index)?.toggleAttribute('hidden', !on)
          },
        }
      },
      place: (name, provider) => {
        calls.push(['place', name])
        places[name].push(provider)
      },
      widget: (widget) => {
        calls.push(['widget', widget.name])
        // 本物のホストと同じに、同じ名前は、1 度だけ
        if (widgets.some((known) => known.name === widget.name)) throw new Error(`widget already registered: ${widget.name}`)
        widgets.push(widget)
        return {
          show: (on) => {
            if (on) hiddenWidgets.delete(widget.name)
            else hiddenWidgets.add(widget.name)
          },
        }
      },
      animation: () => animation,
      claimAchievement: (name) => { calls.push(['claimAchievement', name]) },
      navigate: (path) => { calls.push(['navigate', path]) },
      ...(plugin === null ? {} : portsOf(plugin)),
    },
    portsOf,
    settingsSurfaces,
    stored,
    writeStorage,
    calls,
    pages,
    navigations,
    persistents,
    widgets,
    widgetShown: (name) => widgets.some((widget) => widget.name === name) && !hiddenWidgets.has(name),
    openWidget: (name, container) => {
      const widget = widgets.find((candidate) => candidate.name === name)
      if (widget === undefined) throw new Error(`${name} というウィジェットは、足されていません`)
      return widget.mount(container)
    },
    openPersistent: (index, container) => {
      const placed = persistents[index]
      if (placed === undefined) throw new Error(`${index} 番めの、どのページにも残る面は、足されていません`)
      // 本物のホストと同じに、消えているあいだは、置く先の要素を、隠す（hidden）
      placedAt.set(index, container)
      container.toggleAttribute('hidden', !placed.shown)
      return placed.surface.mount(container)
    },
    navigationShown: (path) => navigations.some(({ item }) => item.path === path) && !hidden.has(path),
    openPlace: (name, pointed) => places[name].filter((provider) => provider.wants(pointed)).map((provider) => (container) => provider.mount(container, pointed)),
    watchPlace: (name, changed) => { for (const provider of places[name]) provider.subscribe?.(changed) },
    openNoteMenu: (note, state) => provideNoteMenu?.({ note, state }) ?? [],
    openPage: (path, container) => {
      const page = pages.find((candidate) => candidate.path === path)
      if (page === undefined) throw new Error(`${path} という経路は、登録されていません`)
      return page.mount(container)
    },
    follow: ({ session, operation, subject }) => {
      calls.push(['follow', operation])
      settling.push((async () => {
        for await (const element of session.invoke(operation, subject === null ? {} : { [subject.field]: subject.id })) {
          if ('error' in element) {
            const { code, message, origin } = element.error
            return { ok: /** @type {const} */ (false), failure: { code: origin?.code ?? code, id: origin?.id ?? null, message } }
          }
        }
        return { ok: /** @type {const} */ (true) }
      })())
    },
    outcomes: () => Promise.all(settling),
  }
}

/** プラグインの名前の形（英数字と `_`・`.`・`-`） */
const PLUGIN_NAME = /^[\w.-]+$/

/**
 * @typedef {Omit<HostedPlugin, 'launch' | 'usable'> & { status: 'launched' | 'failed' | 'disabled', error: string | null }} HostedState
 *   載っているプラグイン 1 つと、起動の結果。disabled は、サーバーで切られていて、起こさなかった。error は、起こすのに失敗したわけ
 */

/**
 * サーバーで切られたプラグインの名前を、サーバーの情報（meta）の clientOptions から読む（鍵は interactiveUi.disabled。本物のホストと、同じ読み方）。
 * @param {unknown} clientOptions
 * @returns {string[]} 切られた名前。記録が無いか、名前の並びとして読めなければ、空（どれも有効）
 */
export function disabledPluginNames(clientOptions) {
  const record = typeof clientOptions === 'object' && clientOptions !== null && 'interactiveUi' in clientOptions ? clientOptions.interactiveUi : null
  const disabled = typeof record === 'object' && record !== null && 'disabled' in record ? record.disabled : null
  return Array.isArray(disabled) && disabled.every((name) => typeof name === 'string') ? disabled : []
}

/**
 * 本物のホストの、起動の門と、同じ決まり（約束は adapter/misskey.contract.js の「載っているプラグインの一覧」）: 入口のモジュールが出す並びから、切られていないものを、並びの順に、1 つずつ起こして、結果を控える。
 * 1 つが投げても、ほかは起こす。名前の形が違うもの・重なったものは、載せない。古い形（launch だけ）は、名前の無いプラグイン 1 つとして起こし、一覧には、出さない。
 * 「いま、有効にできるか」（usable）は、ここでは、訊かない（訊くのは、管理の画面を開いたとき = unusableReason）。
 * NOTE: 切られたプラグインの path に置く、知らせのページは、持たない（偽のホストは、本家の経路も、本家のページの枠も、持たない。本物のホストのテストが見る）
 * @param {{ plugins?: (language: string) => readonly HostedPlugin[], launch?: (host: MisskeyHost) => Promise<void> }} entry 入口のモジュール（決まった URL のモジュールが出すもの）
 * @param {MisskeyHost} host ホストの口
 * @param {unknown} [clientOptions] サーバーの情報（meta）の clientOptions。省くと、記録なし（どれも有効）
 * @param {(name: string) => Partial<MisskeyHost>} [portsOf] プラグインごとに束ねる口（偽のホストの portsOf）。省くと、host のまま起こす
 * @returns {Promise<HostedState[]>} 載っているプラグインと、起動の結果（並びの順）
 */
export async function launchHosted(entry, host, clientOptions = null, portsOf = () => ({})) {
  if (typeof entry.plugins !== 'function') {
    // NOTE: 古い形の失敗は、本物のホストと同じに、呑む（控える先の、名前が無い）
    await entry.launch?.(host).catch(() => {})
    return []
  }
  const disabled = disabledPluginNames(clientOptions)
  /** @type {HostedState[]} */
  const states = []
  for (const { launch, usable: _usable, ...about } of entry.plugins(host.language())) {
    if (!PLUGIN_NAME.test(about.name) || typeof launch !== 'function' || states.some((known) => known.name === about.name)) continue
    if (disabled.includes(about.name)) {
      states.push({ ...about, status: 'disabled', error: null })
      continue
    }
    try {
      await launch({ ...host, ...portsOf(about.name) })
      states.push({ ...about, status: 'launched', error: null })
    } catch (error) {
      states.push({ ...about, status: 'failed', error: error instanceof Error ? error.message : String(error) })
    }
  }
  return states
}

/**
 * 本物のホストの、プラグインの管理の画面と、同じ決まり: 開いたときに、その名前のプラグインへ、いま、有効にできるかを訊く。
 * @param {{ plugins?: (language: string) => readonly HostedPlugin[] }} entry 入口のモジュール
 * @param {MisskeyHost} host ホストの口
 * @param {string} name プラグインの名前
 * @returns {Promise<string | null>} 有効にできないわけの文（スイッチを、押せない形にして、乗せると出す文）。有効にできる・答えを持たない（usable が無い）・訊いたら投げた・載っていないなら null
 */
export async function unusableReason(entry, host, name) {
  const plugin = entry.plugins?.(host.language()).find((listed) => listed.name === name)
  const answer = await plugin?.usable?.(host).catch(() => null)
  return answer === undefined || answer === null || answer.usable ? null : answer.reason
}
