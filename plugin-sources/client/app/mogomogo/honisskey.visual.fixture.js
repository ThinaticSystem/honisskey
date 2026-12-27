/**
 * モゴモゴのページの中の要素の、置き場所・寸法・文字の大きさ・色・角丸・枠線を、ページの中で測る道具と、元（本物の honisskey）と、こちら（フォークに載せたプラグイン）で測ったものを、要素ごとに並べて比べる道具。
 * 測るのは、ボタン・リンク・選択肢・入力の欄・行・お知らせの箱・アバター・文字（口の外の、文字の行）と、絵（書体の絵 ti-…・口の中の絵文字の絵）・選択肢の丸。
 * 対応づけは、要素の種類と、名前（口の名前・文字。行と、行の中の絵・リンクは、その行の利用者名。絵は、絵の名前と、それを持つ口の名前。丸は、選択肢の名前）。
 * 置き場所は、ページの中身（測った要素の全部を囲む箱）の左上からの距離（ホストの枠 = ナビゲーション・ページの頭・ページの余白の違いを、入れない）。
 * アバターの印（支援技術から隠した箱の中の、絵文字の絵。元の、アバターの音符）は、止まっているもの（動きの設定を切った画面の、右上の 1 つ）だけを、測る（種類 badge。ずれは、すぐ前の、アバターの絵から）。
 * 舞っている印は、置き場所・傾き・濃さが、時とともに変わるので、測らない（在ること・数・1 周の長さ・動きは、歩の控えの「アバターの印」「印の動き」が取る）。
 * 送っていない最初の画面に、全部が見えているか（seen）と、まん中が、ほかのものの下に在るか（covered）も、要素ごとに取る。
 * どのページにも残る面（元の、浮いたプレイヤー）を測るときは、面の箱そのもの（box。背景・角丸・枠線・影）も測り、箱の、画面の端からの距離（frame）を取る。
 * ホストの画面の中の所（利用者のページの頭の、操作の並び・利用者の小窓）を測るときは、影の木の中の要素も測る。操作の並びは、写真の箱の端からの距離（placed）も取る。
 * 小窓は、中の全部を測る。小窓の、利用者の名前・説明・数は、本家が描くもので、サーバーに居る利用者の中身が、側で違うので、名前が中身から決まる種類（文字・リンク・アバター）は、
 * 名前ではなく、文書の順で対にして（ordered）、置き場所・寸法・見た目を比べる。名前（中身）の違いは、対ごとに、別に数える（比べる相手の事情）。数字は、桁の形で控える。
 * 「使い勝手に差が出ない違い」の物差しは、この下の USABILITY の 1 か所（仮。依頼主が決める）
 */

/**
 * @typedef {'button' | 'link' | 'option' | 'field' | 'row' | 'notice' | 'avatar' | 'text' | 'icon' | 'mark' | 'box' | 'badge'} Kind
 *   要素の種類（icon は、絵。mark は、選択肢の丸。box は、どのページにも残る面の箱。badge は、アバターの、止まった印）
 * @typedef {object} Measured 測った要素 1 つ
 * @property {Kind} kind
 * @property {string} name 対応づけの名前
 * @property {string} role 口の役割（role 属性。無ければ、要素の名前か、input の type）
 * @property {number} x ページの中身の左からの距離（px。小数 1 桁）
 * @property {number} y ページの中身の上からの距離
 * @property {number} w 幅
 * @property {number} h 高さ
 * @property {string} fontSize 文字の大きさ（計算された値。書体の絵は、字そのもの = ::before の大きさ）
 * @property {string} fontWeight 文字の太さ
 * @property {string} color 文字の色
 * @property {string} background 背景（色。絵 = グラデーションが在れば、それ）
 * @property {string} radius 角丸（左上。アバターは、同じ大きさで切り抜いている祖先のものも見る）
 * @property {number} seq 文書の中の順（読む順・Tab の順）
 * @property {string} [border] 枠線（上の辺の「幅 種類 色」。無ければ none）。見た目を合わせる回（2026-12-24）から取っている（その前の控え = 元の「無効」の場面には、無い）
 * @property {boolean} [seen] 送っていない最初の画面に、全部が入っているか（表示領域と、切り取る祖先の箱の内）。同じ回から
 * @property {boolean} [covered] まん中が、ほかのもの（浮いた区画など）の下に在るか。同じ回から
 * @property {string} [shadow] 影（box-shadow）。面の箱だけが、持つ
 * @typedef {{ left: number, top: number, right: number, bottom: number }} Frame 面の箱の、画面（表示領域）の、左・上・右・下の端からの距離（px。小数 1 桁）
 * @typedef {{ region: { x: number, y: number, w: number, h: number }, viewport: number, viewportHeight?: number, elements: Measured[], frame?: Frame, placed?: Frame, ordered?: true }} Measurement
 *   場面 1 つの分。region は、ページの中身（測った要素の全部を囲む箱）の、表示領域の中の置き場所と寸法。frame は、どのページにも残る面を測ったときだけ、持つ。
 *   placed は、測った中身（region）の、外の箱（against で渡した、ホストの画面の箱）の、左・上・右・下の端からの距離。ordered は、名前が中身から決まる種類を、文書の順で対にする場面
 */

/** 「使い勝手に差が出ない違い」の、仮の物差し（依頼主の仮の決定: 2026-12-24）。変えるのは、ここだけ */
export const USABILITY = Object.freeze({
  /** 押せる所（ボタン・リンク・選択肢）の、幅と高さの下限（px）。元が、これより小さければ、元の大きさ */
  minTargetInPx: 24,
  /** 押せる所の、幅と高さが、元の何倍以上か */
  minRatioToSource: 0.8,
  /** 置き場所のずれが、元の要素の、幅（横のずれ）・高さ（縦のずれ）の何倍以内か */
  maxShiftRatio: 0.5,
  /** ずれを、どこから測るか。region は、ページの中身の左上から（上の要素の高さの違いが、下の要素に積もる）。previous は、同じ場面の、1 つ前の対の要素から（その場の、並びのずれだけ） */
  shiftFrom: /** @type {'region' | 'previous'} */ ('previous'),
  /** この px 以内の違いは、同じと見る */
  sameWithinPx: 1,
  /** 絵・選択肢の丸・アバター（押す所では、ない）の、幅と高さが、元の何倍から何倍までか */
  pictureRatioToSource: /** @type {readonly [number, number]} */ (Object.freeze([0.8, 1.25])),
})

/** 押せる所の種類 */
const PRESSABLE = new Set(['button', 'link', 'option', 'field'])
/** 大きさを、元と比べる、押す所でない種類 */
const PICTURES = new Set(['icon', 'mark', 'avatar', 'badge'])
/** 最初の画面に見えている数を、数える種類（行と、押せる所） */
const COUNTED_IN_VIEW = /** @type {const} */ ({ 行: ['row'], 口: ['button', 'link', 'option', 'field'] })
const STYLE = /** @type {const} */ (['fontSize', 'fontWeight', 'color', 'background', 'radius', 'border', 'shadow'])
/** 自分の文字を持たない種類で、比べない見た目（文字の色・大きさは、中の文字の側で比べる。絵だけのリンクの文字の色は、見えない） */
const UNSEEN = /** @type {Readonly<Record<string, readonly string[]>>} */ (Object.freeze({
  avatar: ['fontSize', 'fontWeight', 'color', 'background'], row: ['fontSize', 'fontWeight', 'color'], link: ['fontSize', 'fontWeight', 'color'],
  // 面の箱は、背景・角丸・枠線・影だけ（文字の色・大きさは、中の文字の側で比べる）
  box: ['fontSize', 'fontWeight', 'color'],
  // 丸は、背景・角丸・枠線だけ（文字を持たない）。書体の絵は、太さを持たない。絵文字の絵（img）は、文字の大きさ・色を持たない（寸法で比べる）
  mark: ['fontSize', 'fontWeight', 'color'], icon: ['fontWeight'], 'icon img': ['fontSize', 'fontWeight', 'color', 'background'],
  // アバターの印は、絵文字の絵。文字の大きさ（印の大きさを決める）は、比べる。太さ・色・背景は、見えない
  badge: ['fontWeight', 'color', 'background'],
}))
/** @param {Measured} element @returns {readonly string[]} その要素では、比べない見た目 */
const unseenOf = (element) => UNSEEN[`${element.kind} ${element.role}`] ?? UNSEEN[element.kind] ?? []
/**
 * 名前の違う口の、対応づけ（元の「種類 名前」→ こちらの「種類 名前」）。こちらが、読み上げの名前を付けている口。この対は、「使い勝手に差が出ない」の印に、入れない
 * @type {Readonly<Record<string, string>>}
 */
const RENAMED = Object.freeze({ 'button ': 'button メニュー', 'icon ti-dots @ ': 'icon ti-dots @ メニュー' })

/**
 * ページの中で動く、測る関数（page.evaluate に渡す）。
 * @param {{ root: string, notices: string[], frame?: string, deep?: boolean, only?: readonly string[], boxed?: boolean, ordered?: boolean, against?: string, inside?: string }} given
 *   root は、測る区画のセレクター。notices は、お知らせの箱の文（その文を持つ、背景か枠の在る箱を、お知らせの箱として測る）。
 *   frame は、どのページにも残る面を測るときの、面の箱のセレクター（区画そのものか、その中の、初めのもの）。
 *   deep が真なら、区画の中の、影の木の中の要素も、測る（ホストの画面の中の所を測るとき: こちらの口は、ホストの要素の中の、面の影の木に在る）。
 *   only は、測る種類（省くと、全部）。boxed が真なら、区画そのものを、箱（種類 box）として測る（画面の端からの距離 = frame は、取らない）。
 *   ordered が真なら、ホストが描く、サーバーの中身を見せる所（比べるときに、文字・リンク・アバター・行を、文書の順で対にする。名前の中の数字は、桁の形 = # にする）。
 *   against は、区画を含む、外の箱のセレクター（区画から、いちばん近い祖先）。測った中身の、その箱の端からの距離（placed）を取る。
 *   inside は、区画の中（影の木の中も）の、箱のセレクター。その箱の中の要素だけを測る（こちらの窓は、ホストの要素の中の、面の影の木に在って、文書からは、じかに指せない。区画を、置く先の要素にして、窓だけを測る）
 * @returns {Measurement | null} 区画が無ければ null
 */
export function measureInPage({ root, notices, frame, deep = false, only, boxed = false, ordered = false, against, inside }) {
  // 影の木の中の所（こちらの、設定の折りたたみ）は、読む道具（honiplugWalk）の探し方で
  const host = /** @type {Element | null} */ (document.querySelector(root) ?? Reflect.get(globalThis, 'honiplugWalk')?.find(root) ?? null)
  if (host === null) return null
  const scope = host.shadowRoot ?? host
  const box = host.shadowRoot === null ? host : host.shadowRoot.firstElementChild
  if (!(box instanceof HTMLElement)) return null
  /** @param {string | null | undefined} text */
  const tidy = (text) => (text ?? '').replace(/[\uE000-\uF8FF]/gu, '').replace(/\s+/g, ' ').trim()
  /** @param {number} value */
  const round = (value) => Math.round(value * 10) / 10
  /** @param {Element} element */
  const visible = (element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden'
  /** @param {Element} element */
  const textOf = (element) => tidy(element instanceof HTMLElement ? element.innerText : element.textContent)
  /** @param {Element} element */
  const roleOf = (element) => element.getAttribute('role') ?? (element instanceof HTMLInputElement ? element.type : element.localName)
  /** @param {ParentNode} tree @returns {Element[]} 中の要素の全部（影の木の中も。文書の順） */
  const within = (tree) => [...tree.querySelectorAll('*')].flatMap((element) => [element, ...(element.shadowRoot === null ? [] : within(element.shadowRoot))])
  const everything = (deep ? within(scope) : [...scope.querySelectorAll('*')]).filter(visible)
  /** @param {Element} element @returns {Element | null} 親（影の木の根からは、その持ち主へ） */
  const parentOf = (element) => {
    if (element.parentElement !== null) return element.parentElement
    const tree = element.getRootNode()
    return tree instanceof ShadowRoot ? tree.host : null
  }
  /** @param {Element} ancestor @param {Element} element @returns {boolean} ancestor が、element か、その祖先か（影の木の境界を越えて） */
  const above = (ancestor, element) => {
    for (let found = /** @type {Element | null} */ (element); found !== null; found = parentOf(found)) if (found === ancestor) return true
    return false
  }
  const holder = inside === undefined ? null : everything.find((element) => element.matches(inside)) ?? null
  const all = inside === undefined ? everything : everything.filter((element) => holder !== null && element !== holder && above(holder, element))
  /** @param {Element} element @returns {boolean} 支援技術から隠した箱の中か（その箱そのものも）。影の木の中も測るときは、木の持ち主へ遡る（こちらの、アバターの印の絵は、隠した箱の、影の木の中に在る） */
  const hiddenFromReaders = (element) => {
    for (let found = /** @type {Element | null} */ (element); found !== null; found = deep ? parentOf(found) : found.parentElement) if (found.getAttribute('aria-hidden') === 'true') return true
    return false
  }
  /** @param {Element} element @param {DOMRect} rect @returns {boolean} 送っていない画面に、全部が入っているか（表示領域と、はみ出しを切り取る祖先の、中身の箱の内） */
  const withinFirstView = (element, rect) => {
    const view = { top: 0, left: 0, bottom: innerHeight, right: innerWidth }
    for (let holder = parentOf(element); holder !== null; holder = parentOf(holder)) {
      const held = getComputedStyle(holder)
      if (!/auto|scroll|hidden|clip/.test(`${held.overflowX} ${held.overflowY}`)) continue
      const outer = holder.getBoundingClientRect()
      view.top = Math.max(view.top, outer.top + holder.clientTop)
      view.left = Math.max(view.left, outer.left + holder.clientLeft)
      view.bottom = Math.min(view.bottom, outer.top + holder.clientTop + holder.clientHeight)
      view.right = Math.min(view.right, outer.left + holder.clientLeft + holder.clientWidth)
    }
    return rect.top >= view.top - 0.5 && rect.left >= view.left - 0.5 && rect.bottom <= view.bottom + 0.5 && rect.right <= view.right + 0.5
  }

  // 行: 利用者名（@…）の文字から、絵（img）を持つ、いちばん近い祖先
  /** @type {Map<Element, string>} */
  const rows = new Map()
  for (const element of all) {
    const text = textOf(element)
    if (!/^@[\w.-]+$/.test(text) || [...element.children].some((child) => textOf(child) === text)) continue
    let row = element.parentElement
    while (row !== null && row !== box && row.querySelector('img') === null) row = row.parentElement
    if (row !== null && row !== box) rows.set(row, text)
  }
  /** @param {Element} element @returns {string | null} その要素が入っている行の、利用者名 */
  const rowOf = (element) => {
    for (const [row, name] of rows) if (row.contains(element)) return name
    return null
  }

  /** @type {Measured[]} */
  const elements = []
  /** @type {Set<Element>} */
  const taken = new Set()
  /** @param {Element} element @param {Kind} kind @param {string} name @param {Element} [placed] 文書の中の順を、この要素の所とする（影の木の中の要素を測るとき、その木の持ち主を渡す）。省くと、要素そのもの */
  const add = (element, kind, name, placed = element) => {
    if (taken.has(element)) return
    taken.add(element)
    const rect = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    let radius = style.borderTopLeftRadius
    // アバターの丸は、絵そのものか、同じ大きさで切り抜いている祖先が持つ
    for (let holder = element.parentElement; kind === 'avatar' && parseFloat(radius) === 0 && holder !== null && holder !== box; holder = holder.parentElement) {
      const outer = holder.getBoundingClientRect()
      if (Math.abs(outer.width - rect.width) > 1 || Math.abs(outer.height - rect.height) > 1) break
      radius = getComputedStyle(holder).borderTopLeftRadius
    }
    // 書体の絵の大きさは、字そのもの（::before）の大きさ
    const glyph = kind === 'icon' && element.localName === 'i' ? getComputedStyle(element, '::before') : null
    const cx = rect.x + rect.width / 2
    const cy = rect.y + rect.height / 2
    /** @type {Element | null} まん中に在る、いちばん上の要素（影の木の中まで） */
    let hit = document.elementFromPoint(cx, cy)
    for (let inner = hit?.shadowRoot?.elementFromPoint(cx, cy) ?? null; inner !== null && inner !== hit; inner = hit?.shadowRoot?.elementFromPoint(cx, cy) ?? null) hit = inner
    elements.push({
      ...(kind === 'box' ? { shadow: style.boxShadow } : {}),
      // サーバーの中身を見せる所では、名前の中の数字（ノートの数など。回ごとに変わる）を、桁の形にする
      kind, name: ordered && (kind === 'text' || kind === 'link' || kind === 'avatar' || kind === 'row') ? name.replace(/\d/g, '#') : name, role: roleOf(element), x: rect.x, y: rect.y, w: round(rect.width), h: round(rect.height),
      fontSize: glyph !== null && glyph.content !== 'none' ? glyph.fontSize : style.fontSize, fontWeight: style.fontWeight, color: style.color,
      background: style.backgroundImage !== 'none' ? style.backgroundImage : style.backgroundColor, radius, seq: all.indexOf(placed),
      border: parseFloat(style.borderTopWidth) === 0 || style.borderTopStyle === 'none' ? 'none' : `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
      seen: withinFirstView(element, rect),
      covered: hit !== null && !above(hit, element) && !above(element, hit),
    })
  }

  /** @param {Element} element @returns {string} 絵を持つ口の名前を、添えたもの（口の外の絵は、何も添えない） */
  const heldBy = (element) => {
    const control = element.closest('button, [role="button"], a[href], label, [role="checkbox"], [role="radio"]')
    return control === null ? '' : ` @ ${tidy(control.getAttribute('aria-label')) || textOf(control)}`
  }
  /** @param {Element} option 選択肢の箱。中の丸（まるい枠線を持つ、初めの要素）を測る */
  const addMark = (option) => {
    const mark = [...option.querySelectorAll('*')].filter(visible).find((inner) => {
      const style = getComputedStyle(inner)
      const rect = inner.getBoundingClientRect()
      const radius = style.borderTopLeftRadius
      const round = radius.endsWith('%') ? parseFloat(radius) >= 50 : parseFloat(radius) >= Math.min(rect.width, rect.height) / 2 - 0.5
      return !(inner instanceof HTMLInputElement) && inner.localName !== 'i' && parseFloat(style.borderTopWidth) > 0 && round && rect.width > 4 && rect.width < 40
    })
    if (mark !== undefined) add(mark, 'mark', textOf(option))
  }
  // 面の箱（名前は、区画の名前）
  const framed = frame === undefined ? null : host.matches(frame) ? host : scope.querySelector(frame)
  if (framed !== null) add(framed, 'box', tidy(framed.getAttribute('aria-label')))
  if (boxed) add(host, 'box', tidy(host.getAttribute('aria-label')))
  for (const [row, name] of rows) add(row, 'row', name)
  // アバターの、止まった印（支援技術から隠した箱の中の、絵文字の絵を 1 つ持つ印のうち、動いていないもの）。印が、箱の影の木の中に在る側（こちら）は、その中を読む。名前は、絵の名前と、行の利用者名。
  // ほかの要素より先に取る（影の木の中も測るとき、こちらの印の絵を、アバターの絵と取り違えない）。並びは、あとで、文書の順に直す
  for (const holder of all) {
    if (!holder.matches('div[aria-hidden="true"]')) continue
    for (const item of (holder.shadowRoot ?? holder).children) {
      const picture = item.localName === 'span' ? item.querySelector(':scope > img') : null
      if (!(picture instanceof HTMLImageElement) || getComputedStyle(item).animationName !== 'none') continue
      add(picture, 'badge', `${new URL(picture.src, location.href).pathname.split('/').at(-1)} @ ${rowOf(holder) ?? '自分'}`, holder)
    }
  }
  for (const element of all) {
    if (element.matches('[role="checkbox"], [role="radio"]')) {
      add(element, 'option', textOf(element))
      addMark(element)
    } else if (element instanceof HTMLInputElement && element.type === 'radio') {
      const option = element.closest('[role="checkbox"], [role="radio"], label') ?? element
      if (!taken.has(option)) {
        add(option, 'option', textOf(option))
        addMark(option)
      }
      // 対応づけと、役割は、選択肢の箱で。箱の中の input は、別には、測らない
      taken.add(element)
    } else if (element.localName === 'i' && [...element.classList].some((name) => name.startsWith('ti-'))) add(element, 'icon', `${[...element.classList].find((name) => name.startsWith('ti-'))}${heldBy(element)}`)
    // 口の中の絵（絵文字の絵）。アバターの音符（支援技術から隠した箱の中）は、口の中に無いので、当たらない
    else if (element instanceof HTMLImageElement && element.closest('button, [role="button"]') !== null) add(element, 'icon', `${new URL(element.src, location.href).pathname.split('/').at(-1)}${heldBy(element)}`)
    else if (element.matches('input, select, textarea')) add(element, 'field', tidy(element.getAttribute('aria-label') ?? element.getAttribute('placeholder')))
    else if (element.matches('button, [role="button"]')) add(element, 'button', tidy(element.getAttribute('aria-label')) || textOf(element))
    else if (element instanceof HTMLAnchorElement && element.hasAttribute('href')) add(element, 'link', rowOf(element) ?? (tidy(element.getAttribute('aria-label')) || textOf(element) || tidy(element.getAttribute('title'))))
    else if (element instanceof HTMLImageElement && element.closest('button, [role="checkbox"], [role="radio"], label') === null && !hiddenFromReaders(element)) add(element, 'avatar', rowOf(element) ?? '自分')
  }
  for (const notice of notices) {
    const holder = all.filter((element) => textOf(element).includes(notice)).at(-1)
    /** @type {Element | null} */
    let found = holder ?? null
    while (found !== null && found !== box) {
      const style = getComputedStyle(found)
      if (!/rgba\(\d+, \d+, \d+, 0\)|transparent/.test(style.backgroundColor) || style.backgroundImage !== 'none' || parseFloat(style.borderTopWidth) > 0) break
      found = found.parentElement
    }
    if (found !== null && found !== box) add(found, 'notice', notice.slice(0, 16))
  }
  for (const element of all) {
    if (taken.has(element) || element.closest('button, [role="button"], a[href], [role="checkbox"], [role="radio"], label') !== null || hiddenFromReaders(element)) continue
    const own = tidy([...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join(''))
    if (own !== '') add(element, 'text', own.slice(0, 40))
  }
  if (only !== undefined) for (let index = elements.length - 1; index >= 0; index -= 1) if (!only.includes(elements[index].kind)) elements.splice(index, 1)
  if (elements.length === 0) return { region: { x: 0, y: 0, w: 0, h: 0 }, viewport: innerWidth, viewportHeight: innerHeight, elements }
  const left = Math.min(...elements.map((element) => element.x))
  const top = Math.min(...elements.map((element) => element.y))
  const region = { x: round(left), y: round(top), w: round(Math.max(...elements.map((element) => element.x + element.w)) - left), h: round(Math.max(...elements.map((element) => element.y + element.h)) - top) }
  for (const element of elements) {
    element.x = round(element.x - left)
    element.y = round(element.y - top)
  }
  elements.sort((first, second) => first.seq - second.seq)
  const around = against === undefined ? null : host.closest(against)?.getBoundingClientRect() ?? null
  /** @type {Measurement} */
  const measurement = {
    region, viewport: innerWidth, viewportHeight: innerHeight, elements, ...(ordered ? { ordered: true } : {}),
    ...(around === null ? {} : { placed: { left: round(region.x - around.left), top: round(region.y - around.top), right: round(around.right - (region.x + region.w)), bottom: round(around.bottom - (region.y + region.h)) } }),
  }
  if (framed === null) return measurement
  const outer = framed.getBoundingClientRect()
  return { ...measurement, frame: { left: round(outer.left), top: round(outer.top), right: round(innerWidth - outer.right), bottom: round(innerHeight - outer.bottom) } }
}

/**
 * @typedef {'same' | 'usability' | 'beyond' | 'improved'} Verdict
 *   same: 置き場所も寸法も、同じ（sameWithinPx 以内）。usability: 違うが、物差しの内（使い勝手に差が出ない違い）。beyond: 物差しの外。
 *   improved: こちらが、口の役割か名前を、読み上げのために変えている対（印に、入れない。置き場所と寸法の数字は、出す）
 * @typedef {object} Pair 対の要素 1 つ
 * @property {string} key 「種類 名前」（同じものが続けば、#2…）
 * @property {Measured} source 元
 * @property {Measured} ours こちら
 * @property {{ dx: number, dy: number, dw: number, dh: number }} delta こちら − 元（置き場所は、USABILITY.shiftFrom から測ったもの）
 * @property {{ from: string, source: number, ours: number } | null} gap 上の空き: 元の側で、すぐ上に在る対の要素（from）の下端から、この要素の上端までの距離（元・こちら）。上に、対の要素が無ければ null
 * @property {Verdict} verdict
 * @property {string[]} failed 物差しの、外れた決まり（size・shift・order）
 * @property {(typeof STYLE)[number][]} style 違っていた見た目（fontSize・fontWeight・color・background・radius・border）
 * @property {[string, string]} [content] 文書の順で対にした要素の、名前（元、こちら）が違うとき（サーバーの中身の違い。比べる相手の事情）
 * @typedef {Record<keyof typeof COUNTED_IN_VIEW, number>} InView 送っていない最初の画面に、全部が見えている、行と、口の数
 * @typedef {{ source: InView, ours: InView, uncovered: { source: InView, ours: InView } } | null} FirstView
 *   最初の画面に、全部が入っている数（source・ours）と、そのうち、まん中が、ほかのもの（浮いた区画など）の下に無い数（uncovered）。どちらかの側が、取っていない控えなら null
 * @typedef {{ pairs: Pair[], onlySource: string[], onlyOurs: string[], region: { source: Measurement['region'], ours: Measurement['region'] }, firstView: FirstView }} SceneComparison
 */

/** 名前が、中身（サーバーに居る利用者の、名前・説明・数・絵）から決まる種類。ホストが描く、サーバーの中身を見せる所（ordered の場面）では、名前ではなく、文書の順で対にする */
const NAMED_BY_CONTENT = new Set(['text', 'link', 'avatar', 'row'])

/**
 * @param {readonly Measured[]} elements
 * @param {boolean} [ordered] 名前が中身から決まる種類を、文書の順（種類ごとの、何番めか）で鍵にするか
 * @returns {Map<string, Measured>} 「種類 名前」から、要素へ。同じ鍵が続けば、#2… を付ける。ordered のとき、名前が中身から決まる種類は「種類 （n 番め）」
 */
function keyed(elements, ordered = false) {
  /** @type {Map<string, Measured>} */
  const map = new Map()
  /** @type {Map<string, number>} */
  const seen = new Map()
  for (const element of [...elements].sort((first, second) => first.seq - second.seq)) {
    const base = ordered && NAMED_BY_CONTENT.has(element.kind) ? `${element.kind} （文書の順）` : `${element.kind} ${element.name}`
    const count = (seen.get(base) ?? 0) + 1
    seen.set(base, count)
    map.set(count === 1 ? base : `${base} #${count}`, element)
  }
  return map
}

/** @param {number} value @returns {number} 小数 1 桁（-0 は、0 にする: 記録の JSON は、-0 を持てない） */
const round = (value) => Math.round(value * 10) / 10 + 0

/**
 * 場面 1 つの、元と、こちらの、測ったものを、要素ごとに並べて比べる。
 * @param {Measurement} source 元
 * @param {Measurement} ours こちら
 * @param {typeof USABILITY['shiftFrom']} [shiftFrom] ずれを、どこから測るか。省くと、物差しのもの
 * @returns {SceneComparison}
 */
export function compareScene(source, ours, shiftFrom = USABILITY.shiftFrom) {
  // 絵と、丸を取る前の控え（元の「無効」の場面）とは、絵と、丸を、比べない（片方にだけ在る、とも数えない）
  const legacy = [source, ours].some((measured) => measured.elements.some((element) => element.seen === undefined))
  const comparable = (/** @type {Measurement} */ measured) => (legacy ? measured.elements.filter((element) => element.kind !== 'icon' && element.kind !== 'mark') : measured.elements)
  // どちらの側も、サーバーの中身を見せる所として測った場面だけ、名前が中身から決まる種類を、文書の順で対にする
  const ordered = source.ordered === true && ours.ordered === true
  const theirs = keyed(comparable(source), ordered)
  const mine = keyed(comparable(ours), ordered)
  /** @type {{ key: string, source: Measured, ours: Measured, renamed: boolean }[]} */
  const matched = []
  /** @type {Set<string>} */
  const usedOurs = new Set()
  for (const [key, element] of theirs) {
    const renamed = !mine.has(key) && Object.hasOwn(RENAMED, key) && mine.has(RENAMED[key])
    const other = mine.get(renamed ? RENAMED[key] : key)
    if (other === undefined) continue
    usedOurs.add(renamed ? RENAMED[key] : key)
    matched.push({ key, source: element, ours: other, renamed })
  }
  // 並びの順: 押せる所の対を、元の文書の順と、こちらの文書の順で、それぞれ順位にして、順位の違うものを、外れとする
  const pressable = matched.filter((pair) => PRESSABLE.has(pair.source.kind))
  const rankSource = new Map([...pressable].sort((left, right) => left.source.seq - right.source.seq).map((pair, index) => [pair.key, index]))
  const rankOurs = new Map([...pressable].sort((left, right) => left.ours.seq - right.ours.seq).map((pair, index) => [pair.key, index]))
  const sortedSource = [...matched].sort((left, right) => left.source.seq - right.source.seq)
  /** @type {Pair[]} */
  const pairs = []
  /** @type {{ source: Measured, ours: Measured } | null} 1 つ前の対（絵と、丸は、起点にしない: 口や文字の、すぐ前に在る、中の絵から測ると、絵の大きさの違いが、次の要素のずれになる） */
  let previous = null
  sortedSource.forEach((pair) => {
    const from = shiftFrom === 'previous' && previous !== null ? previous : { source: { x: 0, y: 0 }, ours: { x: 0, y: 0 } }
    const delta = {
      dx: round((pair.ours.x - from.ours.x) - (pair.source.x - from.source.x)), dy: round((pair.ours.y - from.ours.y) - (pair.source.y - from.source.y)),
      dw: round(pair.ours.w - pair.source.w), dh: round(pair.ours.h - pair.source.h),
    }
    if (pair.source.kind !== 'icon' && pair.source.kind !== 'mark') previous = pair
    // 上の空き: 元の側で、この要素より上で終わる対のうち、下端が、いちばん近いもの（同じ下端なら、文書の順で、あとのもの）から
    const upper = sortedSource.filter((other) => other !== pair && other.source.y + other.source.h <= pair.source.y + USABILITY.sameWithinPx)
      .reduce((/** @type {typeof pair | null} */ nearest, other) => (nearest === null || other.source.y + other.source.h >= nearest.source.y + nearest.source.h ? other : nearest), null)
    const gap = upper === null ? null : { from: upper.key, source: round(pair.source.y - (upper.source.y + upper.source.h)), ours: round(pair.ours.y - (upper.ours.y + upper.ours.h)) }
    /** @type {string[]} */
    const failed = []
    const kept = (/** @type {number} */ mineSize, /** @type {number} */ theirSize) => mineSize >= Math.min(USABILITY.minTargetInPx, theirSize) - USABILITY.sameWithinPx && mineSize >= theirSize * USABILITY.minRatioToSource
    const [least, most] = USABILITY.pictureRatioToSource
    const alike = (/** @type {number} */ mineSize, /** @type {number} */ theirSize) => Math.abs(mineSize - theirSize) <= USABILITY.sameWithinPx || (mineSize >= theirSize * least && mineSize <= theirSize * most)
    if (PRESSABLE.has(pair.source.kind) && !(kept(pair.ours.w, pair.source.w) && kept(pair.ours.h, pair.source.h))) failed.push('size')
    if (PICTURES.has(pair.source.kind) && !(alike(pair.ours.w, pair.source.w) && alike(pair.ours.h, pair.source.h))) failed.push('size')
    if (Math.abs(delta.dx) > pair.source.w * USABILITY.maxShiftRatio || Math.abs(delta.dy) > pair.source.h * USABILITY.maxShiftRatio) failed.push('shift')
    if (rankSource.get(pair.key) !== rankOurs.get(pair.key)) failed.push('order')
    const same = Object.values(delta).every((value) => Math.abs(value) <= USABILITY.sameWithinPx)
    // 名前を変えた口の、中の絵（名前は、口の名前を借りているだけ）は、印に入れる
    const improved = PRESSABLE.has(pair.source.kind) && (pair.renamed || pair.source.role !== pair.ours.role)
    const style = STYLE.filter((property) => {
      const [theirs, mine] = [pair.source[property], pair.ours[property]]
      // 取っていない控え（枠線を取る前の、元の「無効」の場面）とは、比べない
      if (theirs === undefined || mine === undefined || unseenOf(pair.source).includes(property)) return false
      return property === 'fontSize' || property === 'radius' ? theirs.endsWith('%') !== mine.endsWith('%') || Math.abs(parseFloat(theirs) - parseFloat(mine)) > 0.5 : theirs !== mine
    })
    pairs.push({
      key: pair.key, source: pair.source, ours: pair.ours, delta, gap, verdict: improved ? 'improved' : same ? 'same' : failed.length === 0 ? 'usability' : 'beyond', failed, style,
      ...(ordered && NAMED_BY_CONTENT.has(pair.source.kind) && pair.source.name !== pair.ours.name ? { content: /** @type {[string, string]} */ ([pair.source.name, pair.ours.name]) } : {}),
    })
  })
  /** @param {readonly Measured[]} elements @param {boolean} uncovered @returns {InView} */
  const inView = (elements, uncovered) => /** @type {InView} */ (Object.fromEntries(Object.entries(COUNTED_IN_VIEW).map(([name, kinds]) => [name,
    elements.filter((element) => /** @type {readonly string[]} */ (kinds).includes(element.kind) && element.seen === true && !(uncovered && element.covered === true)).length])))
  return {
    pairs,
    onlySource: [...theirs.keys()].filter((key) => !matched.some((pair) => pair.key === key)),
    onlyOurs: [...mine.keys()].filter((key) => !usedOurs.has(key)),
    region: { source: source.region, ours: ours.region },
    firstView: legacy ? null : { source: inView(source.elements, false), ours: inView(ours.elements, false), uncovered: { source: inView(source.elements, true), ours: inView(ours.elements, true) } },
  }
}
