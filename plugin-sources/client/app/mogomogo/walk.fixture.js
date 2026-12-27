/**
 * モゴモゴのページの「歩」。元（作者の操作感プレビュー）と、こちら（プラグインのページ）に、同じ歩を流して、同じ形の控えを取る。
 * 控えは、「場面／取ったもの」の名前から、文字の並びへの表（Channels）。取るのは、出た文字（1 行ずつ）、支援技術向けの木の口（役割と名前と状態）、絵、
 * ページの外に出たもの、読み上げへの知らせ、Tab の止まる所、キーを押したあとのフォーカス、押したあとの待ちの出し方、誤りの窓。
 * どちらの側でも、読むのは、同じ関数（ページの中で動く READER と、この下の walk）。側ごとに違うのは、場面の起こし方だけ（Side）。
 * プレビューの側の Side は preview.fixture.js、こちらの側は plugin.page.test.js が持つ
 */
import { isDeepStrictEqual } from 'node:util'

/**
 * @typedef {import('playwright-core').Page} Page
 * @typedef {Record<string, string[]>} Channels 「場面／取ったもの」から、文字の並びへ
 * @typedef {object} Side 場面の起こし方（側ごと）
 * @property {string} root ページの区画のセレクター（影の木を持つ要素なら、その中を読む）
 * @property {string} dialog 窓のセレクター（区画の中か、文書の中）
 * @property {(page: Page, count: number) => Promise<void>} setListeners 自分を聞いている人数を変える（配信中）
 * @property {(page: Page, name: string, on: boolean) => Promise<void>} setBroadcasting 名前の人が、始める・止める
 * @property {(page: Page, denied: boolean) => Promise<void>} denyMicrophone マイクを、許さない・許す
 * @property {(page: Page) => Promise<string[]>} [outside] ページの外に出ているもの（「役割 名前」）の読み方。省くと、文書の木から、枠（頭・主な区画）を除いた残り（outsideOf）。
 *   ページが、ホストの画面の中に在る側（本物の Misskey・honisskey）は、区画が、文書の木の主な区画の中に無いので、自分の読み方を渡す
 * @property {(root: import('playwright-core').Locator, name: string) => import('playwright-core').Locator} [channelOption] 送るチャンネルの選択肢の口。省くと、その名前のラジオボタン
 * @property {(root: import('playwright-core').Locator) => { list: import('playwright-core').Locator, options: import('playwright-core').Locator, chosen: import('playwright-core').Locator }} [devices]
 *   機器の一覧（折りたたみを開いたあと）の探し方。list は、開いたことを見る要素。options は、選択肢の全部。chosen は、選ばれている選択肢の、キーボードが届く口。
 *   省くと、名前の付いた radiogroup と、その中の radio（こちらの側と、元の 0a570c577 まで）。元の ab3aa584f は、本家の MkRadios（radiogroup が無い）なので、自分の探し方を渡す
 * @property {(page: Page, target: import('playwright-core').Locator) => Promise<void>} [press] 場面の歩で、口をマウスで押す。省くと、そのまま押す
 * @property {(page: Page) => Promise<void>} [settled] 場面を控える前に、待つこと（絵が読めるまで、など。その側の事情）。省くと、待たない
 * @property {string} [player] どのページにも残る面（元の、浮いたプレイヤー）のセレクター（影の木を持つ要素なら、その中を読む）。面の歩（walkPlayer）を流す側だけが、持つ
 * @property {(page: Page, selector: string) => Promise<void>} [settledAt] ホストの画面の中の所（歩 G）を控える前に、待つこと（色の主題と、その所の絵）。省くと、待たない
 * @property {(page: Page) => Promise<string[]>} [listenRequests]
 *   その文書が開いてから、聞く・聞くのをやめるために送った要求の名前（mogomogo/listen/ で始まるもの。キープアライブは、除く。送った順）。歩 G を流す側が、持つ
 * @property {{ panel: string, name: string }} [widget]
 *   モゴモゴ中の人のウィジェット。panel は、置いた先の箱（本家の MkContainer の根。題の帯と中身を持つ）のセレクター。name は、利用者の、保存される並びに入る、ウィジェットの名前。歩 H を流す側が、持つ
 * @property {(page: Page) => Promise<string[]>} [bootRequests]
 *   その文書が開いてから、モゴモゴのために送った要求のうち、聞く・聞くのをやめる・キープアライブでないもの（mogomogo/ で始まるもの。送った順）。歩 H を流す側が、持つ
 * @property {(page: Page) => Promise<void>} [addToMenu]
 *   利用者の、メニューの並び（この端末の、クライアントの設定）の終わりに、モゴモゴの項目を足して、読み込み直す（サーバーへは、書かない）。歩 I を流す側が、持つ
 * @property {(page: Page, on: boolean) => Promise<void>} [setLive]
 *   PEOPLE.live（どちらの側のサーバーにも居る、テスト用の利用者）が、モゴモゴを始める・止める。歩 J を流す側が、持つ
 * @property {(page: Page) => Promise<string[]>} [adminRequests]
 *   その文書が開いてから、管理の操作のために送った、モゴモゴの要求の名前（admin/mogomogo/ で始まるもの。送った順）。歩 J を流す側が、持つ
 * @property {import('./walk.settings.fixture.js').SettingsSide} [settings] 利用者ごとの設定の画面の、側ごとの事情。歩 L を流す側が、持つ
 * @property {(page: Page, kind: 'reconnecting' | 'unreachable', on: boolean) => Promise<void>} [trouble]
 *   自分のモゴモゴと、ゆずはらへの聞き耳の、つながりを乱す・戻す（reconnecting は、接続が切れて、つなぎ直せない。unreachable は、生きている知らせが、サーバーに届かない）。歩 M を流す側が、持つ
 * @property {(page: Page, reason: 'moderator' | 'replaced') => Promise<void>} [endSelf] 自分のモゴモゴが、モデレーターに止められる・ほかの端末で始まる。歩 M を流す側が、持つ
 * @property {(page: Page, ms: number) => Promise<void>} [holdStop] 次の「止める」の要求を、その長さ（ミリ秒）長引かせる。歩 M を流す側が、持つ
 * @property {boolean} [marks] アバターの印（モゴモゴ中の人のアバターの、音符）の中身を、控えるか。真なら、場面ごとに「アバターの印」を取り、印の動きを、1 度取る。
 *   省くと、取らない（絵の側で、飾りの箱が在ることだけを数える。プレビューの比べは、こちら: 元のプレビューは、音符の見た目を、比べの外にしている）
 * @typedef {{ channels: Channels, trees: Record<string, string[]> }} Walked 歩の控え。trees は、場面ごとの、支援技術向けの木（人が読むためのもの。比べには、使わない）
 */

/** 歩が使う文言（元の locales から取り込んだものと同じ。どちらの側でも、口の名前は、これ） */
export const NAMES = Object.freeze({
  start: 'モゴモゴする', stop: 'モゴモゴをやめる', prick: 'KT(聞き耳を立てる)', fold: 'kt(聞き耳を畳む)', device: '入力デバイス', stereo: 'L+R(ステレオ)', left: 'L',
  users: ['ゆずはら', 'ぽぽ', 'にゃんこDJ'], page: 'モゴモゴ', options: 'モゴモゴオプション', widget: 'モゴモゴしているユーザー', stopAsModerator: 'モゴモゴを止める',
  reconnectingSpeak: '咳払い中…', reconnectingListen: '耳の角度を変更しています…', unreachable: 'サーバーとの通信が途切れています',
  endedBy: (/** @type {string} */ name) => `${name}さんがモゴモゴを終えました`, stoppedByModerator: 'モデレーターによってモゴモゴが止められました',
  endedReplaced: '他のタブや端末でモゴモゴを始めたため、モゴモゴを終了します',
})

/**
 * ページの中で動く、読む道具（文書の開始時に入れる）。globalThis.iuWalk に置く。
 * @param {{ root: string, dialog: string, spinner?: string, player?: string }} config spinner は、待ちの印のセレクター（こちらの `.mk-loading` のほかに、その側の待ちの印が在れば）。
 *   player は、どのページにも残る面のセレクター
 * @returns {string} スクリプト
 */
export const readerScript = (config) => `(${reader.toString()})(${JSON.stringify(config)})`

/** @param {{ root: string, dialog: string, spinner?: string, player?: string }} config */
function reader(config) {
  /** 待ちの印の箱 */
  const SPINNER = ['.mk-loading', ...(config.spinner === undefined ? [] : [config.spinner])].join(', ')
  /** 絵として読む要素 */
  const PICTURES = 'i, img, svg, div[aria-hidden="true"]'
  const GLYPH = /[\uE000-\uF8FF]/gu
  /** @param {string | null | undefined} text 絵の字（書体の私用の領域）を除いて、空白を詰める */
  const tidy = (text) => (text ?? '').replace(GLYPH, '').replace(/\s+/g, ' ').trim()
  /** @returns {{ host: Element, scope: ParentNode, box: HTMLElement } | null} 区画。scope は、中を探す所。box は、文字を読む要素 */
  const region = () => {
    const host = document.querySelector(config.root)
    if (host === null) return null
    const scope = host.shadowRoot ?? host
    const box = host.shadowRoot === null ? host : host.shadowRoot.firstElementChild
    return box instanceof HTMLElement ? { host, scope, box } : null
  }
  /** @returns {{ host: Element, scope: ParentNode, box: HTMLElement } | null} どのページにも残る面。読み方は、ページの区画と同じ */
  const player = () => {
    const host = config.player === undefined ? null : document.querySelector(config.player)
    if (host === null) return null
    const scope = host.shadowRoot ?? host
    const box = host.shadowRoot === null ? host : host.shadowRoot.firstElementChild
    return box instanceof HTMLElement ? { host, scope, box } : null
  }
  /** @param {Element} element */
  const visible = (element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden'
  /** @param {ParentNode} tree @returns {Element[]} 中の要素の全部（影の木の中も。文書の順） */
  const deep = (tree) => [...tree.querySelectorAll('*')].flatMap((element) => [element, ...(element.shadowRoot === null ? [] : deep(element.shadowRoot))])
  /** @type {string | null} いま見ている、ホストの画面の中の所（利用者の頭の、操作の並び・利用者の小窓）のセレクター。歩 G が、決める */
  let place = null
  /** @returns {Element[]} その所の中の、見えている要素（影の木の中も）。その所が無ければ、空 */
  const placed = () => {
    const found = place === null ? null : find(place)
    return found === null ? [] : deep(found).filter(visible)
  }
  /** @param {string} selector @returns {Element | null} 文書で当たる要素。無ければ、影の木の中で当たる要素（こちらの、設定の折りたたみ） */
  const find = (selector) => document.querySelector(selector) ?? deep(document).find((element) => element.matches(selector)) ?? null
  /** @param {Element} element */
  const roleOf = (element) => {
    const explicit = element.getAttribute('role')
    if (explicit !== null) return explicit
    if (element instanceof HTMLInputElement) return element.type
    if (element instanceof HTMLAnchorElement) return 'link'
    return { li: 'listitem', dialog: 'dialog' }[element.localName] ?? element.localName
  }
  /** @param {Element} element */
  const nameOf = (element) => {
    // 見えている文字（隠してある文は、名前に入れない）
    const labelled = element.getAttribute('aria-label') ?? (element instanceof HTMLInputElement ? element.closest('label')?.textContent : null) ?? (element instanceof HTMLElement ? element.innerText : element.textContent)
    return tidy(labelled !== '' ? labelled : element.getAttribute('title')).slice(0, 60)
  }
  /** @param {Element} element 待ちの印を、自分の中に出しているか（プレビューの MkButton は ti-loader-2 と wait のクラス、本家は wait のクラス、こちらは aria-busy と mk-loading） */
  const waiting = (element) => element.getAttribute('aria-busy') === 'true' || /(^|[\s_-])wait/i.test(element.getAttribute('class') ?? '') || element.querySelector(`.ti-loader-2, ${SPINNER}`) !== null
  /** @param {Element} element */
  const pressed = (element) => (element instanceof HTMLInputElement ? element.checked : element.getAttribute('aria-checked') === 'true')
  /** @param {Element} element */
  const locked = (element) => (element instanceof HTMLButtonElement || element instanceof HTMLInputElement ? element.disabled : false) || element.closest('[aria-disabled="true"]') !== null
  /** @param {Element} element 「役割 名前 [状態]」 */
  const describe = (element) => `${roleOf(element)} ${nameOf(element)}${pressed(element) ? ' [選ばれている]' : ''}${locked(element) ? ' [押せない]' : ''}${waiting(element) ? ' [待ちの印]' : ''}`.trim()
  /** @returns {Element | null} フォーカスのある要素（影の木の中まで） */
  const active = () => {
    let found = document.activeElement
    while (found?.shadowRoot?.activeElement) found = found.shadowRoot.activeElement
    return found === document.body ? null : found
  }
  /** @param {Element} element @param {ParentNode} scope */
  const within = (element, scope) => (scope instanceof ShadowRoot ? element.getRootNode() === scope : scope.contains(element))
  /** @returns {Element[]} 開いている窓 */
  const dialogs = () => {
    const found = region()
    const floating = player()
    return [...new Set([...document.querySelectorAll(config.dialog), ...(found === null ? [] : found.scope.querySelectorAll(config.dialog)), ...(floating === null ? [] : floating.scope.querySelectorAll(config.dialog)),
      ...placed().filter((element) => element.matches(config.dialog))])].filter(visible)
  }
  /** @param {Element} element 文字。無ければ、中の絵の、読み上げの名前 */
  const spoken = (element) => tidy(element instanceof HTMLElement ? element.innerText : element.textContent) || [...element.querySelectorAll('[aria-label]')].map((labelled) => labelled.getAttribute('aria-label')).join(' ')

  /**
   * アバターの印の箱（支援技術から隠した箱で、中が、絵文字の絵を 1 つ持つ印だけ）と、その印。印が、箱の影の木の中に在る側（こちら）は、その中を読む。
   * @param {ParentNode} scope
   * @returns {{ box: Element, items: HTMLElement[] }[]}
   */
  const markBoxes = (scope) => markBoxesAmong([...scope.querySelectorAll('div[aria-hidden="true"]')])
  /** @param {Element[]} elements 探す要素（影の木の中の要素も、渡せる） @returns {{ box: Element, items: HTMLElement[] }[]} */
  const markBoxesAmong = (elements) => elements.filter((element) => element.matches('div[aria-hidden="true"]')).filter(visible).flatMap((box) => {
    const items = [...(box.shadowRoot ?? box).children].flatMap((item) => (item instanceof HTMLElement && item.localName === 'span' && item.querySelector(':scope > img') !== null ? [item] : []))
    return items.length === 0 ? [] : [{ box, items }]
  })
  /** @param {Element} element @returns {boolean} 支援技術から隠した箱の中に在るか（その箱そのものは、数えない。影の木の中からは、木の持ち主へ遡る） */
  const inHiddenBox = (element) => {
    /** @param {Element} found @returns {Element | null} */
    const up = (found) => {
      if (found.parentElement !== null) return found.parentElement
      const tree = found.getRootNode()
      return tree instanceof ShadowRoot ? tree.host : null
    }
    for (let found = up(element); found !== null; found = up(found)) if (found.matches('div[aria-hidden="true"]')) return true
    return false
  }
  /** @param {HTMLElement} item @returns {HTMLImageElement} 印の中の、絵文字の絵 */
  const pictureIn = (item) => /** @type {HTMLImageElement} */ (item.querySelector(':scope > img'))
  /** @param {number} value 小数 2 桁（-0 は、0） */
  const round2 = (value) => Math.round(value * 100) / 100 + 0

  /** @type {string[]} */
  const loadStates = []
  /** @type {string[]} */
  const announced = []
  /** @type {WeakMap<Element, string>} */
  const lastSpoken = new WeakMap()
  /** @type {{ names: string[], states: string[], where: 'page' | 'player' | 'place', staying: Set<Element> } | null} staying は、取り始めたときに、もう開いていた窓 */
  let sampling = null
  let loading = true

  const walk = {
    /** @returns {string[]} 区画に出ている文字（1 行ずつ）。アバターの音符（🎶。数が、時とともに変わる飾り）の行は、除く（絵の側で、飾りの箱として数える） */
    lines: () => (region()?.box.innerText ?? '').split('\n').map(tidy).filter((line) => line !== '' && !/^(🎶\s*)+$/u.test(line)),
    /**
     * @param {ParentNode} [scope]
     * @returns {string[]} 絵。書体の絵（ti-…）、画像（img）、図（svg）、待ちの印、飾りの箱（支援技術から隠した箱）。口の中に在るものは、「@ 口」を添える
     */
    pictures: (scope = region()?.scope) => walk.picturesAmong(scope === undefined ? [] : [...scope.querySelectorAll(PICTURES)]),
    /** @param {Element[]} elements 絵として読む要素 @returns {string[]} 読み方は、pictures と同じ */
    picturesAmong: (elements) => elements.filter(visible).flatMap((element) => {
      const spinner = element.closest(SPINNER)
      // 飾りの箱（支援技術から隠した箱）の中の絵は、数えない（箱を、1 つと数える。本物の音符は、絵文字の絵で、数が、時とともに変わる）。箱の、影の木の中の絵（こちらの、アバターの印）も、同じ
      if (spinner === null && inHiddenBox(element)) return []
      const classes = [...element.classList]
      // 待ちの印は、箱 1 つにつき、1 つ（箱そのものが、絵として読む要素でなければ、中の、初めの絵で数える）
      const what = spinner !== null ? (element === spinner || (!spinner.matches(PICTURES) && element === spinner.querySelector(PICTURES)) ? '待ちの印' : null)
        : element.localName === 'i' ? (classes.includes('ti-loader-2') ? '待ちの印' : classes.find((name) => name.startsWith('ti-')) ?? null)
          : element.localName === 'div' ? '飾りの箱' : element.localName
      if (what === null) return []
      const control = element.closest('button, a[href], label, [role="radio"], [role="checkbox"]')
      return [control === null ? what : `${what} @ ${roleOf(control)} ${nameOf(control)}`.trim()]
    }),
    /**
     * アバターの印。箱 1 つにつき、1 行:「舞う 絵 ×数（1 周の長さ、遅れ、繰り返し、速さの曲線、字の大きさ、絵の大きさ）@ 口」か「止まった 絵 ×数（字の大きさ、絵の大きさ）@ 口」。
     * 取るのは、時とともに変わらない事実だけ（舞う印の、置き場所・傾き・濃さは、時とともに変わるので、取らない。止まった印の置き場所は、見た目の物差しが測る）
     * @param {ParentNode} [scope]
     * @returns {string[]}
     */
    marks: (scope = region()?.scope) => walk.marksOf(scope === undefined ? [] : markBoxes(scope)),
    /** @param {string} selector ホストの画面の中の所（利用者のページの頭・帯・小窓） @returns {string[]} その中（影の木の中も）の、アバターの印。読み方は、marks と同じ。その所が無ければ、空 */
    marksIn: (selector) => {
      const found = document.querySelector(selector)
      return found === null ? [] : walk.marksOf(markBoxesAmong(deep(found)))
    },
    /** @param {{ box: Element, items: HTMLElement[] }[]} boxes 印の箱 @returns {string[]} 箱 1 つにつき、1 行 */
    marksOf: (boxes) => boxes.map(({ box, items }) => {
      const styles = items.map((item) => getComputedStyle(item))
      const moving = styles[0].animationName !== 'none'
      const unique = (/** @type {string[]} */ values) => [...new Set(values)].join('・')
      const drawn = `字 ${unique(styles.map((style) => style.fontSize))}、絵 ${unique(items.map((item) => `${round2(parseFloat(getComputedStyle(pictureIn(item)).width))}x${round2(parseFloat(getComputedStyle(pictureIn(item)).height))}`))}`
      const motion = moving ? `1 周 ${unique(styles.map((style) => style.animationDuration))}、遅れ ${styles.map((style) => style.animationDelay).join('・')}、繰り返し ${unique(styles.map((style) => style.animationIterationCount))}、${unique(styles.map((style) => style.animationTimingFunction))}、` : ''
      const control = box.closest('button, a[href], label, [role="radio"], [role="checkbox"]')
      return `${moving ? '舞う' : '止まった'} ${unique(items.map((item) => new URL(pictureIn(item).src, location.href).pathname.split('/').at(-1) ?? ''))} ×${items.length}（${motion}${drawn}）${control === null ? '' : ` @ ${roleOf(control)} ${nameOf(control)}`}`
    }),
    /** @returns {string[]} どのページにも残る面の、アバターの印 */
    playerMarks: () => {
      const floating = player()
      return floating === null ? [] : walk.marks(floating.scope)
    },
    /**
     * 舞う印の、動きそのもの。初めの印の写しを、同じ箱に置き、決まった値（湧く位置・飛ぶ幅・揺れ・回り・大きさ）を与えて、止め、1 周の中の、決まった時点ごとに、濃さと、変形（行列）を読む。写しは、読んだら、除く。
     * 値を渡す名前（CSS の変数）は、側ごとに違う（元は --mogomogo-…、こちらは --…）ので、両方の名前で渡す。舞う印が無ければ、空
     * @returns {string[]}
     */
    markMotion: () => {
      const found = region()
      const moving = (found === null ? [] : markBoxes(found.scope)).flatMap(({ items }) => items).find((item) => getComputedStyle(item).animationName !== 'none')
      if (moving === undefined) return []
      const copy = /** @type {HTMLElement} */ (moving.cloneNode(true))
      const given = { start: '21cqw', lift: '13.5cqh', x: '1em', sway: '0.3em', rotate: '20deg', size: '1' }
      for (const [name, value] of Object.entries(given)) for (const prefix of ['--', '--mogomogo-']) copy.style.setProperty(`${prefix}${name}`, value)
      copy.style.animationDelay = '0s'
      moving.after(copy)
      try {
        const style = getComputedStyle(copy)
        const [animation] = copy.getAnimations()
        if (animation === undefined) return ['動きを、読めない']
        animation.pause()
        const total = parseFloat(style.animationDuration) * 1000
        const lines = [`湧く位置（左へ 21cqw、持ち上げ 13.5cqh を渡して）: left ${round2(parseFloat(style.left))}px、top ${round2(parseFloat(style.top))}px、margin-left ${round2(parseFloat(style.marginLeft))}px、行の高さ ${style.lineHeight}、影 ${style.filter}`]
        for (const at of [0, 0.075, 0.15, 0.3, 0.425, 0.55, 0.675, 0.8, 0.9, 0.999]) {
          animation.currentTime = total * at
          const matrix = (/^matrix\((.*)\)$/.exec(style.transform)?.[1] ?? '').split(',').map((value) => round2(parseFloat(value)))
          lines.push(`${Math.round(at * 1000) / 10}%（飛ぶ幅 1em、揺れ 0.3em、回り 20deg、大きさ 1 を渡して）: 濃さ ${round2(parseFloat(style.opacity))}、変形 matrix(${matrix.join(', ')})`)
        }
        return lines
      } finally {
        copy.remove()
      }
    },
    /** @param {string | null} selector ホストの画面の中の所（利用者の頭の、操作の並び・利用者の小窓）を、見る所にする。窓と、移り変わりは、その中（影の木の中も）を探す */
    lookAt: (selector) => { place = selector },
    find,
    /** @returns {string[]} 見ている所の、口（ボタンとリンク）に出ている文字（口ごとに 1 行。文字の無い口は、空の行） */
    placeTexts: () => placed().filter((element) => element.matches('button, a[href]')).map((element) => tidy(element instanceof HTMLElement ? element.innerText : element.textContent)),
    /** @returns {string[]} 見ている所の、口（ボタンとリンク）の外に出ている文字（その文字を、じかに持つ要素ごとに 1 行。文書の順） */
    placeLines: () => placed().filter((element) => element.closest('button, a[href]') === null)
      .map((element) => tidy([...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join(''))).filter((line) => line !== ''),
    /** @returns {string[]} 見ている所の、絵 */
    placePictures: () => walk.picturesAmong(placed().filter((element) => element.matches(PICTURES))),
    /**
     * @param {string} name 口の名前 @param {string} text 吹き出しの文
     * @returns {string[]} その口に、マウスを乗せているときの、吹き出しの出し方。口の title 属性（ブラウザーが出す吹き出し）と、見ている所の外に出た、その文の箱（ホストの吹き出し）
     */
    hintOf: (name, text) => {
      const inPlace = placed()
      const title = tidy(inPlace.find((element) => element.matches('button, a[href]') && nameOf(element) === name)?.getAttribute('title'))
      const boxes = deep(document).filter(visible).filter((element) => !inPlace.includes(element) && element.children.length === 0 && tidy(element.textContent) === text)
      return [...(title === '' ? [] : [`title 属性: ${title}`]), ...boxes.map((box) => `文書に出た箱: ${tidy(box.textContent)}`)]
    },
    /** @returns {{ text: string, inside: boolean }} フォーカスのある口と、それが、見ている所の中か */
    placeFocus: () => {
      const element = active()
      return element === null ? { text: 'body', inside: false } : { text: describe(element), inside: placed().includes(element) }
    },
    /** @returns {{ text: string, inside: boolean, inPlayer: boolean }} フォーカスのある口。どこにも無ければ body。inPlayer は、どのページにも残る面の中か */
    focus: () => {
      const found = region()
      const floating = player()
      const element = active()
      if (element === null) return { text: 'body', inside: false, inPlayer: false }
      const inside = found !== null && (within(element, found.scope) || found.box.contains(element))
      const inPlayer = floating !== null && (within(element, floating.scope) || floating.box.contains(element))
      return { text: inside ? describe(element) : `（ページの外）${describe(element)}`, inside, inPlayer }
    },
    /** @returns {string[]} どのページにも残る面に出ている文字（1 行ずつ）。面が無いか、消えていれば、空 */
    playerLines: () => {
      const floating = player()
      return floating === null || [...floating.scope.querySelectorAll('*')].every((element) => !visible(element)) ? [] : floating.box.innerText.split('\n').map(tidy).filter((line) => line !== '')
    },
    /** @returns {string[]} どのページにも残る面の、絵 */
    playerPictures: () => {
      const floating = player()
      return floating === null ? [] : walk.pictures(floating.scope)
    },
    /** @returns {string} 選ばれている選択肢（ラジオボタンと、その役割の口）の名前 */
    chosen: () => [...(region()?.scope.querySelectorAll('input[type="radio"], [role="radio"], [role="checkbox"]') ?? [])].filter(visible).filter(pressed).map(nameOf).join('・'),
    /** @returns {string[]} 開いている窓の文字（1 行ずつ） */
    dialogLines: () => dialogs().flatMap((dialog) => (dialog instanceof HTMLElement ? dialog.innerText : '').split('\n').map(tidy).filter((line) => line !== '')),
    dialogPictures: () => dialogs().flatMap((dialog) => walk.pictures(dialog)),
    dialogCount: () => dialogs().length,
    /** @param {string[]} names 見張る口の名前。押したあとの、移り変わりを、取り始める @param {'page' | 'player' | 'place'} [where] 口を探す所。省くと、ページの区画。place は、lookAt で決めた所 */
    startSampling: (names, where = 'page') => {
      // 押す前から開いている窓（歩 H の、ウィジェットの引き出し。元の側では、窓の作り）は、押したあとの移り変わりの窓に、数えない
      sampling = { names, states: [], where, staying: new Set(dialogs()) }
      look()
    },
    /** @returns {string[]} 取った移り変わり（続けて同じものは、1 つ） */
    stopSampling: () => {
      look()
      const states = sampling?.states ?? []
      sampling = null
      return settled(states)
    },
    stopLoading: () => {
      look()
      loading = false
      return settled(loadStates)
    },
    /** @returns {string[]} 読み上げへの知らせ（生きた区画に出た文。出た順） */
    announcements: () => announced,
  }

  /**
   * 移り変わりの取り方。DOM が変わるたび（MutationObserver）と、描くたび（requestAnimationFrame）に、いまの相を見る。
   * 相は、次の仕事（タスク）まで続いたものだけを数える（1 つの仕事の中で、描き直しの途中にだけ在った様子は、画面に出ないので、数えない）。
   * 時間の長さでは、切らない（機械が重いと、描く間隔が延びて、短い相が、見えたり見えなかったりする。それで、数が変わらないように）
   * @type {WeakMap<string[], string>} 並びごとの、いま見えている相（まだ、数えていないものも）
   */
  const current = new WeakMap()
  const confirming = new MessageChannel()
  /** @type {(() => void)[]} 次の仕事で、確かめるもの */
  let pending = []
  confirming.port1.onmessage = () => {
    const confirmed = pending
    pending = []
    look()
    for (const confirm of confirmed) confirm()
  }
  /** @param {string[]} into @param {string} state 続けて同じ相は、1 つ */
  const push = (into, state) => {
    if (current.get(into) === state) return
    current.set(into, state)
    if (pending.length === 0) confirming.port2.postMessage(null)
    pending.push(() => { settled(into) })
  }
  /** @param {string[]} into @returns {string[]} いま見えている相を、数に入れる */
  function settled(into) {
    const state = current.get(into)
    if (state !== undefined && into.at(-1) !== state) into.push(state)
    return into
  }
  /** @type {WeakSet<Node>} もう見張っている根 */
  const observed = new WeakSet()
  const observer = new MutationObserver(() => { look() })
  /** @param {Node | undefined} root */
  const observe = (root) => {
    if (root === undefined || observed.has(root)) return
    observed.add(root)
    observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true })
  }
  function look() {
    const found = region()
    observe(document)
    observe(found?.scope)
    if (loading && found !== null) {
      const marks = walk.pictures().filter((picture) => picture === '待ちの印').length
      // 文字そのものは、場面の控えが持つ。ここは、待ちの印の数と、文字が出ているかだけ
      push(loadStates, `待ちの印 ${marks}、文字は${walk.lines().length === 0 ? '、まだ無い' : '、出ている'}`)
    }
    const sampled = sampling === null || sampling.where === 'place' ? null : sampling.where === 'player' ? player() : found
    observe(sampled?.scope)
    // 面の歩では、面が消えたあと（区画が無い）も、取り続ける（口が、1 つも無い相になる）。ホストの画面の中の所も、同じ（口が消えたら、口が、1 つも無い相）
    if (sampling !== null && (sampled !== null || sampling.where !== 'page')) {
      const { names } = sampling
      const scope = sampled?.scope ?? document.createDocumentFragment()
      if (sampling.where === 'place') for (const element of placed()) observe(element.shadowRoot ?? undefined)
      const controls = (sampling.where === 'place' ? placed().filter((element) => element.localName === 'button') : [...scope.querySelectorAll('button')].filter(visible)).filter((button) => names.includes(nameOf(button))).map(describe)
      const options = [...scope.querySelectorAll('input[type="radio"], [role="radio"], [role="checkbox"]')].filter(visible)
      const { staying } = sampling
      const shown = dialogs().filter((dialog) => !staying.has(dialog)).map((dialog) => `窓: ${spoken(dialog)}`)
      push(sampling.states, [...controls, ...(options.some(locked) ? ['選択肢: 押せない'] : []), ...shown].join(' | '))
    }
    // 読み上げへの知らせ（生きた区画の文字が、変わったとき）
    const LIVE = '[aria-live], [role="status"], [role="alert"]'
    for (const live of [...document.querySelectorAll(LIVE), ...(found?.scope.querySelectorAll(LIVE) ?? []), ...(player()?.scope.querySelectorAll(LIVE) ?? [])]) {
      const text = spoken(live)
      if (text !== (lastSpoken.get(live) ?? '')) {
        lastSpoken.set(live, text)
        if (text !== '') announced.push(text)
      }
    }
  }
  const tick = () => {
    look()
    requestAnimationFrame(tick)
  }
  tick()
  Reflect.set(globalThis, 'iuWalk', walk)
}

/**
 * だれかが始めた・止めたが、一覧に届くまで、待つ長さ。プレビューのページは、流れてくる更新に繋がない（shims/store.ts に realtimeMode が無く、ページが先に initMogomogo を呼ぶ）ので、
 * 一覧は、60 秒ごとの読み直し（utility/mogomogo/index.ts の USERS_REFRESH_INTERVAL）で変わる
 */
const LIST_ARRIVES_WITHIN_MS = 75_000

/** @param {number} ms */
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) })

/**
 * 条件が成り立つまで待つ。
 * @param {() => Promise<boolean>} check
 * @param {string} what 待っているもの（成り立たなかったときの文）
 * @param {number} [withinMs] 待つ長さ。省くと 10 秒
 */
async function until(check, what, withinMs = 10_000) {
  const limit = Date.now() + withinMs
  while (!(await check())) {
    if (Date.now() > limit) throw new Error(`待っても、成り立たなかった: ${what}`)
    await sleep(50)
  }
}

/**
 * 機器の一覧に、既定の機器のほかの機器が出るまで、待つ（元の画面は、折りたたみを開いたときに、マイクの許しを求めてから、機器の名前を取る。開いた直後は、既定の機器だけ）。
 * 機器が、ほかに 1 つも無い側は、待ち切って、次へ
 * @param {import('playwright-core').Locator} options 選択肢の全部
 */
const devicesListed = (options) => until(async () => (await options.count()) > 1, '機器の一覧に、機器が出る', 5_000).catch(() => {})

/**
 * 機器の一覧の探し方（側が渡さなければ、名前の付いた radiogroup と、その中の radio）。
 * @param {Side} side
 * @param {import('playwright-core').Locator} root
 * @returns {ReturnType<NonNullable<Side['devices']>>}
 */
function devicesOf(side, root) {
  if (side.devices !== undefined) return side.devices(root)
  const list = root.getByRole('radiogroup', { name: NAMES.device })
  return { list, options: list.getByRole('radio'), chosen: list.getByRole('radio', { checked: true }) }
}

/** 書体の絵の字（私用の領域）。名前に混ざるので、除く */
const GLYPH = /[\uE000-\uF8FF]/gu
/** @param {string} text */
const tidy = (text) => text.replace(GLYPH, '').replace(/\s+/g, ' ').trim()

/**
 * 支援技術向けの木から、口（文字でない節）を、「役割 名前 [状態]」の並びにする。
 * @param {string} snapshot Playwright の ariaSnapshot
 * @returns {string[]}
 */
export function controlsOf(snapshot) {
  return snapshot.split('\n').flatMap((line) => {
    const found = /^\s*- ([\w-]+)(?: "((?:[^"\\]|\\.)*)")?((?: \[[^\]]*\])*)/.exec(line)
    if (found === null || found[1] === 'text') return []
    return [`${found[1]} ${tidy((found[2] ?? '').replace(/\\(.)/g, '$1'))}${found[3] ?? ''}`.trim()]
  })
}

/**
 * @param {Page} page
 * @param {Side} side
 * @returns {{ root: import('playwright-core').Locator, evaluate: <T>(name: string, ...args: unknown[]) => Promise<T>, scene: (name: string, into: Walked) => Promise<void>, focus: () => Promise<string>, settle: (staying?: number) => Promise<void>, button: (name: string | RegExp) => import('playwright-core').Locator, rowButton: (user: string, name: string) => import('playwright-core').Locator }}
 */
function tools(page, side) {
  const root = page.locator(side.root)
  /** @template T @param {string} name @param {unknown[]} args @returns {Promise<T>} */
  const evaluate = (name, ...args) => page.evaluate(([method, given]) => Reflect.get(globalThis, 'iuWalk')[method](...given), /** @type {[string, unknown[]]} */ ([name, args]))
  return {
    root,
    evaluate,
    /** 場面を控える。開いている窓が、消えてから */
    scene: async (name, into) => {
      await until(async () => (await evaluate('dialogCount')) === 0, `${name}: 窓が消える`)
      await side.settled?.(page)
      const snapshot = await root.ariaSnapshot()
      into.trees[name] = snapshot.split('\n').map((line) => line.replace(GLYPH, ''))
      into.channels[`${name}／文字`] = await evaluate('lines')
      into.channels[`${name}／口`] = controlsOf(snapshot)
      into.channels[`${name}／絵`] = await evaluate('pictures')
      if (side.marks === true) into.channels[`${name}／アバターの印`] = await evaluate('marks')
      into.channels[`${name}／ページの外`] = side.outside === undefined ? outsideOf(await page.locator('body').ariaSnapshot()) : await side.outside(page)
    },
    focus: async () => (await evaluate('focus')).text,
    /**
     * 押したあとの移り変わりが、落ち着くまで。初めに、決まった長さを待つ（元は、読み上げへの知らせを、0.5 秒おいて書き、次の知らせが来ると、前のものを捨てる: utility/mogomogo/announce.ts。
     * 急いで次を押すと、知らせが、出ないまま消える）。そのあと、開いた窓（こちらの、待ちの窓と、済んだ印の窓。1 秒で閉じる）が、消えて、少し経っても、出ていないことを確かめる
     * （機械が重いと、窓が閉じるのが遅れるので、長さだけでは、決めない）。staying は、押す前から開いていて、開いたままの窓の数（歩 H の、ウィジェットの引き出し。省くと 0）
     */
    settle: async (staying = 0) => {
      await sleep(1_400)
      while ((await evaluate('dialogCount')) !== staying) {
        await until(async () => (await evaluate('dialogCount')) === staying, '押したあとの窓が消える')
        await sleep(300)
      }
    },
    button: (name) => root.getByRole('button', { name, exact: true }),
    rowButton: (user, name) => root.getByText(user, { exact: true }).locator('xpath=ancestor::*[.//button][1]').getByRole('button', { name, exact: true }),
  }
}

/**
 * 文書の木から、ページの区画と、枠（頭と、主な区画）と、読み上げへの知らせの箱を除いた残り（浮いた区画など）。
 * @param {string} snapshot body の ariaSnapshot
 * @returns {string[]} 「役割 名前」（字下げは、そのまま）
 */
function outsideOf(snapshot) {
  /** @type {string[]} */
  const kept = []
  let keeping = false
  for (const line of snapshot.split('\n')) {
    if (!line.startsWith(' ')) keeping = !/^- (banner|main|alert|status|text|generic)\b/.test(line)
    if (keeping && !/^\s*- \/url:/.test(line)) kept.push(tidy(line.replace(/^(\s*)- /, '$1')).replace(/:$/, ''))
  }
  return kept
}

/**
 * 歩 A: 場面（止まっている → 機器の一覧を開いた → 配信中 → だれかが始めた → 0 件）と、押したあとの待ちの出し方（マウス）。
 * @param {Page} page 開いて、読み込みが済んだページ
 * @param {Side} side
 * @param {(name: string) => Promise<void>} [shot] 場面ごとに呼ぶ（画像を撮る）
 * @returns {Promise<Walked>}
 */
export async function walkScenes(page, side, shot = async () => {}) {
  const { evaluate, scene, settle, button, rowButton, root } = tools(page, side)
  /** @type {Walked} */
  const walked = { channels: {}, trees: {} }
  const { channels } = walked
  // 出なかったときは、そのとき出ていた行と、場所を、誤りの文に添える（わけを、落ちた回で掴むため。待つ時間は、延ばさない）
  await button(NAMES.start).waitFor().catch(async (/** @type {Error} */ error) => {
    throw new Error(`${error.message} / 出ていた行: ${JSON.stringify(await evaluate('lines').catch((/** @type {unknown} */ e) => String(e))).slice(0, 800)} / ページの文字: ${JSON.stringify(await page.locator('body').innerText().catch((/** @type {unknown} */ e) => String(e))).slice(0, 800)} / 場所: ${page.url()}`)
  })
  await until(async () => (await evaluate('lines')).includes(NAMES.users[0]), 'モゴモゴ中の人が出る')
  channels['読み込み／移り変わり'] = await evaluate('stopLoading')
  await scene('止まっている', walked)
  if (side.marks === true) channels['印の動き／決まった値を渡したときの、濃さと変形'] = await evaluate('markMotion')
  await shot('idle')

  const folder = root.getByRole('button', { name: new RegExp(`^${NAMES.device}`) })
  await folder.click()
  const devices = devicesOf(side, root)
  await devices.list.waitFor()
  await devicesListed(devices.options)
  await scene('機器の一覧を開いた', walked)
  await shot('devices')
  await folder.click()

  /**
   * 口を押して、移り変わりを控える。
   * @param {string} name 控えの名前
   * @param {import('playwright-core').Locator} pressed 押す口
   * @param {import('playwright-core').Locator} next 済んだら出る口
   * @param {string[]} watched 見張る口の名前
   */
  const press = async (name, pressed, next, watched) => {
    await evaluate('startSampling', watched)
    if (side.press === undefined) await pressed.click()
    else await side.press(page, pressed)
    await next.waitFor()
    await settle()
    channels[`待ち／${name}`] = await evaluate('stopSampling')
  }
  await press('始める', button(NAMES.start), button(NAMES.stop), [NAMES.start, NAMES.stop])
  await side.setListeners(page, 3)
  await until(async () => (await evaluate('lines')).some((/** @type {string} */ line) => /(^|\D)3(\D|$)/.test(line)), '聞いている人数が 3 になる')
  await press('聞く', rowButton(NAMES.users[0], NAMES.prick), rowButton(NAMES.users[0], NAMES.fold), [NAMES.prick, NAMES.fold])
  await scene('配信中', walked)
  await shot('live')
  await press('聞くのをやめる', rowButton(NAMES.users[0], NAMES.fold), rowButton(NAMES.users[0], NAMES.prick), [NAMES.prick, NAMES.fold])
  await press('止める', button(NAMES.stop), button(NAMES.start), [NAMES.start, NAMES.stop])

  await side.setBroadcasting(page, NAMES.users[2], true)
  await until(async () => (await evaluate('lines')).includes(NAMES.users[2]), 'だれかが始めたことが届く', LIST_ARRIVES_WITHIN_MS)
  await scene('だれかが始めた', walked)
  await shot('joined')
  for (const user of NAMES.users) await side.setBroadcasting(page, user, false)
  await until(async () => {
    const shown = /** @type {string[]} */ (await evaluate('lines'))
    return NAMES.users.every((user) => !shown.includes(user))
  }, 'だれも、いなくなる', LIST_ARRIVES_WITHIN_MS)
  await scene('0 件', walked)
  await shot('empty')
  channels['読み上げへの知らせ／歩の全部'] = await evaluate('announcements')
  return walked
}

/**
 * 歩 B: キーボード。Tab の止まる所と、キーを押したあとのフォーカス。どの歩も、初めに、フォーカスを、決まった口へ置く（前の歩で、フォーカスを失っても、次の歩を流せるように）。
 * @param {Page} page 開いて、読み込みが済んだページ
 * @param {Side} side
 * @returns {Promise<Walked>}
 */
export async function walkKeyboard(page, side) {
  const { evaluate, focus, settle, button, rowButton, root } = tools(page, side)
  /** @type {Walked} */
  const walked = { channels: {}, trees: {} }
  await button(NAMES.start).waitFor()
  await until(async () => (await evaluate('lines')).includes(NAMES.users[0]), 'モゴモゴ中の人が出る')

  // Tab の止まる所（区画の中だけ）
  /** @type {string[]} */
  const stops = []
  let entered = false
  for (let pressed = 0; pressed < 60; pressed += 1) {
    await page.keyboard.press('Tab')
    const found = /** @type {{ text: string, inside: boolean }} */ (await evaluate('focus'))
    if (found.inside) {
      entered = true
      stops.push(found.text)
    } else if (entered) break
  }
  walked.channels['キーボード／Tab の止まる所'] = stops

  /** @type {string[]} */
  const steps = []
  /**
   * @param {string} label 歩の名前
   * @param {import('playwright-core').Locator} from 初めにフォーカスを置く口
   * @param {string} key 押すキー
   * @param {{ next?: import('playwright-core').Locator, chosen?: boolean }} [after] next は、済んだら出る口。chosen が真なら、選ばれている選択肢も控える
   */
  const step = async (label, from, key, { next, chosen = false } = {}) => {
    await from.focus()
    await page.keyboard.press(key)
    if (next !== undefined) await next.waitFor()
    await settle()
    steps.push(`${label}: ${await focus()}${chosen ? `（選ばれている: ${await evaluate('chosen')}）` : ''}`)
  }
  const folder = root.getByRole('button', { name: new RegExp(`^${NAMES.device}`) })
  const devices = devicesOf(side, root)
  await step('機器の見出しで Enter', folder, 'Enter', { next: devices.list })
  await devicesListed(devices.options)
  await step('機器の見出しから Tab', folder, 'Tab')
  await step('機器の、選ばれている口で ↓', devices.chosen, 'ArrowDown', { chosen: true })
  await folder.click()
  const channelOption = side.channelOption ?? ((/** @type {import('playwright-core').Locator} */ within, /** @type {string} */ name) => within.getByRole('radio', { name, exact: true }))
  await step('チャンネルの、選ばれている口で ←', channelOption(root, NAMES.stereo), 'ArrowLeft', { chosen: true })
  await step('チャンネルの、先頭の口で Space', channelOption(root, NAMES.left), 'Space', { chosen: true })
  await step('始める口で Enter', button(NAMES.start), 'Enter', { next: button(NAMES.stop) })
  await step('止める口で Space', button(NAMES.stop), 'Space', { next: button(NAMES.start) })
  await step('聞く口で Enter', rowButton(NAMES.users[0], NAMES.prick), 'Enter', { next: rowButton(NAMES.users[0], NAMES.fold) })
  await step('聞くのをやめる口で Enter', rowButton(NAMES.users[0], NAMES.fold), 'Enter', { next: rowButton(NAMES.users[0], NAMES.prick) })
  walked.channels['キーボード／押したあとのフォーカス'] = steps
  return walked
}

/**
 * 歩 C: 誤り（マイクが許可されない）。窓の文字・口・絵と、フォーカス（開いたとき、閉じたあと）、もう 1 度押せば通ること。
 * @param {Page} page 開いて、読み込みが済んだページ
 * @param {Side} side
 * @param {(name: string) => Promise<void>} [shot]
 * @returns {Promise<Walked>}
 */
export async function walkFailure(page, side, shot = async () => {}) {
  const { evaluate, focus, settle, button } = tools(page, side)
  /** @type {Walked} */
  const walked = { channels: {}, trees: {} }
  const { channels } = walked
  await button(NAMES.start).waitFor()
  await side.denyMicrophone(page, true)
  await button(NAMES.start).focus()
  await page.keyboard.press('Enter')
  await until(async () => (await evaluate('dialogCount')) === 1, '誤りの窓が出る')
  await sleep(300)
  const dialog = page.locator(side.dialog)
  const snapshot = await dialog.ariaSnapshot()
  walked.trees['誤り'] = snapshot.split('\n').map((line) => line.replace(GLYPH, ''))
  channels['誤り／窓の文字'] = await evaluate('dialogLines')
  channels['誤り／窓の口'] = controlsOf(snapshot)
  channels['誤り／窓の絵'] = await evaluate('dialogPictures')
  await shot('failure')
  const opened = `窓が開いたとき: ${await focus()}`
  await page.keyboard.press('Escape')
  // 閉じる側は、閉じ終わるまで待つ（本家の窓は、消える動きに 0.2 秒かけてから、片づく。機械が重いと、決まった長さでは、足りない）。閉じない側は、待ち切って、次へ
  await until(async () => (await evaluate('dialogCount')) === 0, 'Esc で、誤りの窓が閉じる', 2_000).catch(() => {})
  let escaped = (await evaluate('dialogCount')) === 0
  // 消える途中の窓の口は、押せない（機械が重いと、Esc で閉じ始めた窓が、まだ在る）。押せないまま消えたら、Esc で閉じた、と数える。消えなければ、次の待ちで落ちる
  if (!escaped) escaped = await dialog.getByRole('button').last().click({ timeout: 5_000 }).then(() => false, () => true)
  await until(async () => (await evaluate('dialogCount')) === 0, '誤りの窓が閉じる')
  await sleep(300)
  const closed = `閉じたあと: ${await focus()}`
  await side.denyMicrophone(page, false)
  await button(NAMES.start).click()
  const passed = await button(NAMES.stop).waitFor({ timeout: 5_000 }).then(() => true, () => false)
  await settle()
  channels['誤り／フォーカスと、やり直し'] = [opened, `Esc で: ${escaped ? '閉じる' : '閉じない'}`, closed, `もう 1 度押すと: ${passed ? '始まる' : '始まらない'}`]
  return walked
}

/**
 * 歩 D: 開いたまま、何も押さない場面（サーバーで無効・聞くだけ・使えない）。
 * @param {Page} page その場面になるように開いたページ
 * @param {Side} side
 * @param {{ name: string, shown: string, shot?: string }} scene name は、控えの場面の名前。shown は、出るはずの文（読み込みが済んだことを、これで見る）。shot は、画像の名前
 * @param {(name: string) => Promise<void>} [shot]
 * @returns {Promise<Walked>}
 */
export async function walkStill(page, side, { name, shown, shot: shotName }, shot = async () => {}) {
  const { evaluate, scene } = tools(page, side)
  /** @type {Walked} */
  const walked = { channels: {}, trees: {} }
  // 成り立たなかったときは、そのとき出ていた行と、場所を、誤りの文に添える（まれに落ちる。わけを、次に落ちた回で掴むため）
  await until(async () => (await evaluate('lines')).includes(shown), `${name}の知らせが出る`).catch(async (/** @type {Error} */ error) => {
    throw new Error(`${error.message} / 出ていた行: ${JSON.stringify(await evaluate('lines').catch((/** @type {unknown} */ e) => String(e))).slice(0, 1500)} / 場所: ${page.url()}`)
  })
  await sleep(300)
  await scene(name, walked)
  if (shotName !== undefined) await shot(shotName)
  return walked
}

/**
 * 歩 F: 動きの設定（本家の「アニメーション」）を切った画面の、アバターの印。止まっている（モゴモゴ中の人の一覧）→ 配信中（自分の絵と、どのページにも残る面の中の、自分の絵）。
 * 控えるのは、アバターの印だけ（文字・口・絵は、動きの設定で変わらない分を、ほかの歩が取っている）。置き場所と寸法は、場面ごとに、見た目の物差しが測る。
 * @param {Page} page 動きの設定を切って開いて、読み込みが済んだページ
 * @param {Side} side marks が真の側
 * @param {(name: string, root?: string) => Promise<void>} [shot] 場面ごとに呼ぶ（画像を撮る。root は、測る区画。省くと、ページの区画）
 * @returns {Promise<Walked>}
 */
export async function walkMotionless(page, side, shot = async () => {}) {
  const { evaluate, settle, button } = tools(page, side)
  /** @type {Walked} */
  const walked = { channels: {}, trees: {} }
  const { channels } = walked
  await button(NAMES.start).waitFor()
  await until(async () => (await evaluate('lines')).includes(NAMES.users[0]), 'モゴモゴ中の人が出る')
  await side.settled?.(page)
  channels['動きを切った・止まっている／アバターの印'] = await evaluate('marks')
  await shot('idle-still')
  const start = button(NAMES.start)
  if (side.press === undefined) await start.click()
  else await side.press(page, start)
  await button(NAMES.stop).waitFor()
  await settle()
  await side.settled?.(page)
  channels['動きを切った・配信中／アバターの印'] = await evaluate('marks')
  await shot('live-still')
  if (side.player !== undefined) {
    await until(async () => (await evaluate('playerLines')).length > 0, '面が出る')
    channels['動きを切った・面／アバターの印'] = await evaluate('playerMarks')
    await shot('player-still', side.player)
  }
  return walked
}

/**
 * 口を、マウスで押す（どちらの側も、同じ押し方）。どのページにも残る面（元の、浮いたプレイヤー）が、画面の下に重なるので、口を、画面のまん中へ寄せてから押す。
 * それでも、口のまん中が、ほかのものの下なら、控えて、口へ、じかに click を送る。
 * @param {string[]} covered マウスで押せなかった口（まん中が、ほかのものの下に在った）を、足していく先
 * @returns {NonNullable<Side['press']>}
 */
export const pressing = (covered) => async (_page, target) => {
  await target.evaluate((element) => { element.scrollIntoView({ block: 'center' }) })
  const above = await target.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    const [x, y] = [rect.x + rect.width / 2, rect.y + rect.height / 2]
    /** @type {Element | null} まん中に在る、いちばん上の要素（影の木の中まで） */
    let hit = document.elementFromPoint(x, y)
    for (let inner = hit?.shadowRoot?.elementFromPoint(x, y) ?? null; inner !== null && inner !== hit; inner = hit?.shadowRoot?.elementFromPoint(x, y) ?? null) hit = inner
    // 押す口が、影の木の中に在るとき、文書から見える「いちばん上」は、その木の持ち主。持ち主が、口の祖先なら、口は、上に出ている
    for (let holder = /** @type {Node | null} */ (element); holder !== null; holder = holder.parentNode ?? (holder instanceof ShadowRoot ? holder.host : null)) if (holder === hit) return null
    if (hit === null || element.contains(hit)) return null
    const holder = hit.closest('[role="region"], [aria-label]') ?? hit
    return `${holder.getAttribute('role') ?? holder.localName} ${holder.getAttribute('aria-label') ?? ''}`.trim()
  })
  if (above === null) return target.click()
  covered.push(`button ${tidy((await target.getAttribute('aria-label')) ?? await target.innerText())}（上に: ${above}）`)
  return target.dispatchEvent('click')
}

/** 面の歩で、移る先の、ほかのページ（どちらの側にも在る、本家のページ。開いても、サーバーに、何も書かない） */
const ELSEWHERE = '/announcements'

/**
 * 歩 E: どのページにも残る面（元の、浮いたプレイヤー）。配信中で、だれかを聞いている所の、面の文字・口・絵と、Tab の止まる所、音量のつまみ（キーボード）、
 * ほかのページへ移っても残ること、面の口で、聞くのをやめる・止める（押したあとの待ちの出し方と、読み上げへの知らせ）、ページへ戻ったときの、ページの口。
 * @param {Page} page 開いて、読み込みが済んだページ
 * @param {Side} side player を持つ側
 * @param {(name: string, root?: string) => Promise<void>} [shot] 場面ごとに呼ぶ（画像を撮る。root は、測る区画。省くと、ページの区画）
 * @returns {Promise<Walked>}
 */
export async function walkPlayer(page, side, shot = async () => {}) {
  if (side.player === undefined) throw new Error('面の歩は、player を持つ側でだけ、流せます')
  const { evaluate, focus, settle, button, rowButton } = tools(page, side)
  /** @type {Walked} */
  const walked = { channels: {}, trees: {} }
  const { channels } = walked
  const player = page.locator(side.player)
  /** @param {import('playwright-core').Locator} target */
  const press = (target) => (side.press === undefined ? target.click() : side.press(page, target))
  /** @returns {Promise<string[]>} 面の口（面が、消えていれば、空） */
  const controls = async () => ((await evaluate('playerLines')).length === 0 ? [] : controlsOf(await player.ariaSnapshot()))
  await button(NAMES.start).waitFor()
  await until(async () => (await evaluate('lines')).includes(NAMES.users[0]), 'モゴモゴ中の人が出る')
  await press(button(NAMES.start))
  await button(NAMES.stop).waitFor()
  // 読み上げへの知らせが、出るまで（次を、急いで押すと、前の知らせは、出ないまま消える）
  await settle()
  await side.setListeners(page, 3)
  await until(async () => (await evaluate('playerLines')).some((/** @type {string} */ line) => /(^|\D)3(\D|$)/.test(line)), '面の、聞いている人数が 3 になる')
  await press(rowButton(NAMES.users[0], NAMES.prick))
  await rowButton(NAMES.users[0], NAMES.fold).waitFor()
  const slider = player.getByRole('slider')
  await until(async () => (await slider.count()) === 1, '面に、音量のつまみが出る（繋がった）')
  await settle()

  // 場面: 配信中で、聞いている
  await side.settled?.(page)
  await page.waitForFunction((selector) => {
    const host = document.querySelector(selector)
    return host !== null && [...(host.shadowRoot ?? host).querySelectorAll('img')].every((image) => image.complete && image.naturalWidth > 0)
  }, side.player, { timeout: 15_000 })
  const snapshot = await player.ariaSnapshot()
  walked.trees['面'] = snapshot.split('\n').map((line) => line.replace(GLYPH, ''))
  channels['面／文字'] = await evaluate('playerLines')
  channels['面／口'] = controlsOf(snapshot)
  channels['面／絵'] = await evaluate('playerPictures')
  if (side.marks === true) channels['面／アバターの印'] = await evaluate('playerMarks')
  await shot('player', side.player)

  // Tab の止まる所（面の中だけ）。ページの区画の、終わりの口から、Tab を送る
  await rowButton(NAMES.users[1], NAMES.prick).focus()
  /** @type {string[]} */
  const stops = []
  for (let pressed = 0; pressed < 120; pressed += 1) {
    await page.keyboard.press('Tab')
    const found = /** @type {{ text: string, inPlayer: boolean }} */ (await evaluate('focus'))
    if (found.inPlayer) stops.push(found.text)
    else if (stops.length > 0) break
  }
  channels['面／Tab の止まる所'] = stops

  // 音量のつまみ（キーボード）。値と、値の読み上げ、フォーカス、窓
  /** @type {string[]} */
  const moved = []
  /** @param {string} label */
  const note = async (label) => {
    await sleep(300)
    moved.push(`${label}: ${await slider.inputValue()}（${await slider.getAttribute('aria-valuetext')}）、フォーカスは ${await focus()}、窓は ${await evaluate('dialogCount')}`)
  }
  await slider.focus()
  await note('初め')
  for (let pressed = 0; pressed < 5; pressed += 1) await page.keyboard.press('ArrowLeft')
  await note('← を 5 回')
  await page.keyboard.press('Home')
  await note('Home')
  await page.keyboard.press('End')
  await note('End')
  channels['面／音量のつまみ'] = moved

  // ほかのページへ移る（クライアントの中で）。幅の狭い画面では、ナビゲーションは、下の帯の口で開く、引き出しの中
  await page.evaluate(() => { Reflect.set(globalThis, 'iuStayed', true) })
  const link = page.locator(`a[href="${ELSEWHERE}"]`)
  if (!(await link.first().isVisible())) await page.locator('button:has(i.ti-menu-2)').first().click()
  await link.locator('visible=true').first().click()
  await until(async () => new URL(page.url()).pathname === ELSEWHERE, 'ほかのページへ移る')
  await sleep(1_000)
  channels['ほかのページへ移ったあと／面の口'] = await controls()
  channels['ほかのページへ移ったあと／文書'] = [`場所は ${new URL(page.url()).pathname}`, `文書は、読み込み直されて${(await page.evaluate(() => Reflect.get(globalThis, 'iuStayed'))) === true ? 'いない' : 'いる'}`]

  // 面の口で、聞くのをやめる・止める（ほかのページの上で）
  /** @param {string} name 控えの名前 @param {string} pressed 押す口の名前 @param {() => Promise<boolean>} gone 済んだら、成り立つこと */
  const pressInPlayer = async (name, pressed, gone) => {
    await evaluate('startSampling', [NAMES.stop, NAMES.fold], 'player')
    await player.getByRole('button', { name: pressed, exact: true }).click()
    await until(gone, `${name}: 面が、替わる`)
    await settle()
    channels[`待ち／面で、${name}`] = await evaluate('stopSampling')
    channels[`面で、${name}あと／面の口`] = await controls()
  }
  await pressInPlayer('聞くのをやめる', NAMES.fold, async () => (await slider.count()) === 0)
  await pressInPlayer('止める', NAMES.stop, async () => (await evaluate('playerLines')).length === 0)

  // ページへ戻る（ブラウザーの「戻る」）。ページの口は、止まっている・聞いていない
  await page.goBack()
  const back = await button(NAMES.start).waitFor({ timeout: 10_000 }).then(() => true, () => false)
  const again = back && await rowButton(NAMES.users[0], NAMES.prick).waitFor({ timeout: 10_000 }).then(() => true, () => false)
  channels['ページへ戻ったあと／口'] = [`button ${NAMES.start}: ${back ? '在る' : '無い'}`, `button ${NAMES.prick}（${NAMES.users[0]}）: ${again ? '在る' : '無い'}`]
  channels['読み上げへの知らせ／面の歩'] = await evaluate('announcements')
  return walked
}

/**
 * 歩 M: 途中の知らせ。配信中で、だれかを聞いている所で、つながりが乱れる（面の行の下の行）と、自分で止めたのではない終わり（トーストと、読み上げ）。
 * 始める・聞くときに、通知の設定の置き場へ送る要求と、出し続ける通知の口の 2 つ（止める要求が長引くあいだ・タブが応えないとき）も、ここで数える。
 * NOTE: つなぎ直しを諦める終わり・届かないまま終わる終わりは、歩に入れていない（元の側で、片側 60〜90 秒ずつ掛かる。こちらは、app.test.js で確かめている）
 * @param {Page} page 開いて、読み込みが済んだページ
 * @param {Side} side player と trouble と endSelf と holdStop を持つ側。端末の通知を、許してあること
 * @param {(name: string, root?: string, options?: { frame?: string }) => Promise<void>} [shot] 場面ごとに呼ぶ（画像を撮る。root は、測る区画）
 * @returns {Promise<Walked>}
 */
export async function walkNotices(page, side, shot = async () => {}) {
  const { player: playerSelector, settings, trouble, endSelf, holdStop } = side
  if (playerSelector === undefined || settings === undefined || trouble === undefined || endSelf === undefined || holdStop === undefined) throw new Error('途中の知らせの歩は、player・settings・trouble・endSelf・holdStop を持つ側でだけ、流せます')
  const { evaluate, settle, button, rowButton } = tools(page, side)
  /** @type {Walked} */
  const walked = { channels: {}, trees: {} }
  const { channels } = walked
  const player = page.locator(playerSelector)
  /** @param {import('playwright-core').Locator} target */
  const press = (target) => (side.press === undefined ? target.click() : side.press(page, target))
  const lines = () => /** @type {Promise<string[]>} */ (evaluate('playerLines'))
  /** @param {string} text @returns {Promise<number>} 面の行のうち、その文を含むものの数 */
  const showing = async (text) => (await lines()).filter((line) => line.includes(text)).length

  await button(NAMES.start).waitFor()
  await until(async () => (await evaluate('lines')).includes(NAMES.users[0]), 'モゴモゴ中の人が出る')
  await settle()
  const booted = (await settings.saved(page)).length
  await press(button(NAMES.start))
  await button(NAMES.stop).waitFor()
  await settle()
  await press(rowButton(NAMES.users[0], NAMES.prick))
  await rowButton(NAMES.users[0], NAMES.fold).waitFor()
  await until(async () => (await player.getByRole('slider').count()) === 1, '面に、音量のつまみが出る（繋がった）')
  await settle()
  channels['知らせの歩／始める・聞くときの、設定の要求'] = (await settings.saved(page)).slice(booted)
  const calm = await lines()

  const announced = async () => /** @type {string[]} */ (await evaluate('announcements'))
  /** @param {string} name 控えの名前 @param {string} shotName */
  const note = async (name, shotName) => {
    await sleep(500)
    channels[`${name}／面の文字`] = await lines()
    channels[`${name}／面の口`] = controlsOf(await player.ariaSnapshot())
    channels[`${name}／面の絵`] = await evaluate('playerPictures')
    await shot(shotName, playerSelector)
  }
  /** @param {'reconnecting' | 'unreachable'} kind @param {string} name @param {readonly string[]} texts 自分の行と、聞いている相手の行に出る文 */
  const troubled = async (kind, name, texts) => {
    const heard = (await announced()).length
    await trouble(page, kind, true)
    await until(async () => (await Promise.all(texts.map(showing))).every((count) => count >= 1) && (kind === 'reconnecting' || await showing(texts[0]) === 2), `${name}: 2 つの行に出る`, 60_000)
    await note(name, `player-${kind}`)
    // 2 つの接続が切れる先後は、決まらない（元は、通話の相手ごと）ので、並べ替える
    channels[`${name}／読み上げ`] = (await announced()).slice(heard).toSorted()
    await trouble(page, kind, false)
    await until(async () => isDeepStrictEqual(await lines(), calm), `${name}: 元の面に戻る`, 90_000)
  }
  await troubled('reconnecting', 'つなぎ直している', [NAMES.reconnectingSpeak, NAMES.reconnectingListen])
  await troubled('unreachable', 'サーバーに届かない', [NAMES.unreachable])

  /** 始める・やめる・聞くの口（ページのほかの口は、ほかの歩が控えている） */
  const actions = async () => controlsOf(await page.locator(side.root).ariaSnapshot()).filter((found) => [NAMES.start, NAMES.stop, NAMES.prick, NAMES.fold].some((name) => found.startsWith(`button ${name}`)))
  /** @param {string} name 控えの名前 @param {() => Promise<unknown>} happen @param {string} text 出るトーストの文 @param {string} [shotName] */
  const ended = async (name, happen, text, shotName) => {
    await until(async () => (await page.locator('[data-iu-toast]').count()) === 0, `${name}: 前のトーストが消える`)
    const heard = (await announced()).length
    await happen()
    await until(() => page.evaluate((message) => {
      /** @param {ParentNode} tree @returns {Element[]} 中の要素の全部（影の木の中も） */
      const within = (tree) => [...tree.querySelectorAll('*')].flatMap((element) => [element, ...(element.shadowRoot === null ? [] : within(element.shadowRoot))])
      return within(document.body).some((element) => {
        if (element.childElementCount !== 0 || element.textContent?.trim() !== message) return false
        let box = /** @type {Element | null} */ (element)
        while (box !== null && getComputedStyle(box).position !== 'fixed') box = box.parentElement
        // 読み上げの箱（大きさの無い箱）は、除く
        if (box === null || box.getBoundingClientRect().width < 100) return false
        box.setAttribute('data-iu-toast', '')
        return true
      })
    }, text), `${name}: トースト「${text}」が出る`, 60_000)
    if (shotName !== undefined) {
      // 入ってくる動きが、済んでから測る。影の木の中の動きは、文書の getAnimations（測る道具が見る）に出ないので、トーストそのものに聞く
      await page.locator('[data-iu-toast]').evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)))
      await shot(shotName, '[data-iu-toast]', { frame: '[data-iu-toast]' })
    }
    await settle()
    channels[`${name}／トースト`] = [text]
    channels[`${name}／面の文字`] = await lines()
    channels[`${name}／口`] = await actions()
    channels[`${name}／読み上げ`] = (await announced()).slice(heard)
  }
  await ended('聞いている相手がやめた', () => side.setBroadcasting(page, NAMES.users[0], false), NAMES.endedBy(NAMES.users[0]), 'toast-ended')
  await ended('モデレーターに止められた', () => endSelf(page, 'moderator'), NAMES.stoppedByModerator)
  await button(NAMES.start).waitFor()
  await press(button(NAMES.start))
  await button(NAMES.stop).waitFor()
  await settle()
  await ended('ほかの端末で始めた', () => endSelf(page, 'replaced'), NAMES.endedReplaced)

  // 出し続ける通知（端末の通知。ボタンの在るもの）。渡すのは、状態が替わって、少し（0.8 秒）後
  const pinned = () => page.evaluate(async () => (await Promise.all((await navigator.serviceWorker.getRegistrations()).map((registration) => registration.getNotifications()))).flat()
    .flatMap((notification) => {
      const actions = /** @type {{ title: string }[]} */ (Reflect.get(notification, 'actions'))
      return actions.length === 0 ? [] : [`${notification.title}: ${actions.map((action) => action.title).join('・')}`]
    }))
  const startAgain = async () => {
    await press(button(NAMES.start))
    await button(NAMES.stop).waitFor()
    await until(async () => (await pinned()).some((found) => found.includes(NAMES.stop)), '通知に「やめる」が出る')
  }
  await press(button(NAMES.start))
  await button(NAMES.stop).waitFor()
  await press(rowButton(NAMES.users[1], NAMES.prick))
  await rowButton(NAMES.users[1], NAMES.fold).waitFor()
  await until(async () => (await pinned()).some((found) => found.includes(NAMES.stop)), '通知に「やめる」が出る')
  await settle()
  // 止める要求が長引く。聞き耳は、続いている
  await holdStop(page, 6_000)
  await press(button(NAMES.stop))
  await sleep(3_000)
  channels['止める要求が長引くあいだ／通知の口'] = await pinned()
  await button(NAMES.start).waitFor({ timeout: 15_000 })
  await settle()
  // 出したタブが応えない（閉じた・落ちた）とき: 通知の中の、タブの印を、居ないタブにして、「やめる」を押す
  await startAgain()
  await settle()
  /** @type {Record<string, any> | null} 押す通知の中身（ヘッドレスの Chromium は、通知を 20 秒ほどで自分で閉じるので、2 度目は、控えた中身から出し直す） */
  let kept = null
  /** 通知の中のタブの印を、居ないタブにして、「やめる」を押し、モゴモゴが止まるかを見る @returns {Promise<string>} */
  const pressUnanswered = async () => {
    kept = await page.evaluate(async () => {
      // 通知を出した登録（本家の Service Worker と、プラグインの部品の Service Worker は、別の登録）
      for (const registration of await navigator.serviceWorker.getRegistrations()) {
        const found = (await registration.getNotifications()).find((notification) => /** @type {unknown[]} */ (Reflect.get(notification, 'actions')).length > 0)
        if (found === undefined) continue
        const actions = /** @type {{ action: string, title: string }[]} */ (Reflect.get(found, 'actions')).map(({ action, title }) => ({ action, title }))
        return { scope: registration.scope, title: found.title, tag: found.tag, body: found.body, actions, data: found.data }
      }
      return null
    }) ?? kept
    if (kept === null) throw new Error('押せる通知が、ありません')
    const tag = await page.evaluate(async ({ scope, title, data, ...options }) => {
      const registration = (await navigator.serviceWorker.getRegistrations()).find((found) => found.scope === scope)
      await registration?.showNotification(title, /** @type {NotificationOptions} */ ({ ...options, data: { ...data, tabId: 'gone' } }))
      return options.tag
    }, /** @type {{ scope: string, title: string, data: Record<string, unknown>, tag: string }} */ (kept))
    for (const worker of page.context().serviceWorkers()) {
      await worker.evaluate(async (wanted) => {
        const self = /** @type {any} */ (globalThis)
        const [notification] = await self.registration.getNotifications({ tag: wanted })
        if (notification !== undefined) self.dispatchEvent(new (self.NotificationEvent)('notificationclick', { notification, action: notification.actions[0].action }))
      }, tag)
    }
    // 元は、Service Worker が 2 秒待って API で止め、ページは、次のキープアライブ（20 秒ごと）で知る。それより長く見る
    return button(NAMES.start).waitFor({ timeout: 30_000 }).then(() => '止まる', () => '続く')
  }
  channels['タブが応えないとき、通知の「やめる」を押したあと／モゴモゴ'] = [await pressUnanswered()]
  // 元の Service Worker が API を呼ぶのに使う、アカウントの一覧（IndexedDB の accounts。本家の古い形。いまのクライアントは、書かない）を、この端末に置いて、もう 1 度
  await page.evaluate(() => new Promise((resolve, reject) => {
    const account = JSON.parse(localStorage.getItem('account') ?? 'null')
    const opening = indexedDB.open('keyval-store')
    opening.onupgradeneeded = () => { opening.result.createObjectStore('keyval') }
    opening.onerror = () => { reject(opening.error) }
    opening.onsuccess = () => {
      const transaction = opening.result.transaction('keyval', 'readwrite')
      transaction.objectStore('keyval').put([{ id: account.id, token: account.token }], 'accounts')
      transaction.oncomplete = () => { opening.result.close(); resolve(undefined) }
      transaction.onerror = () => { reject(transaction.error) }
    }
  }))
  if (channels['タブが応えないとき、通知の「やめる」を押したあと／モゴモゴ'][0] === '止まる') await startAgain()
  channels['タブが応えず、端末にアカウントの一覧が在るとき、通知の「やめる」を押したあと／モゴモゴ'] = [await pressUnanswered()]
  return walked
}

/** 歩 G の人（どちらの側のサーバーにも居る、テスト用の利用者）。live は、モゴモゴ中にする人。idle は、していない人。self は、歩を流す利用者 */
export const PEOPLE = Object.freeze({ live: 'bob', idle: 'carol', self: 'alice' })
/** 本家の、利用者のページの頭の、操作の並び（pages/user/home.vue の .actions。「…」とフォローの口が在る）と、利用者の小窓（components/MkUserPopup.vue の根）。元も、フォークも、同じ */
export const USER_HEADER = '.banner-container .actions'
export const USER_POPUP = '._popup._shadow'
/** 利用者のページの頭の、写真の箱（操作の並びが、その右上に置かれる）、頭の箱の全体（写真・大きいアバター・名前。pages/user/home.vue の .profile > .main）、ページの頭の帯（小さいアバターと名前。本家の MkStickyContainer の、頭の箱） */
export const USER_BANNER = '.banner-container'
export const USER_PROFILE = '.profile > .main._panel'
export const USER_BAND = '._pageContainer ._pageScrollable > div > div:first-child'

/**
 * 歩 G の道具。見ている所（lookAt）は、呼ぶ側が決める。
 * @param {Page} page
 * @param {Side} side player と listenRequests を持つ側
 * @param {Walked} walked 控えを、足していく先
 * @param {UserShot} shot
 */
function userTools(page, side, walked, shot) {
  if (side.player === undefined || side.listenRequests === undefined) throw new Error('利用者の頭と小窓の歩は、player と listenRequests を持つ側でだけ、流せます')
  const { evaluate, settle } = tools(page, side)
  const { channels } = walked
  const player = page.locator(side.player)
  return {
    evaluate,
    requests: side.listenRequests,
    /** @returns {Promise<string[]>} 面の口（面が、消えていれば、空） */
    playerControls: async () => ((await evaluate('playerLines')).length === 0 ? [] : controlsOf(await player.ariaSnapshot())),
    connected: () => until(async () => (await player.getByRole('slider').count()) === 1, '面に、音量のつまみが出る（繋がった）'),
    /** @param {import('playwright-core').Locator} within @param {string} name */
    button: (within, name) => within.getByRole('button', { name, exact: true }),
    /**
     * 場面を控える。
     * @param {string} name 控えの場面の名前
     * @param {import('playwright-core').Locator} place 見ている所
     * @param {string} selector そのセレクター
     * @param {string} shotName 画像の名前
     * @param {readonly string[]} marked アバターの印を読む所（その利用者のアバターを持つ、ホストの画面の中の所）のセレクター
     * @param {boolean} [popup] 小窓か（マウスを動かさずに測る。所そのものを、箱として測る。中身 = 利用者の名前・説明・数は、サーバーに居る利用者のものなので、文書の順で対にする）
     * @param {NonNullable<Parameters<UserShot>[2]>} [measured] 測る道具へ渡すもの。省くと、小窓は、上のとおり。ほかは、写真の箱の端からの距離を取る（利用者の頭）
     */
    scene: async (name, place, selector, shotName, marked, popup = false, measured = popup ? { deep: true, keepMouse: true, boxed: true, ordered: true } : { deep: true, against: USER_BANNER }) => {
      await side.settledAt?.(page, selector)
      const snapshot = await place.ariaSnapshot()
      // 小窓の中の数字（ノートの数など。サーバーの中身で、回ごとに変わる）は、桁の形にする（# に替える）
      const shaped = (/** @type {string[]} */ lines) => (popup ? lines.map((line) => line.replace(/\d/g, '#')) : lines)
      walked.trees[name] = shaped(snapshot.split('\n').map((line) => line.replace(GLYPH, '')))
      channels[`${name}／口`] = shaped(controlsOf(snapshot))
      channels[`${name}／口の文字`] = shaped(await evaluate('placeTexts'))
      channels[`${name}／文字`] = shaped(await evaluate('placeLines'))
      channels[`${name}／絵`] = await evaluate('placePictures')
      if (side.marks === true) channels[`${name}／アバターの印`] = (await Promise.all(marked.map((found) => evaluate('marksIn', found)))).flat()
      await shot(shotName, selector, measured)
    },
    /**
     * 動きの設定を切った画面の、アバターの、止まった印を控える（置き場所と寸法は、見た目の物差しが、アバターの絵と、印だけを測る）。
     * @param {string} name 控えの場面の名前
     * @param {string} selector アバターを持つ所
     * @param {string} shotName 画像の名前
     * @param {boolean} [popup] 小窓か
     */
    still: async (name, selector, shotName, popup = false) => {
      await side.settledAt?.(page, selector)
      channels[`${name}／アバターの印`] = await evaluate('marksIn', selector)
      await shot(shotName, selector, { deep: true, only: ['avatar', 'badge'], keepMouse: popup })
    },
    /** @param {import('playwright-core').Locator} from その口から、Tab を送って、見ている所の中で止まる所 @returns {Promise<string[]>} */
    stopsFrom: async (from) => {
      await from.focus()
      const stops = [(/** @type {{ text: string }} */ (await evaluate('placeFocus'))).text]
      for (let pressed = 0; pressed < 10; pressed += 1) {
        await page.keyboard.press('Tab')
        const found = /** @type {{ text: string, inside: boolean }} */ (await evaluate('placeFocus'))
        if (!found.inside) break
        stops.push(found.text)
      }
      return stops
    },
    /**
     * 口を押して（キーか、マウス）、移り変わりを控える。
     * @param {string} name 控えの名前
     * @param {import('playwright-core').Locator} pressed 押す口
     * @param {import('playwright-core').Locator} next 済んだら出る口
     * @param {string | null} key 押すキー。null なら、マウス
     * @param {number} [staying] 押す前から開いていて、開いたままの窓の数（省くと 0）
     * @returns {Promise<string>} 押したあとの、フォーカス
     */
    press: async (name, pressed, next, key, staying = 0) => {
      await evaluate('startSampling', [NAMES.prick, NAMES.fold], 'place')
      // 押す前の様子が、数に入るまで（相は、次の仕事まで続いたものだけを数える。キーは、すぐ届くので、続けて送ると、押す前の様子が、数に入る前に、替わる）
      await sleep(100)
      if (key !== null) {
        await pressed.focus()
        await page.keyboard.press(key)
      } else await pressed.click()
      await next.waitFor()
      await settle(staying)
      channels[`待ち／${name}`] = await evaluate('stopSampling')
      return (/** @type {{ text: string }} */ (await evaluate('placeFocus'))).text
    },
  }
}

/**
 * @typedef {(name: string, root?: string, options?: { deep?: boolean, only?: readonly string[], keepMouse?: boolean, boxed?: boolean, ordered?: boolean, against?: string, inside?: string, shotOnly?: boolean, centered?: string }) => Promise<void>} UserShot
 *   場面ごとに呼ぶ（置き場所と寸法を測り、画像を撮る）。root は、測る所。options は、測る道具へ（影の木の中も測る・測る種類・マウスを動かさない・所そのものを、箱として測る・
 *   中身に依る要素を、文書の順で対にする・測った中身の、外の箱からの距離を取る）。shotOnly が真なら、測らずに、画像だけを撮る（測る所が、無い場面）
 */

/**
 * 歩 G（4 つに分けて、1 つずつ、新しく開いたページで流す。同じページで、文書を開き直すと、ブラウザーが、手元に残したスクリプトを使い回して、配る道具の数えが、回ごとに変わる）:
 * 本家の画面の中の、利用者を指す口（元の「KT」「kt」と、自分のページへのリンク）。控えるのは、その所の、口（役割と名前）・口に出ている文字・絵・乗せたときの吹き出し・Tab の止まる所・
 * 押したあとの待ちの出し方とフォーカス・聞く・やめるために送った要求・聞いたあとの、どのページにも残る面の文字と口。
 *
 * G1: 配信中の人（PEOPLE.live）のページの頭。聞く → 面が出る → 聞くのをやめる（キーボードと、マウス）。
 * @param {Page} page USER_PATHS.header を開いたページ。PEOPLE.live が、モゴモゴ中になっていること
 * @param {Side} side
 * @param {UserShot} [shot]
 * @returns {Promise<Walked>}
 */
export async function walkUserHeader(page, side, shot = async () => {}) {
  /** @type {Walked} */
  const walked = { channels: {}, trees: {} }
  const { channels } = walked
  const { evaluate, requests, playerControls, connected, button, scene, stopsFrom, press } = userTools(page, side, walked, shot)
  const header = page.locator(USER_HEADER)
  await button(header, NAMES.prick).waitFor()
  await evaluate('lookAt', USER_HEADER)
  await scene('利用者の頭・配信中の人', header, USER_HEADER, 'user-header', [USER_BAND, USER_PROFILE])
  await button(header, NAMES.prick).hover()
  await sleep(1_000)
  channels['利用者の頭・配信中の人／乗せたときの吹き出し'] = await evaluate('hintOf', NAMES.prick, NAMES.prick)
  await page.mouse.move(0, 0)
  channels['利用者の頭・配信中の人／Tab の止まる所'] = await stopsFrom(button(header, NAMES.prick))
  const sent = (await requests(page)).length
  /** @type {string[]} */
  const steps = []
  steps.push(`聞く口で Enter: ${await press('利用者の頭で、聞く（Enter）', button(header, NAMES.prick), button(header, NAMES.fold), 'Enter')}`)
  await connected()
  channels['利用者の頭で、聞いたあと／面の文字'] = await evaluate('playerLines')
  channels['利用者の頭で、聞いたあと／面の口'] = await playerControls()
  await scene('利用者の頭・聞いている', header, USER_HEADER, 'user-header-listening', [USER_BAND, USER_PROFILE])
  steps.push(`聞くのをやめる口で Space: ${await press('利用者の頭で、聞くのをやめる（Space）', button(header, NAMES.fold), button(header, NAMES.prick), 'Space')}`)
  channels['利用者の頭で、聞くのをやめたあと／面の口'] = await playerControls()
  channels['要求／利用者の頭で、聞いて、やめるまで'] = (await requests(page)).slice(sent)
  steps.push(`聞く口を、マウスで: ${await press('利用者の頭で、聞く（マウス）', button(header, NAMES.prick), button(header, NAMES.fold), null)}`)
  await connected()
  steps.push(`聞くのをやめる口を、マウスで: ${await press('利用者の頭で、聞くのをやめる（マウス）', button(header, NAMES.fold), button(header, NAMES.prick), null)}`)
  channels['キーボード／利用者の頭で、押したあとのフォーカス'] = steps
  return walked
}

/**
 * G2: 配信中の人の、小窓（その人のページの Raw のタブの、アバターに、マウスを乗せる。どちらの側も、同じ出し方。乗せて 0.5 秒で出て、離して 0.5 秒で消える: 本家の directives/user-preview.ts）。
 * 小窓は、中の全部を控える（口・文字・絵・アバターの印）。小窓の、利用者の名前・説明・数は、本家が描くもので、サーバーに居る利用者の中身が、側で違う（ノートの数は、ほかのテストで変わる）ので、
 * 文字と、支援技術向けの木の中の数字は、桁の形（1,772 → #,###）で控える（数字そのものは、回ごとに変わる。桁の形の違いは、残る）。中身の違いは、比べる相手の事情として、種類を分けて数える
 * （tools/honisskey-ref/classify-differences.mjs の d-user-content）。
 * @param {Page} page USER_PATHS.popup を開いたページ
 * @param {Side} side
 * @param {UserShot} [shot]
 * @returns {Promise<Walked>}
 */
export async function walkUserPopup(page, side, shot = async () => {}) {
  /** @type {Walked} */
  const walked = { channels: {}, trees: {} }
  const { channels } = walked
  const { evaluate, playerControls, connected, button, scene, press } = userTools(page, side, walked, shot)
  const popup = page.locator(USER_POPUP)
  await evaluate('lookAt', USER_POPUP)
  await page.locator(`._spacer a._noSelect[href="/@${PEOPLE.live}"]`).first().hover()
  await button(popup, NAMES.prick).waitFor()
  /**
   * マウスを、小窓の中の、口でない所（左の端の、まん中）へ（小窓は、マウスが外へ出て 0.5 秒で、消える。口に乗せたままでは、乗せたときの色を、測ってしまう）。
   * 幅の狭い画面では、小窓の左が、画面の外へ出る（本家の置き方: アバターのまん中に、幅 300px の箱のまん中を合わせる）ので、画面の内の、左の端にする
   */
  const rest = async () => {
    const box = await popup.boundingBox()
    if (box === null) throw new Error('小窓が、ありません')
    await page.mouse.move(Math.max(box.x, 0) + 6, box.y + box.height / 2)
  }
  await rest()
  await scene('小窓・配信中の人', popup, USER_POPUP, 'user-popup', [USER_POPUP], true)
  await press('小窓で、聞く（マウス）', button(popup, NAMES.prick), button(popup, NAMES.fold), null)
  await connected()
  channels['小窓で、聞いたあと／面の口'] = await playerControls()
  await rest()
  await scene('小窓・聞いている', popup, USER_POPUP, 'user-popup-listening', [USER_POPUP], true)
  await press('小窓で、聞くのをやめる（マウス）', button(popup, NAMES.fold), button(popup, NAMES.prick), null)
  channels['キーボード／小窓で、押したあとのフォーカス'] = [
    `聞く口で Enter: ${await press('小窓で、聞く（Enter）', button(popup, NAMES.prick), button(popup, NAMES.fold), 'Enter')}`,
    `聞くのをやめる口で Enter: ${await press('小窓で、聞くのをやめる（Enter）', button(popup, NAMES.fold), button(popup, NAMES.prick), 'Enter')}`,
  ]
  await page.mouse.move(0, 0)
  channels['小窓／マウスを離したあと'] = [`小窓は、${await popup.waitFor({ state: 'detached', timeout: 5_000 }).then(() => '消える', () => '残る')}`]
  return walked
}

/**
 * G3: 配信していない人（PEOPLE.idle）の、ページの頭。口が出ないことは、待てないので、決まった長さを、待つ（どちらの側も、プラグイン・モゴモゴの起動は、そのあいだに済む）。
 * @param {Page} page USER_PATHS.idle を開いたページ
 * @param {Side} side
 * @param {UserShot} [shot]
 * @returns {Promise<Walked>}
 */
export async function walkUserIdle(page, side, shot = async () => {}) {
  /** @type {Walked} */
  const walked = { channels: {}, trees: {} }
  const { evaluate, scene } = userTools(page, side, walked, shot)
  const header = page.locator(USER_HEADER)
  await header.locator('button.menu').waitFor()
  await evaluate('lookAt', USER_HEADER)
  await sleep(2_000)
  await scene('利用者の頭・配信していない人', header, USER_HEADER, 'user-header-idle', [USER_BAND, USER_PROFILE])
  return walked
}

/**
 * G4: 自分（PEOPLE.self）の、ページの頭。モゴモゴのページへのリンク（押すと、読み込み直さずに移る）。
 * @param {Page} page USER_PATHS.own を開いたページ
 * @param {Side} side
 * @param {UserShot} [shot]
 * @returns {Promise<Walked>}
 */
export async function walkUserOwn(page, side, shot = async () => {}) {
  /** @type {Walked} */
  const walked = { channels: {}, trees: {} }
  const { channels } = walked
  const { evaluate, scene, stopsFrom } = userTools(page, side, walked, shot)
  const header = page.locator(USER_HEADER)
  const link = header.getByRole('link', { name: NAMES.page, exact: true })
  await link.waitFor()
  await evaluate('lookAt', USER_HEADER)
  await scene('利用者の頭・自分', header, USER_HEADER, 'user-header-own', [USER_BAND, USER_PROFILE])
  await link.hover()
  await sleep(1_000)
  channels['利用者の頭・自分／乗せたときの吹き出し'] = await evaluate('hintOf', NAMES.page, NAMES.options)
  await page.mouse.move(0, 0)
  channels['利用者の頭・自分／Tab の止まる所'] = await stopsFrom(link)
  await page.evaluate(() => { Reflect.set(globalThis, 'iuStayed', true) })
  await link.click()
  const moved = await until(async () => new URL(page.url()).pathname === '/mogomogo', 'モゴモゴのページへ移る').then(() => true, () => false)
  channels['利用者の頭・自分／リンクを押したあと'] = [`場所は ${new URL(page.url()).pathname}`, `文書は、読み込み直されて${moved && (await page.evaluate(() => Reflect.get(globalThis, 'iuStayed'))) === true ? 'いない' : 'いる'}`]
  return walked
}

/**
 * G5: 動きの設定（本家の「アニメーション」）を切った画面の、配信中の人のページの頭。ホストが描くアバター（頭の帯の小さいアバターと、頭の箱の大きいアバター）の、止まった印。
 * @param {Page} page 動きの設定を切って、USER_PATHS.header を開いたページ
 * @param {Side} side
 * @param {UserShot} [shot]
 * @returns {Promise<Walked>}
 */
export async function walkUserHeaderStill(page, side, shot = async () => {}) {
  /** @type {Walked} */
  const walked = { channels: {}, trees: {} }
  const { button, still } = userTools(page, side, walked, shot)
  await button(page.locator(USER_HEADER), NAMES.prick).waitFor()
  await still('動きを切った・利用者の頭の帯', USER_BAND, 'user-band-still')
  await still('動きを切った・利用者の頭', USER_PROFILE, 'user-profile-still')
  return walked
}

/**
 * G6: 動きの設定を切った画面の、配信中の人の小窓。小窓の中のアバターの、止まった印。
 * @param {Page} page 動きの設定を切って、USER_PATHS.popup を開いたページ
 * @param {Side} side
 * @param {UserShot} [shot]
 * @returns {Promise<Walked>}
 */
export async function walkUserPopupStill(page, side, shot = async () => {}) {
  /** @type {Walked} */
  const walked = { channels: {}, trees: {} }
  const { button, still } = userTools(page, side, walked, shot)
  const popup = page.locator(USER_POPUP)
  await page.locator(`._spacer a._noSelect[href="/@${PEOPLE.live}"]`).first().hover()
  await button(popup, NAMES.prick).waitFor()
  const box = await popup.boundingBox()
  if (box === null) throw new Error('小窓が、ありません')
  // マウスを、小窓の中の、口でない所へ（walkUserPopup の rest と、同じ所）
  await page.mouse.move(Math.max(box.x, 0) + 6, box.y + box.height / 2)
  await still('動きを切った・小窓', USER_POPUP, 'user-popup-still', true)
  return walked
}

/** 歩 G の 6 つ。path は、開く経路。still が真なら、動きの設定を切って開く */
/** ウィジェットの歩で開く経路（タイムライン。幅の広い画面では、横の欄に、ウィジェットが並ぶ） */
export const WIDGET_PATH = '/'
/** 幅の狭い画面の、下の帯の、ウィジェットの引き出しを開く口（本家の ui/_common_/mobile-footer-menu.vue。元も、フォークも、同じ） */
const WIDGET_DRAWER = 'button:has(i.ti-apps)'
/** 「ウィジェットを編集」の口と、編集の画面の、ウィジェットを選ぶ一覧（本家の components/MkWidgets.vue と、その親の、テスト用の名前。元も、フォークも、同じ） */
const WIDGET_EDIT = '[data-testid="widget-edit"]'
const WIDGET_SELECT = '[data-testid="widget-select"]'
/** 選ぶ一覧に、いつも在る、本家のウィジェットの名前（一覧が開いたことを、これで見る。歩は、このウィジェットを、置いていない） */
const WIDGET_ALWAYS_LISTED = 'カレンダー'

/**
 * 「ウィジェットを編集」の画面で、ウィジェットを選ぶ一覧を開いて、モゴモゴ中の人のウィジェットの名前が、在るかを見る（開いた一覧は、閉じる）。
 * 編集の箱の中に、そのウィジェットが出ていれば、題の帯にも、同じ名前が在るので、一覧を開く前との、数の差で見る
 * @param {Page} page 編集の画面を開いたページ
 * @returns {Promise<string[]>} 一覧に在れば、その名前 1 つ。無ければ、空
 */
async function widgetChoices(page) {
  const titled = () => page.getByText(NAMES.widget, { exact: true }).count()
  const before = await titled()
  const opener = page.locator(`${WIDGET_SELECT} [tabindex="0"]`)
  await ((await opener.count()) > 0 ? opener.first() : page.locator(WIDGET_SELECT)).click()
  await until(async () => (await page.getByText(WIDGET_ALWAYS_LISTED, { exact: true }).count()) > 0, 'ウィジェットを選ぶ一覧が、開く')
  await sleep(500)
  const listed = (await titled()) - before
  await page.keyboard.press('Escape')
  await sleep(300)
  return listed > 0 ? [NAMES.widget] : []
}

/**
 * 歩 H2: 使えないサーバーで、モゴモゴ中の人のウィジェットを置いてある画面（元は、置いてあるウィジェットを出さず、選ぶ一覧にも出さない: components/MkWidgets.vue）。
 * 控えるのは、置いた先の箱の数（ふだんの画面と、「ウィジェットを編集」の画面）と、選ぶ一覧に、そのウィジェットの名前が在るか。画像は、ふだんの画面（測らない。箱が、無い）。
 * @param {Page} page WIDGET_PATH を開いたページ。並びに、ウィジェットを置いてあること。サーバーで、モゴモゴが使えないこと
 * @param {Side} side widget を持つ側
 * @param {UserShot} [shot]
 * @returns {Promise<Walked>}
 */
export async function walkWidgetDisabled(page, side, shot = async () => {}) {
  if (side.widget === undefined) throw new Error('ウィジェットの歩は、widget を持つ側でだけ、流せます')
  /** @type {Walked} */
  const walked = { channels: {}, trees: {} }
  const { channels } = walked
  const widget = page.locator(side.widget.panel)
  if ((page.viewportSize()?.width ?? 0) <= 500) await page.locator(WIDGET_DRAWER).first().click()
  await page.locator(WIDGET_EDIT).waitFor()
  // 画面が、落ち着くまで（プラグインの管理の回の前は、こちらが、サーバーの設定を読めてから、隠していた）。待っても出たままなら、そのまま、数に出る
  await until(async () => (await widget.count()) === 0, '置いてあるウィジェットが、出ていない', 5_000).catch(() => {})
  await sleep(1_000)
  channels['無効・ウィジェット／置いた先の箱の数'] = [String(await widget.count())]
  await shot('widget-disabled', undefined, { shotOnly: true })
  await page.locator(WIDGET_EDIT).click()
  await page.locator(WIDGET_SELECT).waitFor()
  await sleep(500)
  channels['無効・ウィジェットを編集／置いた先の箱の数'] = [String(await widget.count())]
  channels['無効・ウィジェットを編集／選ぶ一覧に在る、モゴモゴ中の人のウィジェット'] = await widgetChoices(page)
  return walked
}

/**
 * 歩 H: モゴモゴ中の人のウィジェット（元の widgets/WidgetMogomogo.vue）。利用者の、ウィジェットの並び（この端末の、クライアントの設定）に、そのウィジェット 1 つを置いて開いた、タイムラインの画面。
 * 幅の広い画面では、横の欄。幅の狭い画面では、下の帯の口から、ウィジェットの引き出しを開く。控えるのは、置いた先の箱の、口（役割と名前）・口に出ている文字・文字・絵・アバターの印・
 * 題の帯のリンクに乗せたときの吹き出し・Tab の止まる所・押したあとの待ちの出し方とフォーカス・開くまでに送った要求・聞く・やめるために送った要求・聞いたあとの、どのページにも残る面の文字と口・0 件の場面。
 * @param {Page} page WIDGET_PATH を開いたページ。並びに、ウィジェットを置いてあること。初めの 2 人（NAMES.users の 0 と 1）が、モゴモゴ中になっていること
 * @param {Side} side widget と bootRequests を持つ側
 * @param {UserShot} [shot]
 * @returns {Promise<Walked>}
 */
export async function walkWidget(page, side, shot = async () => {}) {
  if (side.widget === undefined || side.bootRequests === undefined) throw new Error('ウィジェットの歩は、widget と bootRequests を持つ側でだけ、流せます')
  /** @type {Walked} */
  const walked = { channels: {}, trees: {} }
  const { channels } = walked
  const { evaluate, requests, playerControls, connected, scene, stopsFrom, press: pressIn } = userTools(page, side, walked, shot)
  const { panel } = side.widget
  const widget = page.locator(panel)
  /** @param {string} user @param {string} name その人の行の口（tools の rowButton と、同じ探し方。置いた先の箱の中で） */
  const rowButton = (user, name) => widget.getByText(user, { exact: true }).locator('xpath=ancestor::*[.//button][1]').getByRole('button', { name, exact: true })
  const [first] = NAMES.users
  const drawn = (page.viewportSize()?.width ?? 0) <= 500
  if (drawn) await page.locator(WIDGET_DRAWER).first().click()
  await rowButton(first, NAMES.prick).waitFor()
  await evaluate('lookAt', panel)
  // 引き出しが、出きるまで（本家の、0.2 秒ほどの移り変わり）と、起動の読みが、済むまで
  await sleep(1_000)
  // 引き出しは、元の側では、窓の作り（本家の、背景の幕を持つ箱）。歩のあいだ、開いたまま。押したあとに、消えるのを待つ窓には、数えない
  const staying = /** @type {number} */ (await evaluate('dialogCount'))
  /** @type {(name: string, pressed: import('playwright-core').Locator, next: import('playwright-core').Locator, key: string | null) => Promise<string>} */
  const press = (name, pressed, next, key) => pressIn(name, pressed, next, key, staying)
  channels['要求／ウィジェットを置いた画面を開くまで'] = await side.bootRequests(page)
  const measured = { deep: true, boxed: true }
  await scene('ウィジェット・配信中の人が居る', widget, panel, 'widget', [panel], false, measured)
  const link = widget.locator('header a[href]')
  await link.hover()
  await sleep(1_000)
  channels['ウィジェット・配信中の人が居る／題の帯のリンクに乗せたときの吹き出し'] = await evaluate('hintOf', NAMES.page, NAMES.page)
  await page.mouse.move(0, 0)
  channels['ウィジェット・配信中の人が居る／Tab の止まる所'] = await stopsFrom(link)
  const sent = (await requests(page)).length
  /** @type {string[]} */
  const steps = []
  steps.push(`聞く口で Enter: ${await press('ウィジェットで、聞く（Enter）', rowButton(first, NAMES.prick), rowButton(first, NAMES.fold), 'Enter')}`)
  await connected()
  channels['ウィジェットで、聞いたあと／面の文字'] = await evaluate('playerLines')
  channels['ウィジェットで、聞いたあと／面の口'] = await playerControls()
  await scene('ウィジェット・聞いている', widget, panel, 'widget-listening', [panel], false, measured)
  steps.push(`聞くのをやめる口で Space: ${await press('ウィジェットで、聞くのをやめる（Space）', rowButton(first, NAMES.fold), rowButton(first, NAMES.prick), 'Space')}`)
  channels['ウィジェットで、聞くのをやめたあと／面の口'] = await playerControls()
  channels['要求／ウィジェットで、聞いて、やめるまで'] = (await requests(page)).slice(sent)
  steps.push(`聞く口を、マウスで: ${await press('ウィジェットで、聞く（マウス）', rowButton(first, NAMES.prick), rowButton(first, NAMES.fold), null)}`)
  await connected()
  steps.push(`聞くのをやめる口を、マウスで: ${await press('ウィジェットで、聞くのをやめる（マウス）', rowButton(first, NAMES.fold), rowButton(first, NAMES.prick), null)}`)
  channels['キーボード／ウィジェットで、押したあとのフォーカス'] = steps
  for (const user of NAMES.users) await side.setBroadcasting(page, user, false)
  await until(async () => (await widget.getByRole('button').count()) === 0, 'ウィジェットから、だれも、いなくなる', LIST_ARRIVES_WITHIN_MS)
  await sleep(300)
  await scene('ウィジェット・0 件', widget, panel, 'widget-empty', [panel], false, measured)
  // 使えるサーバーでは、選ぶ一覧に、名前が在る（使えないサーバーの歩 H2 と、同じ見方）
  await page.locator(WIDGET_EDIT).click()
  await page.locator(WIDGET_SELECT).waitFor()
  await sleep(500)
  channels['ウィジェットを編集／選ぶ一覧に在る、モゴモゴ中の人のウィジェット'] = await widgetChoices(page)
  return walked
}

/**
 * 本家のナビゲーションに出ている、モゴモゴのページへの項目（元は navbar.ts の mogomogo。こちらは、ホストの口 navigation で足した項目）。
 * 文字を持つリンクだけを読む（ウィジェットの題の帯のリンクは、絵だけ）。どのページにも残る面の中のリンク（元の、浮いたプレイヤーの「モゴモゴ中」）は、除く。
 * @param {Page} page
 * @param {Side} side
 * @returns {Promise<string[]>} 「link 名前」。印（項目の横の、光る点 = 本家の `_indicatorCircle`）が付いていれば、あとに「[印]」
 */
export const navigationItems = (page, side) => page.evaluate(([player]) => [...document.querySelectorAll('a[href="/mogomogo"]')].flatMap((link) => {
  const text = (link.textContent ?? '').replace(/[\uE000-\uF8FF]/gu, '').replace(/\s+/g, ' ').trim()
  if (text === '' || link.getClientRects().length === 0 || (player !== null && link.closest(player) !== null)) return []
  return [`link ${text}${link.querySelector('._indicatorCircle') === null ? '' : ' [印]'}`]
}), [side.player ?? null])

/** 本家のナビゲーションの、「もっと！」の口（利用者が、メニューに入れていない項目の一覧を開く。本家の ui/_common_/navbar.vue。元も、フォークも、同じ） */
const MORE = 'もっと！'

/**
 * @param {Page} page
 * @returns {Promise<string[]>} ナビゲーションの「もっと！」の口。印（光る点。メニューに入れていない項目のどれかに、印が付いているとき、本家が出す）が付いていれば、あとに「[印]」
 */
const moreButton = (page) => page.locator('button').filter({ hasText: MORE }).evaluateAll((found) => found.filter((button) => button.getClientRects().length > 0)
  .map((button) => `button ${(button.textContent ?? '').replace(/[\uE000-\uF8FF]/gu, '').replace(/\s+/g, ' ').trim()}${button.querySelector('._indicatorCircle') === null ? '' : ' [印]'}`))

/**
 * 「もっと！」の一覧を開いて、モゴモゴのページへの項目が、在るかを見る（一覧は、開いたまま。呼ぶ側が、このあと、読み込み直す）。
 * 本家が、項目を出す条件（navbarItemDef の show）を見るのは、この一覧（ナビゲーションの帯は、利用者が、メニューに入れた項目を、条件に依らず出す: 本家の navbar.vue は、
 * `show.value` を読むが、項目の表は reactive で、show は、もう真偽に解かれているので、いつも「出す」になる。元も、フォークも、同じ）
 * @param {Page} page
 * @param {Side} side
 * @returns {Promise<string[]>} 一覧の中の、モゴモゴの項目（navigationItems と同じ形）
 */
async function moreItems(page, side) {
  const before = await navigationItems(page, side)
  await page.locator('button').filter({ hasText: MORE }).first().click()
  // 一覧が、開くまで（いつも在る項目 = 本家の「お気に入り」で見る）
  await until(async () => (await page.locator('a[href="/my/favorites"]').count()) > 0, '「もっと！」の一覧が、開く')
  await sleep(700)
  const after = await navigationItems(page, side)
  return after.slice(before.length)
}

/**
 * 歩 I: ナビゲーションの、モゴモゴの項目（元は navbar.ts の mogomogo。こちらは、ホストの口 navigation で足した項目）。幅の広い画面の、横の帯。
 * 既定のメニュー（項目は「もっと！」の中）で、止まっている → 配信中（「もっと！」の口の印）→ 止める →「もっと！」の中の項目。
 * そのあと、利用者が、メニューに、項目を足した端末にして（この端末の設定。読み込み直す）、止まっている → 配信中の、項目と印（元の ab3aa584f は、項目に、印 = 点を付けない）。
 * @param {Page} page モゴモゴのページ
 * @param {Side} side addToMenu を持つ側
 * @param {UserShot} [shot]
 * @returns {Promise<Walked>}
 */
export async function walkNavigation(page, side, shot = async () => {}) {
  if (side.addToMenu === undefined) throw new Error('ナビゲーションの歩は、addToMenu を持つ側でだけ、流せます')
  const { settle, button } = tools(page, side)
  /** @type {Walked} */
  const walked = { channels: {}, trees: {} }
  const { channels } = walked
  /** @param {import('playwright-core').Locator} target */
  const press = (target) => (side.press === undefined ? target.click() : side.press(page, target))
  /** @param {string} name 控えの名前 @param {() => Promise<string[]>} read 始めて、配信中の様子を、これで読んで、控える */
  const live = async (name, read) => {
    await press(button(NAMES.start))
    await button(NAMES.stop).waitFor()
    await settle()
    channels[name] = await read()
  }
  const stop = async () => {
    await press(button(NAMES.stop))
    await button(NAMES.start).waitFor()
    await settle()
  }
  await button(NAMES.start).waitFor()
  await sleep(500)
  channels['ナビゲーション・止まっている／「もっと！」の口'] = await moreButton(page)
  await live('ナビゲーション・配信中／「もっと！」の口', () => moreButton(page))
  await shot('navigation-live', undefined, { shotOnly: true })
  await stop()
  channels['ナビゲーション・止まっている／「もっと！」の中の項目'] = await moreItems(page, side)
  await side.addToMenu(page)
  await button(NAMES.start).waitFor()
  await sleep(500)
  channels['ナビゲーション・メニューに足した・止まっている／項目'] = await navigationItems(page, side)
  await live('ナビゲーション・メニューに足した・配信中／項目', () => navigationItems(page, side))
  await shot('navigation-menu-live', undefined, { shotOnly: true })
  await stop()
  return walked
}

/**
 * 歩 I2: 何も押さない場面（サーバーで無効・聞くだけ・使えない・話すだけ）の、ナビゲーションの項目。既定のメニューで、「もっと！」の中の項目
 * （元の navbar.ts の show: モゴモゴ出来るか、聞ける利用者にだけ、出す。どちらも、サーバーで使えることを含む）。そのあと、メニューに、項目を足した端末にして、帯の中の項目。
 * @param {Page} page その場面になるように開いた、モゴモゴのページ
 * @param {Side} side addToMenu を持つ側
 * @param {{ name: string, shown: string | null }} scene
 *   name は、控えの場面の名前。shown は、出るはずの文（読み込みが済んだことを、これで見る）。null は、ページの区画が、無い側（プラグインが、起こされていない）: ナビゲーションの「もっと！」の口が出たことで、見る
 * @returns {Promise<Walked>}
 */
export async function walkNavigationStill(page, side, { name, shown }) {
  if (side.addToMenu === undefined) throw new Error('ナビゲーションの歩は、addToMenu を持つ側でだけ、流せます')
  const { evaluate } = tools(page, side)
  /** @type {Walked} */
  const walked = { channels: {}, trees: {} }
  const ready = () => (shown === null ? until(async () => (await moreButton(page)).length > 0, `${name}: ナビゲーションが出る`) : until(async () => (await evaluate('lines')).includes(shown), `${name}の知らせが出る`))
  await ready()
  await sleep(500)
  walked.channels[`${name}／「もっと！」の中の項目`] = await moreItems(page, side)
  await side.addToMenu(page)
  await ready()
  await sleep(500)
  walked.channels[`${name}／メニューに足した、ナビゲーションの項目`] = await navigationItems(page, side)
  return walked
}

/** 本家の、管理の利用者のページ（pages/admin-user.vue）の「モデレーション」の並び（凍結のスイッチ・パスワードのリセットなどの口の行・折りたたみ）。元も、フォークも、同じ */
export const ADMIN_MODERATION = 'div._gaps:has(> div > button i.ti-key)'
/** 本家の言葉（「モデレーション」の並びが、描かれたことを見る口。窓の口） */
const RESET_PASSWORD = 'パスワードをリセット'
const OK = 'OK'

/**
 * 歩 J: 管理の、利用者のページの「モデレーション」の所の、モデレーターの「モゴモゴを止める」口（元の pages/admin-user.vue:99-101 と utility/mogomogo/users.ts の stopMogomogoAsModerator）。
 * 開くのは、管理者。相手は、PEOPLE.live（初めは、モゴモゴしていない）。控えるのは、その並びの、口（役割と名前）・口に出ている文字・文字・絵（相手が止まっている・モゴモゴ中・止めたあと）、
 * 乗せたときの吹き出し、Tab の止まる所、押して出る確かめの窓の文字・口・絵・フォーカス、Esc でやめたときに、要求が無いこと、もう 1 度押して「OK」と答えたあとの、移り変わり（待ち・済んだ印）と、
 * 送った要求・フォーカス・読み上げへの知らせ。
 * @param {Page} page 管理者が、PEOPLE.live の、管理の利用者のページを開いたページ。PEOPLE.live は、モゴモゴしていないこと
 * @param {Side} side setLive と adminRequests を持つ側
 * @param {UserShot} [shot]
 * @returns {Promise<Walked>}
 */
export async function walkAdminUser(page, side, shot = async () => {}) {
  if (side.setLive === undefined || side.adminRequests === undefined) throw new Error('管理の利用者のページの歩は、setLive と adminRequests を持つ側でだけ、流せます')
  const { evaluate, focus, settle } = tools(page, side)
  /** @type {Walked} */
  const walked = { channels: {}, trees: {} }
  const { channels } = walked
  const box = page.locator(ADMIN_MODERATION)
  // 元の口の名前には、書体の絵の字（私用の領域）が入る（役割と名前では、探せない）。どちらの側も、文字で探す
  const stop = box.locator('button').filter({ hasText: NAMES.stopAsModerator })
  await box.getByText(RESET_PASSWORD).waitFor({ timeout: 30_000 })
  await evaluate('lookAt', ADMIN_MODERATION)
  /** @param {string} name 控えの場面の名前 @param {string} shotName 画像の名前 */
  const scene = async (name, shotName) => {
    await side.settledAt?.(page, ADMIN_MODERATION)
    const snapshot = await box.ariaSnapshot()
    walked.trees[name] = snapshot.split('\n').map((line) => line.replace(GLYPH, ''))
    channels[`${name}／口`] = controlsOf(snapshot)
    channels[`${name}／口の文字`] = await evaluate('placeTexts')
    channels[`${name}／文字`] = await evaluate('placeLines')
    channels[`${name}／絵`] = await evaluate('placePictures')
    await shot(shotName, ADMIN_MODERATION, { deep: true })
  }
  // 相手が、止まっている: 口は、出ない（起動のときの、一覧の読みが、済むまで待ってから、控える）
  await sleep(1_500)
  await scene('管理の利用者・止まっている', 'admin-user-idle')

  // 相手が、始めた: 読み込み直さずに、口が出る
  await side.setLive(page, true)
  await stop.waitFor({ timeout: 20_000 })
  await scene('管理の利用者・モゴモゴ中', 'admin-user-live')
  await stop.hover()
  await sleep(1_000)
  channels['管理の利用者・モゴモゴ中／乗せたときの吹き出し'] = await evaluate('hintOf', NAMES.stopAsModerator, NAMES.stopAsModerator)
  await page.mouse.move(0, 0)
  await stop.focus()
  const stops = [(/** @type {{ text: string }} */ (await evaluate('placeFocus'))).text]
  for (let pressed = 0; pressed < 3; pressed += 1) {
    await page.keyboard.press('Tab')
    const found = /** @type {{ text: string, inside: boolean }} */ (await evaluate('placeFocus'))
    if (!found.inside) break
    stops.push(found.text)
  }
  channels['管理の利用者・モゴモゴ中／Tab の止まる所（口から、3 つ先まで）'] = stops

  // 押す（マウス）→ 確かめの窓 → Esc で、やめる（要求は、無い）
  const sent = (await side.adminRequests(page)).length
  await stop.click()
  await until(async () => (await evaluate('dialogCount')) === 1, '確かめの窓が出る')
  await sleep(500)
  const dialog = page.locator(side.dialog)
  const snapshot = await dialog.ariaSnapshot()
  walked.trees['管理の利用者・確かめ'] = snapshot.split('\n').map((line) => line.replace(GLYPH, ''))
  channels['管理の利用者・確かめ／窓の文字'] = await evaluate('dialogLines')
  channels['管理の利用者・確かめ／窓の口'] = controlsOf(snapshot)
  channels['管理の利用者・確かめ／窓の絵'] = await evaluate('dialogPictures')
  // 窓の中（問いの文と、口）を測る。窓が、文書から、じかに指せる側（元）は、窓を区画にして。指せない側（こちら: 置く先の要素の中の、面の影の木に在る）は、置く先の並びを区画にして、窓の中だけを
  const reachable = await page.evaluate((selector) => document.querySelector(selector) !== null, side.dialog)
  await shot('admin-user-confirm', reachable ? side.dialog : ADMIN_MODERATION, reachable ? { deep: true } : { deep: true, inside: side.dialog })
  const opened = `窓が開いたとき: ${await focus()}`
  await page.keyboard.press('Escape')
  await until(async () => (await evaluate('dialogCount')) === 0, 'Esc で、確かめの窓が閉じる', 2_000).catch(() => {})
  let escaped = (await evaluate('dialogCount')) === 0
  if (!escaped) escaped = await dialog.getByRole('button').last().click({ timeout: 5_000 }).then(() => false, () => true)
  await until(async () => (await evaluate('dialogCount')) === 0, '確かめの窓が閉じる')
  await sleep(300)
  channels['管理の利用者・確かめ／フォーカスと、やめたあと'] = [opened, `Esc で: ${escaped ? '閉じる' : '閉じない'}`, `閉じたあと: ${await focus()}`,
    `口: ${await stop.isVisible() ? '在る' : '無い'}`, `送った要求: ${(await side.adminRequests(page)).slice(sent).join('、') || '無い'}`]

  // もう 1 度押して（Enter）、「OK」と答える → 待ち・済んだ印 → 口が、消える
  await evaluate('startSampling', [NAMES.stopAsModerator], 'place')
  await sleep(100)
  await stop.focus()
  await page.keyboard.press('Enter')
  await until(async () => (await evaluate('dialogCount')) === 1, '確かめの窓が出る（2 度め）')
  await sleep(300)
  await dialog.locator('button').filter({ hasText: new RegExp(`^\\s*${OK}\\s*$`) }).click()
  await stop.waitFor({ state: 'hidden', timeout: 20_000 })
  await settle()
  channels['待ち／管理の利用者で、止める（Enter と、OK）'] = await evaluate('stopSampling')
  channels['要求／管理の利用者で、止めるまで'] = (await side.adminRequests(page)).slice(sent)
  channels['管理の利用者・止めたあと／フォーカス'] = [await focus()]
  await scene('管理の利用者・止めたあと', 'admin-user-stopped')
  channels['読み上げへの知らせ／管理の利用者の歩'] = await evaluate('announcements')
  return walked
}

/**
 * 管理の、有効・無効の口を持つ、折りたたみ（本家の MkFolder の根。見出しに、マイクの絵を持つもの）。元は、「管理 → 全般」（pages/admin/settings.vue）の「モゴモゴ」の折りたたみ。
 * こちらは、ホストの「管理 → プラグイン」（フォークの pages/admin/interactive-ui-plugins.vue）の、モゴモゴの行。部品は、どちらも、本家の MkFolder と MkSwitch
 */
export const MANAGEMENT_FOLDER = '[role="group"]:has([data-testid="folder-header"] i.ti-microphone)'
/** 管理の、有効・無効の口の画面の経路（元・こちら）。依頼主の決定（2026-12-25）で、置き場所が違う */
export const MANAGEMENT_PATHS = Object.freeze({ source: '/admin/settings', ours: '/admin/plugins' })
/** 本家の、乗せたときの吹き出し（components/MkTooltip.vue の根）と、スイッチのつまみ（components/MkSwitch.button.vue） */
const HOST_TOOLTIP = '._acrylic._shadow'
const SWITCH_TOGGLE = '[data-testid="switch-toggle"]'

/**
 * 歩 K: 管理者が、有効・無効の口を開く（元: 「管理 → 全般」の「モゴモゴ」の折りたたみ。こちら: 「管理 → プラグイン」の、モゴモゴの行）。
 * 控えるのは、口までの道（経路・管理のメニューの、その経路の項目・文書の題・折りたたみの見出し）、折りたたみを開いた中の、口（役割と名前）・口の文字・文字・絵、スイッチの入・切と、押せるか、
 * スイッチに乗せたときの吹き出し、見出しからの Tab の止まる所、スイッチを押したあと（保存の前。変えた印と、保存の口）と、押し直して、戻したあと。**保存は、しない**（どちらのサーバーにも、書かない）。
 * unusable が真なら、有効にできないサーバーの場面（スイッチが、押せない。乗せると、わけの文。押しても、変わらない）だけを控える。
 * @param {Page} page 管理者が、その画面を開いたページ
 * @param {Side} side
 * @param {UserShot} [shot]
 * @param {{ unusable?: boolean }} [options]
 * @returns {Promise<Walked>}
 */
export async function walkManagement(page, side, shot = async () => {}, { unusable = false } = {}) {
  const { evaluate } = tools(page, side)
  /** @type {Walked} */
  const walked = { channels: {}, trees: {} }
  const { channels } = walked
  const title = unusable ? '管理の口・有効にできない' : '管理の口'
  const folder = page.locator(MANAGEMENT_FOLDER)
  const header = folder.locator('[data-testid="folder-header"]')
  const toggle = folder.locator(SWITCH_TOGGLE)
  await header.waitFor({ timeout: 30_000 })
  await evaluate('lookAt', MANAGEMENT_FOLDER)
  /** @param {string} name 控えの場面の名前 @param {string} shotName 画像の名前 @param {boolean} [keepMouse] マウスを、乗せたままにするか（吹き出しを、画像に入れる） */
  const scene = async (name, shotName, keepMouse = false) => {
    await side.settledAt?.(page, MANAGEMENT_FOLDER)
    const snapshot = await folder.ariaSnapshot()
    walked.trees[name] = snapshot.split('\n').map((line) => line.replace(GLYPH, ''))
    channels[`${name}／口`] = controlsOf(snapshot)
    channels[`${name}／口の文字`] = await evaluate('placeTexts')
    channels[`${name}／文字`] = await evaluate('placeLines')
    channels[`${name}／絵`] = await evaluate('placePictures')
    await shot(shotName, MANAGEMENT_FOLDER, { deep: true, keepMouse, centered: MANAGEMENT_FOLDER })
  }
  /** @returns {Promise<string>} スイッチの入・切（本家の MkSwitch は、つまみを、右へ寄せる）と、押せるか */
  const switchState = () => folder.evaluate((box, selector) => {
    const outer = box.querySelector(selector)
    const [frame, knob] = [outer?.getBoundingClientRect(), outer?.firstElementChild?.getBoundingClientRect()]
    const on = frame !== undefined && knob !== undefined && knob.x + knob.width / 2 > frame.x + frame.width / 2
    return `スイッチ: ${on ? '入' : '切'}・${box.querySelector('input[type="checkbox"]')?.matches(':disabled') === true ? '押せない' : '押せる'}`
  }, SWITCH_TOGGLE)
  /** @returns {Promise<string[]>} いま出ている、本家の吹き出しの文 */
  const tooltips = () => page.locator(HOST_TOOLTIP).evaluateAll((boxes) => boxes.filter((box) => getComputedStyle(box).display !== 'none')
    .map((box) => (box.textContent ?? '').replace(/\s+/g, ' ').trim()).filter((text) => text !== ''))
  /** @returns {Promise<string>} 折りたたみの下の、保存の口（変えたときだけ、出る） */
  const footer = async () => `保存の口: ${await folder.locator('button').filter({ hasText: /^\s*保存\s*$/ }).count() > 0 ? '在る' : '無い'}`
  await sleep(1_000)

  if (!unusable) {
    // 口までの道。管理のメニューは、幅の広い画面でだけ、ページの隣に出る（狭い画面では、目次のページ）
    const pathname = new URL(page.url()).pathname
    // 管理のメニューの項目は、絵を持つリンク（同じ経路への、注意の箱の「設定する」のリンクは、絵を持たない）
    const item = page.locator(`a[href="${pathname}"]:has(i)`)
    channels[`${title}／道`] = [
      `経路: ${pathname}`,
      ...(await item.count() > 0 ? [`管理のメニューの項目: ${((await item.first().textContent()) ?? '').replace(GLYPH, '').replace(/\s+/g, ' ').trim()}`] : []),
      `文書の題: ${(await page.title()).split(' | ')[0]}`,
    ]
    channels[`${title}／閉じた見出しの文字`] = await evaluate('placeTexts')
    channels[`${title}／閉じた見出しの絵`] = await evaluate('placePictures')
  }

  await header.click()
  await toggle.waitFor({ timeout: 10_000 })
  await sleep(700)
  // 元の画面は、長い（折りたたみは、下のほう）。画面のまん中へ寄せてから、乗せる（測るとき・撮るときも、同じ所へ寄せる）
  await folder.evaluate((box) => { box.scrollIntoView({ block: 'center' }) })
  await sleep(300)
  if (unusable) {
    // 乗せると、わけの文の吹き出し（本家の v-tooltip）。画像は、乗せたまま撮る
    await toggle.hover({ force: true })
    await sleep(1_000)
    channels[`${title}／乗せたときの吹き出し`] = await tooltips()
    await scene(title, 'management-unusable', true)
    channels[`${title}／スイッチ`] = [await switchState()]
    await toggle.click({ force: true })
    await sleep(500)
    channels[`${title}／押したあと`] = [await switchState(), await footer()]
    await page.mouse.move(0, 0)
    await sleep(500)
    channels[`${title}／外したあとの吹き出し`] = await tooltips()
    return walked
  }

  await scene(title, 'management')
  channels[`${title}／スイッチ`] = [await switchState(), await footer()]
  await toggle.hover({ force: true })
  await sleep(1_000)
  channels[`${title}／乗せたときの吹き出し`] = await tooltips()
  await page.mouse.move(0, 0)
  await header.focus()
  const stops = [(/** @type {{ text: string }} */ (await evaluate('placeFocus'))).text]
  for (let pressed = 0; pressed < 3; pressed += 1) {
    await page.keyboard.press('Tab')
    const found = /** @type {{ text: string, inside: boolean }} */ (await evaluate('placeFocus'))
    if (!found.inside) break
    stops.push(found.text)
  }
  channels[`${title}／Tab の止まる所（見出しから、3 つ先まで）`] = stops

  // スイッチを押す（保存の前）: 変えた印と、保存の口が出る。押し直すと、戻る。保存は、しない
  await toggle.click()
  await sleep(700)
  await page.mouse.move(0, 0)
  await scene(`${title}・変えた`, 'management-modified')
  channels[`${title}・変えた／スイッチ`] = [await switchState(), await footer()]
  await toggle.click()
  await sleep(700)
  await page.mouse.move(0, 0)
  channels[`${title}・変えた／押し直したあと`] = [await switchState(), await footer()]
  return walked
}

export const USER_WALKS = Object.freeze([
  { path: `/@${PEOPLE.live}`, walk: walkUserHeader, still: false },
  { path: `/@${PEOPLE.live}/raw`, walk: walkUserPopup, still: false },
  { path: `/@${PEOPLE.idle}`, walk: walkUserIdle, still: false },
  { path: `/@${PEOPLE.self}`, walk: walkUserOwn, still: false },
  { path: `/@${PEOPLE.live}`, walk: walkUserHeaderStill, still: true },
  { path: `/@${PEOPLE.live}/raw`, walk: walkUserPopupStill, still: true },
])

/**
 * 何も押さない場面。shown は、文言（TEXTS.ja）から、出るはずの文を取る関数（読み込みが済んだことを、これで見る）。fake は、こちらの偽のインフラ層の選択肢。
 * served は、作者の操作感プレビュー（元の d9be77287。ロールの決まりは 3 値）の配り方。previewShown は、そのプレビュー（古い元）の画面で、出るはずの文（無ければ、shown と同じ）。
 * 「無効」の fake は、無い（null）: こちらは、サーバーで無効のとき、ホストが、プラグインを起こさないので、この場面のページが、無い（偽のインフラ層の選択肢では、作れない）。
 * 元の 9bf26d94d は、ロールで制限された人に、できないことを伝えない: 聞くだけの人には、知らせが無く、モゴモゴ中の人の一覧だけ（読み込みが済んだことは、一覧の先頭の人の名前で見る）。
 * 知らせは、話せない かつ 聞けない人にだけ
 */
export const STILL_SCENES = Object.freeze(/** @type {const} */ ([
  { name: '無効', shot: 'disabled', fake: null, served: { enabled: false }, shown: (/** @type {{ disabled: string }} */ t) => t.disabled },
  { name: '聞くだけ', shot: 'listen-only', fake: { availability: { speak: false, listen: true } }, served: { availability: 'listenOnly' }, shown: () => NAMES.users[0], previewShown: 'このアカウントでは、聞き耳を立てることだけができます' },
  { name: '使えない', shot: 'not-available', fake: { availability: { speak: false, listen: false } }, served: { availability: 'unavailable' }, shown: (/** @type {{ notAvailableForThisAccount: string }} */ t) => t.notAvailableForThisAccount, previewShown: 'このアカウントでは、モゴモゴを使えません' },
]))

/**
 * 何も押さない場面のうち、元の ab3aa584f で足された、4 つめの組み合わせ（モゴモゴは出来るが、聞けない）。作者の操作感プレビュー（元の d9be77287）には、無いので、
 * 本物の honisskey との比べ（honisskey.fixture.js）だけが、流す。元の ed8b42309 からは、知らせが無く、モゴモゴ中の人の一覧も出ない（始める口の文で、読み込みが済んだことを見る）
 */
export const SPEAK_ONLY_SCENE = Object.freeze({ name: '話すだけ', shot: 'speak-only', fake: { availability: { speak: true, listen: false } }, shown: (/** @type {{ start: string }} */ t) => t.start })

/**
 * @typedef {{ scene: string, kind: string, side: 'source' | 'ours' | 'both', text: string }} Difference
 *   違い 1 つ。scene は、場面。kind は、取ったもの（文字・口・絵 など）。side は、元にだけ在る・こちらにだけ在る（並びは、both）。text は、その文字（並びは、ずれ始める所）
 */

/**
 * 2 つの控えの違い。取ったものごとに、数は、多重集合の差で数える。両方に在るものの並びが違えば、並びの違いを 1 つ足す。
 * @param {Channels} source 元
 * @param {Channels} ours こちら
 * @returns {Difference[]}
 */
export function differencesBetween(source, ours) {
  /** @param {readonly string[]} from @param {readonly string[]} remove @returns {string[]} from から、remove の要素を、1 つずつ除いた残り */
  const without = (from, remove) => {
    const rest = [...from]
    for (const item of remove) {
      const at = rest.indexOf(item)
      if (at !== -1) rest.splice(at, 1)
    }
    return rest
  }
  return [...new Set([...Object.keys(source), ...Object.keys(ours)])].flatMap((channel) => {
    const [scene, kind] = channel.split('／')
    const theirs = source[channel] ?? []
    const mine = ours[channel] ?? []
    const onlySource = without(theirs, mine)
    const onlyOurs = without(mine, theirs)
    /** @param {readonly string[]} from @param {readonly string[]} other @returns {string[]} 両方に在るもの（同じものは、少ない側の数だけ。先に出たものから）を、from の並びで */
    const common = (from, other) => {
      const left = [...other]
      return from.filter((item) => {
        const at = left.indexOf(item)
        if (at !== -1) left.splice(at, 1)
        return at !== -1
      })
    }
    const commonSource = common(theirs, mine)
    const commonOurs = common(mine, theirs)
    const apart = commonSource.findIndex((item, index) => item !== commonOurs[index])
    return [
      ...onlySource.map((text) => /** @type {Difference} */ ({ scene, kind, side: 'source', text })),
      ...onlyOurs.map((text) => /** @type {Difference} */ ({ scene, kind, side: 'ours', text })),
      ...(apart === -1 ? [] : [/** @type {Difference} */ ({ scene, kind: `${kind}の並び`, side: 'both', text: `元は「${commonSource[apart]}」、こちらは「${commonOurs[apart]}」` })]),
    ]
  })
}