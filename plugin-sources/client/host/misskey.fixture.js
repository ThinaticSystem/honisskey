/**
 * 偽のホスト。ホストの口（adapter/misskey.contract.js の MisskeyHost）を持ち、呼ばれたことを控えるだけの object。テスト用の道具。
 * 偽の、成り行きを描くポート（follow）も持つ。始められた操作を実行して、成り行きを控えるだけで、何も描かない（文書の無い Node で、押したあとの流れを確かめるため）。
 * 本家の画面も、通信も、持たない。メニューを組み立てる・経路を描く、という本家の側の出来事は、テストが、ここの関数を呼んで起こす。
 * Node でも、ブラウザーでも、動く（文書に触れない。置く先の要素は、呼ぶ側が渡す）。
 * 利用者ごとの設定の置き場と、プラグインごとの保存（手元の Map）の口は、プラグインごとに束ねる（portsOf(名前)。host には、選択肢 plugin で名前を言ったときだけ、その分が載る）。
 *
 * 本体の部品・窓・トースト・ヒント・リンクの口（part・knowUsers・dialog・toast・tips・openLink）は、呼ばれた時にだけ文書に触れる偽物。
 * 窓は、本物の dialog 要素を、本体の MkDialog・MkWaitingDialog と同じ役割と名前で出す。部品は、knowUsers で知らされた利用者（と自分）だけを、ただの要素で描く。
 */
import { html as litHtml, render } from 'lit'
import { mark, spinner } from '../kit/misskey/mark.js'
import { wordsFor } from '../kit/misskey/words.js'

/**
 * @typedef {import('../adapter/misskey.contract.js').MisskeyHost} MisskeyHost
 * @typedef {import('../adapter/misskey.contract.js').HostNote} HostNote
 * @typedef {import('../adapter/misskey.contract.js').HostPage} HostPage
 * @typedef {import('../adapter/misskey.contract.js').MenuEntry} MenuEntry
 * @typedef {import('../adapter/misskey.contract.js').ProvideNoteMenu} ProvideNoteMenu
 * @typedef {import('../adapter/misskey.contract.js').Failure} Failure
 * @typedef {import('../adapter/misskey.js').Following} Following
 */

/**
 * @typedef {['linkMenu', string] | ['noteMenu'] | ['page', string] | ['navigation', string] | ['claimAchievement', string] | ['follow', string] |
 *   ['navigate', string] | ['persistent'] | ['place', string] | ['widget', string] | ['timelineButton', string] | ['settings', string] | ['readStorage',
 *   string] | ['writeStorage', string]} Call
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
 * @property {Set<{ element: HTMLElement, name: string, props: import('../adapter/misskey.contract.js').PartProps }>} lent いま貸している部品（remove で減る）
 * @property {Set<() => void>} tipWatchers ヒントの保存を、いま見ている相手
 * @property {HostPage[]} pages 登録されたページ。登録の順
 * @property {{ item: import('../adapter/misskey.contract.js').NavigationItem, indicated: boolean }[]} navigations 足されたナビゲーションの項目と、いま、印が付いているか。足された順
 * @property {(path: string) => boolean} navigationShown その経路へのナビゲーションの項目が、いま、出ているか（足されていない経路は、偽）
 * @property {{ surface: import('../adapter/misskey.contract.js').HostPersistent, shown: boolean }[]} persistents 足された、どのページにも残る面と、いま、出ているか。足された順
 * @property {(index: number, container: Element) => () => void} openPersistent
 *   本家が、足された面を、置く先の要素に置くことにする（本物のホストは、足されたときに、自分で用意した要素に置く。偽のホストは、文書に触れないので、テストが呼ぶ）。返るのは、外す関数。
 *   置く先の要素は、面が消えているあいだ、隠す（hidden 属性）
 * @property {(name: keyof import('../adapter/misskey.contract.js').Places, pointed: import('../adapter/misskey.contract.js').HostUser) => ((container:
 *   Element) => () => void)[]} openPlace
 *   本家が、その名前の置き場所を、指されたものについて描くことにする。返るのは、描くものが在ると答えた登録ごとの、置く関数（置く先の要素を渡すと、外す関数が返る）。
 *   どの登録も、描くものが無いと答えたら、空（本物のホストは、置く先の要素を、作らない）
 * @property {(name: keyof import('../adapter/misskey.contract.js').Places, changed: () => void) => void} watchPlace その名前の置き場所の登録の、答えが変わったら、changed
 *   を呼ばせる（本物のホストは、出ている置き場所を、聞き直す）
 * @property {import('../adapter/misskey.contract.js').HostWidget[]} widgets 足されたウィジェット。足された順
 * @property {{ button: import('../adapter/misskey.contract.js').HostTimelineButton, shown: boolean }[]} timelineButtons 足されたタイムラインのボタンの中身と、いま、出ているか
 * @property {(container: Element) => () => void} openTimelineButton 本家が、ボタンの窓を初めて開いて、中身を置くことにする。返るのは、外す関数
 * @property {() => void} turnOff 管理者が、このプラグインを切ったことにする（watchDisabled の相手を呼ぶ）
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

/** 済んだ印を出しておく長さ・トーストを出しておく長さ（本家の os.promiseDialog と MkToast） */
const DONE_SHOWN_IN_MS = 1_000
const TOAST_SHOWN_IN_MS = 4_000

/** @returns {Element | null} 影の木の中も辿った、フォーカスのある要素 */
function deepActive() {
  let active = document.activeElement
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
  return active
}

/** @param {Element} element @returns {element is HTMLElement} いま出ていて、フォーカスを受けられる口 */
const usable = (element) =>
  element instanceof HTMLElement &&
  element.isConnected &&
  element.matches('a[href], button, input') &&
  !element.matches(':disabled') &&
  element.getClientRects().length > 0

/** @param {Element} element @returns {Element | null} 中の最初の、使える口 */
const firstUsable = (element) =>
  usable(element) ? element : ([...(element.shadowRoot?.children ?? []), ...element.children].map(firstUsable).find((found) => found !== null) ?? null)

/**
 * 本体の窓の後と同じに、開く前の要素へ戻す。消えていれば、いちばん近い、出ている口へ（frontend の honiplug-dialogs.ts の決まりの簡略形）
 * @returns {() => void} 窓が閉じた後に呼ぶ
 */
function returning() {
  const opened = deepActive()
  /** @type {{ element: Element, parent: ParentNode, index: number }[]} */
  const trail = []
  for (let node = opened === null || opened === document.body || opened.closest('dialog') !== null ? null : opened; node !== null && node !== document.body;) {
    const parent = node.parentNode
    if (parent === null) break
    trail.push({ element: node, parent, index: Array.prototype.indexOf.call(parent.children, node) })
    node = parent instanceof ShadowRoot ? parent.host : node.parentElement
  }
  return () => {
    setTimeout(() => {
      const now = deepActive()
      if (document.querySelector('dialog[open]') !== null || (now !== null && now !== document.body && usable(now))) return
      const [origin] = trail
      const found =
        origin !== undefined && usable(origin.element)
          ? origin.element
          : trail
              .flatMap(({ parent, index }) =>
                [...parent.children].map((child, at) => ({ child, distance: Math.abs(at - index) })).sort((one, other) => one.distance - other.distance),
              )
              .map(({ child }) => firstUsable(child))
              .find((child) => child !== null)
      if (found instanceof HTMLElement) found.focus()
    }, 0)
  }
}

/**
 * @param {{ role: 'dialog' | 'alertdialog', name: string, body: unknown }} given
 * @returns {HTMLDialogElement} body に足して、モーダルで開いた窓
 */
function openDialog({ role, name, body }) {
  const element = document.createElement('dialog')
  element.className = 'mk-window'
  element.setAttribute('role', role)
  element.setAttribute('aria-label', name)
  render(body, element)
  const back = returning()
  element.addEventListener('close', () => {
    element.remove()
    back()
  })
  document.body.append(element)
  element.showModal()
  element.querySelector('button')?.focus()
  return element
}

/** @returns {{ dialog: NonNullable<MisskeyHost['dialog']>, toast: (text: string) => void }} 窓とトーストの偽物 */
export function fakeWindows() {
  /** @param {string | undefined} title @param {string} text */
  const lines = (title, text) =>
    litHtml`<div class="mk-window-text">${title === undefined ? null : litHtml`<div class="mk-window-title">${title}</div>`}${text.split('\n').map((line) =>
      litHtml`<div>${line}</div>`)}</div>`
  return {
    dialog: {
      confirm: ({ title, text, ok, cancel }) => {
        const words = wordsFor(document.documentElement)
        /** @type {(answer: boolean | null) => void} */
        let answer = () => {}
        const answered = new Promise((resolve) => { answer = resolve })
        const element = openDialog({
          role: 'dialog',
          name: title ?? text,
          body: litHtml`${mark('warn', { html: litHtml })}${lines(title, text)}<form method="dialog" class="mk-window-buttons"><button class="mk-button \
mk-primary" value="agreed">${ok ?? 'OK'}</button><button class="mk-button">${cancel ?? words.cancel}</button></form>`,
        })
        element.addEventListener('close', () => { answer(element.returnValue === 'agreed') })
        return { answered, close: () => { answer(null); element.close() } }
      },
      alert: ({ title, text }) => {
        const words = wordsFor(document.documentElement)
        const element = openDialog({
          role: 'alertdialog',
          name: title ?? text,
          body: litHtml`${mark('error', { html: litHtml })}${lines(title, text)}<form method="dialog" class="mk-window-buttons"><button class="mk-button \
mk-primary">${words.gotIt}</button></form>`,
        })
        const closed = new Promise((resolve) => { element.addEventListener('close', () => { resolve(undefined) }) })
        return { closed, close: () => { element.close() } }
      },
      waiting: ({ label, text }) => {
        const element = openDialog({
          role: 'dialog',
          name: label,
          body: litHtml`<div role="status">${spinner({ html: litHtml, nothing: null }, label)}${text === undefined ? null :
            litHtml`<div>${text}...</div>`}</div>`,
        })
        element.addEventListener('cancel', (event) => { event.preventDefault() })
        return {
          done: (doneLabel) => {
            const shown = doneLabel ?? (document.documentElement.lang.startsWith('ja') ? '完了' : 'Done')
            element.setAttribute('aria-label', shown)
            render(
              litHtml`<div class="mk-window-done" role="status"><i class="ti ti-check" role="img" aria-label=${shown} style="display: inline-block; \
inline-size: 24px; block-size: 24px;"></i></div>`,
              element,
            )
            setTimeout(() => { element.close() }, DONE_SHOWN_IN_MS)
          },
          close: () => { element.close() },
        }
      },
    },
    toast: (text) => {
      const element = document.createElement('div')
      element.className = 'mk-toast'
      element.style.cssText = 'position: fixed; inset-block-start: 50px; inset-inline: 0; margin: auto; inline-size: 300px; pointer-events: none;'
      element.textContent = text
      document.body.append(element)
      setTimeout(() => { element.remove() }, TOAST_SHOWN_IN_MS)
    },
  }
}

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
  /** @type {Map<string, import('../adapter/misskey.contract.js').HostUser>} knowUsers で知らされた利用者 */
  let known = new Map()
  /** @type {Set<{ element: HTMLElement, name: string, props: import('../adapter/misskey.contract.js').PartProps }>} いま貸している部品 */
  const lent = new Set()
  // 自分は、本物と同じに、絵を持つ利用者の情報が在るときだけ知っている
  const userOf = (/** @type {string} */ id) => (user !== null && user.id === id && 'avatarUrl' in user ? user : known.get(id))
  /** @type {Set<() => void>} */
  const tipWatchers = new Set()
  /** ヒントの保存（開き直しても残るように、文書の保存場所。本家の代わり） */
  const TIPS = 'fake:tips'
  const closedTips = () => /** @type {string[]} */ (JSON.parse(globalThis.localStorage?.getItem(TIPS) ?? '[]'))
  const closeTip = (/** @type {string} */ key) => {
    globalThis.localStorage?.setItem(TIPS, JSON.stringify([...closedTips(), key]))
    for (const watcher of [...tipWatchers]) watcher()
  }
  /** @type {NonNullable<MisskeyHost['part']>} */
  const part = (element, name, props) => {
    const found = /** @type {Record<string, any> | undefined} */ (userOf(props.userId))
    if (found === undefined) return null
    const entry = { element, name, props }
    const draw = (/** @type {import('../adapter/misskey.contract.js').PartProps} */ now) => {
      entry.props = now
      const who = /** @type {Record<string, any>} */ (userOf(now.userId) ?? found)
      if (name === 'userName') {
        render(litHtml`<span class="fake-user-name">${who.name ?? who.username}</span>`, element)
        return
      }
      const acct = who.host ? `${who.username}@${who.host}` : who.username
      const image = who.avatarUrl ? litHtml`<img class="fake-avatar" src=${who.avatarUrl} alt="">` : litHtml`<span class="fake-avatar"></span>`
      render(
        now.link ? litHtml`<a href=${`${origin}/@${acct}`} title=${acct} data-preview=${now.preview === true}>${image}</a>` : litHtml`<span>${image}</span>`,
        element,
      )
    }
    lent.add(entry)
    draw(props)
    return { update: draw, remove: () => { lent.delete(entry) } }
  }
  /**
   * 本体の面の持ち主（frontend の honiplug-scope.ts）と同じに、置く先の要素を外したら、中に貸した部品を全部手放す
   * @param {Element} container @param {() => void} unmount @returns {() => void}
   */
  const owning = (container, unmount) => () => {
    const inside = (/** @type {Node | null} */ node) => {
      for (; node !== null; node = node.parentNode ?? (node instanceof ShadowRoot ? node.host : null)) if (node === container) return true
      return false
    }
    for (const entry of [...lent]) if (inside(entry.element)) lent.delete(entry)
    unmount()
  }
  /** @type {NonNullable<MisskeyHost['tips']>} */
  const tips = {
    isClosed: (key) => closedTips().some((closed) => closed === key || closed === '*'),
    close: closeTip,
    closeAll: () => { closeTip('*') },
    watch: (changed) => {
      tipWatchers.add(changed)
      return () => { tipWatchers.delete(changed) }
    },
  }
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
  /** @type {FakeHost['timelineButtons']} */
  const timelineButtons = []
  /** @type {Set<() => void>} このプラグインが切られた時に呼ぶ相手 */
  const disabledWatchers = new Set()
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
  /**
   * @type {Record<keyof import('../adapter/misskey.contract.js').Places,
   *   import('../adapter/misskey.contract.js').PlaceProvider<import('../adapter/misskey.contract.js').HostUser>[]>} 置き場所の名前から、登録へ（登録の順）
   */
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
          indicate: (on) => {
            placed.indicated = on
          },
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
      timelineButton: (button) => {
        calls.push(['timelineButton', button.title])
        const placed = { button, shown: true }
        timelineButtons.push(placed)
        return {
          show: (on) => {
            placed.shown = on
          },
        }
      },
      watchDisabled: (turnedOff) => {
        disabledWatchers.add(turnedOff)
        return () => {
          disabledWatchers.delete(turnedOff)
        }
      },
      animation: () => animation,
      claimAchievement: (name) => {
        calls.push(['claimAchievement', name])
      },
      navigate: (path) => {
        calls.push(['navigate', path])
      },
      part,
      knowUsers: (users) => {
        known = new Map(users.map((found) => [found.id, found]))
      },
      tips,
      ...fakeWindows(),
      // 本体の MkA と同じ: ふつうの click だけを、読み込み直さずに移る（右クリックのメニューは、呼ばれたことを控える）
      openLink: (event, link, path) => {
        if (event.type === 'contextmenu') {
          event.preventDefault()
          event.stopPropagation()
          calls.push(['linkMenu', path])
          return
        }
        if (event.metaKey || event.ctrlKey || event.altKey) return
        event.preventDefault()
        calls.push(['navigate', path])
      },
      ...(plugin === null ? {} : portsOf(plugin)),
    },
    portsOf,
    lent,
    tipWatchers,
    settingsSurfaces,
    timelineButtons,
    openTimelineButton: (container) => {
      const [placed] = timelineButtons
      if (placed === undefined) throw new Error('タイムラインのボタンは、足されていません')
      return owning(container, placed.button.mount(container))
    },
    turnOff: () => {
      for (const watcher of [...disabledWatchers]) watcher()
    },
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
      return owning(container, widget.mount(container))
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
    openPlace: (name, pointed) =>
      places[name].filter((provider) => provider.wants(pointed)).map((provider) => (container) => provider.mount(container, pointed)),
    watchPlace: (name, changed) => {
      for (const provider of places[name]) provider.subscribe?.(changed)
    },
    openNoteMenu: (note, state) => provideNoteMenu?.({ note, state }) ?? [],
    openPage: (path, container) => {
      const page = pages.find((candidate) => candidate.path === path)
      if (page === undefined) throw new Error(`${path} という経路は、登録されていません`)
      return owning(container, page.mount(container))
    },
    follow: ({ session, operation, subject }) => {
      calls.push(['follow', operation])
      settling.push(
        (async () => {
          for await (const element of session.invoke(operation, subject === null ? {} : { [subject.field]: subject.id })) {
            if ('error' in element) {
              const { code, message, origin } = element.error
              return { ok: /** @type {const} */ (false), failure: { code: origin?.code ?? code, id: origin?.id ?? null, message } }
            }
          }
          return { ok: /** @type {const} */ (true) }
        })(),
      )
    },
    outcomes: () => Promise.all(settling),
  }
}
