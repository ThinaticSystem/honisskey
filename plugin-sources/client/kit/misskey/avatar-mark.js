/**
 * アバターの印（Misskey の語彙の avatarMark）。顔の絵の上に、作者が指した絵文字を重ねる、飾り。こちらの部品が描く顔（parts.js の avatar）と、
 * ホストが描くアバターの上の置き場所（ホストの口 place の avatar。組み立てる側が、Misskey のアダプターへ、placeAvatarMarks を渡す）が、同じ関数で描く。
 * 本家には、アバターに絵文字を舞わせる部品が無い。動きと寸法は、元の画面（honisskey の feature/mogomogo）の、ただ 1 つの実物
 * components/MkMogomogoNotes.vue（と utility/mogomogo/note-spawn.ts）を、絵文字を引数にして写した。本家の Vue の部品は、動かしていない。
 *
 * - 動きの設定が入: 絵文字 1 つにつき、2 つの印が、アバターの上の縁から湧いて、左右に揺れながら上へ飛んで、消える（3.6 秒で 1 周。等間隔に湧く。1 周ごとに、湧く位置と動きを選び直す）。
 *   ブラウザーが、動きを控える設定（prefers-reduced-motion）なら、舞う印は、出さない（元と同じ）
 * - 動きの設定が切: アバターの右上に、絵文字を 1 つ、置く
 * - 動きの設定は、ホストの口（animation）。読むのは、描くとき（kit/misskey/motion.js）
 * - 飾りなので、支援技術から隠し（aria-hidden）、押せず（pointer-events: none）、文字として選べない
 * - 1 つのアバターに載せる絵文字は、AVATAR_MARKS_MAX 種類まで（同じ絵文字は、1 つに数える。越えた分は、出さない）
 * - 絵文字は、Twemoji の絵（本家のサーバーが配る。mark.js の twemojiPath）。NOTE: shortcut: 利用者の、絵文字の様式の設定（Fluent・OS）には、従わない。ホストの口に、様式を渡す道を足すときに、直す
 * - 印の箱は、自分の影の木を持つ（CSS を、面の影の木にも、ホストの文書にも、頼らない。どちらに置かれても、同じに描く）
 * NOTE: 名前は仮
 */
import { twemojiPath } from './mark.js'
import { moves } from './motion.js'
import { avatarMarkOf } from './vocabulary.js'

/** 1 つのアバターに載せる、絵文字の種類の上限 */
export const AVATAR_MARKS_MAX = 2
/** 1 周のあいだに湧く印の数（絵文字 1 つにつき）。見えている時間は、1 周の 8 割ほどなので、いつも 1〜2 個が見える（元の count の既定） */
const NOTES_PER_MARK = 2
/** 1 つの印が、湧いてから消えるまでの秒数。全部同じにして、湧く順を保つ */
const DURATION_IN_S = 3.6
/** 湧く位置の、横幅の半分（アバターの幅に対する %） */
const SPAWN_HALF_WIDTH = 42
/** まん中ほど、上から湧かせて、アバターの丸みに沿わせる（アバターの高さに対する %） */
const SPAWN_LIFT = 18
/** 続けて湧く印の、位置の間（-1〜1 の中で）。近い位置から続けて出ると、固まって見える */
const SPAWN_MIN_GAP = 0.7

/**
 * 印つきの項目（表示名と値の組か、形）の並びから、アバターに載せる絵文字を読む。同じ絵文字は、1 つにして、上限までで切る。
 * @param {readonly { readonly extensions?: Readonly<Record<string, Readonly<Record<string, unknown>>>> }[]} marked
 * @returns {string[]}
 */
export const avatarMarksOf = (marked) => [...new Set(marked.flatMap((one) => avatarMarkOf(one) ?? []))].slice(0, AVATAR_MARKS_MAX)

/**
 * 印の箱の影の木の CSS。写した元（元の木の packages/frontend/src/components/MkMogomogoNotes.vue）:
 * - 箱: .root（アバターと同じ大きさで重ねる。z-index 3 = 絵とオンラインの印より上。大きさを、中の印が聞ける = container-type: size）
 * - 動き: @keyframes mogomogoFloat（6 つの区切り。透明から湧いて、揺れながら 3.2em 上へ）
 * - 印の大きさ: .note・.badge の font-size（アバターの短い辺の 40%。8px〜20px）。元とわざと違う所: 大きいアバターでは、20px で止めず、短い辺の 28% まで大きくする
 * - 舞う印: .note（上から 30% の高さ − 持ち上げ、まん中 + 湧く位置。影つき）。動きを控える設定では、出さない
 * - 絵文字: .emoji（高さ 1em の箱）
 * - 止まった印: .badge（右上に、0.2em はみ出す）。2 つめは、その左に並べる（元には無い。1 つなら、元と同じ所）
 */
const CSS = `
:host { position: absolute; inset: 0; z-index: 3; pointer-events: none; user-select: none; -webkit-user-select: none; container-type: size; }
@keyframes float {
  0% { opacity: 0; transform: translate(0, 0) rotate(0deg) scale(calc(var(--size) * 0.4)); }
  15% { opacity: 1; }
  30% { transform: translate(calc(var(--x) * 0.3 + var(--sway)), -0.9em) rotate(calc(var(--rotate) * 0.3)) scale(var(--size)); }
  55% { transform: translate(calc(var(--x) * 0.6 - var(--sway)), -1.8em) rotate(calc(var(--rotate) * -0.4)) scale(var(--size)); }
  80% { opacity: 0.9; transform: translate(calc(var(--x) * 0.85 + var(--sway)), -2.6em) rotate(var(--rotate)) scale(var(--size)); }
  100% { opacity: 0; transform: translate(var(--x), -3.2em) rotate(calc(var(--rotate) * 0.6)) scale(calc(var(--size) * 0.8)); }
}
.note, .badge { font-size: clamp(8px, 40cqmin, max(20px, 28cqmin)); }
.note {
  position: absolute; top: calc(30% - var(--lift, 0cqh)); left: calc(50% + var(--start, 0cqw)); margin-left: -0.5em; line-height: 1; opacity: 0;
  animation-name: float; animation-timing-function: ease-out; animation-iteration-count: infinite; will-change: transform, opacity;
  filter: drop-shadow(0 0 2px rgba(0, 0, 0, 0.25));
}
.emoji { display: block; height: 1em; }
.badge { position: absolute; top: -0.2em; right: calc(-0.2em + var(--nth, 0) * 1.1em); line-height: 1; }
@media (prefers-reduced-motion: reduce) { .note { display: none; } }
`

/** @type {WeakMap<Document, CSSStyleSheet>} 文書ごとの、印の箱の CSS（どの箱も、同じものを使う） */
const sheets = new WeakMap()

/** @param {Document} document @returns {CSSStyleSheet} */
function sheetFor(document) {
  const known = sheets.get(document)
  if (known !== undefined) return known
  const Sheet = document.defaultView?.CSSStyleSheet ?? CSSStyleSheet
  const sheet = new Sheet()
  sheet.replaceSync(CSS)
  sheets.set(document, sheet)
  return sheet
}

/**
 * 湧く位置（-1 = 左の端 〜 1 = 右の端）を選ぶ関数を作る。直前に選んだ位置から、SPAWN_MIN_GAP より離れた所だけを選ぶ（元の createSpawnPicker）。
 * @param {() => number} random 0 以上 1 未満の乱数
 * @returns {() => number}
 */
export function spawnPicker(random) {
  /** @type {number | null} */
  let last = null
  return () => {
    let next = random() * 2 - 1
    if (last !== null && Math.abs(next - last) < SPAWN_MIN_GAP) {
      // 直前の位置から離れた範囲（左の残りと、右の残り）だけで、選び直す
      const left = Math.max(0, last - SPAWN_MIN_GAP + 1)
      const right = Math.max(0, 1 - (last + SPAWN_MIN_GAP))
      const chosen = random() * (left + right)
      next = chosen < left ? -1 + chosen : last + SPAWN_MIN_GAP + (chosen - left)
    }
    last = next
    return next
  }
}

/**
 * 舞う印 1 つの、湧く位置と動きを、選び直す（1 周ごと）。湧いた側へ、外向きに飛ぶ（まん中の近くは、どちらへも）。
 * @param {HTMLElement} note
 * @param {() => number} pickStart
 * @param {() => number} random
 */
function respawn(note, pickStart, random) {
  const start = pickStart()
  const side = Math.abs(start) < 0.15 ? (random() < 0.5 ? -1 : 1) : Math.sign(start)
  note.style.setProperty('--start', `${start * SPAWN_HALF_WIDTH}cqw`)
  note.style.setProperty('--lift', `${(1 - start ** 2) * SPAWN_LIFT}cqh`)
  note.style.setProperty('--x', `${side * (0.4 + random() * 1.0)}em`)
  note.style.setProperty('--sway', `${0.15 + random() * 0.3}em`)
  note.style.setProperty('--rotate', `${side * (10 + random() * 25)}deg`)
  note.style.setProperty('--size', `${0.75 + random() * 0.5}`)
}

/** @param {Document} document @param {string} emoji @returns {HTMLImageElement} 絵文字の絵。飾り（名前を持たない） */
function pictureOf(document, emoji) {
  const picture = document.createElement('img')
  picture.className = 'emoji'
  picture.src = twemojiPath(emoji)
  picture.alt = ''
  picture.decoding = 'async'
  picture.draggable = false
  return picture
}

/** @type {WeakMap<Element, string>} 印の箱から、いま描いてあるもの（動かすかと、絵文字の並び）へ。同じなら、描き直さない（動きを、頭へ戻さない） */
const drawn = new WeakMap()

/**
 * 印の箱の中を描く。箱は、アバターと同じ大きさの箱（position が static でないもの）の、子に置いた要素。箱そのものの置き方（重ねる・隠す・押せない）も、ここが決める。
 * 同じ箱に、同じ絵文字で、もう描いてあれば、何もしない。
 * @param {HTMLElement} box 印の箱
 * @param {readonly string[]} emojis 載せる絵文字（avatarMarksOf の答え）
 * @param {() => number} [random] 0 以上 1 未満の乱数。省くと Math.random
 */
export function drawAvatarMarks(box, emojis, random = Math.random) {
  const animated = moves()
  const key = `${animated ? 'moving' : 'still'} ${emojis.join(' ')}`
  if (drawn.get(box) === key) return
  drawn.set(box, key)
  const document = box.ownerDocument
  box.setAttribute('aria-hidden', 'true')
  const tree = box.shadowRoot ?? box.attachShadow({ mode: 'open' })
  tree.adoptedStyleSheets = [sheetFor(document)]
  if (!animated) {
    tree.replaceChildren(...emojis.map((emoji, nth) => {
      const badge = document.createElement('span')
      badge.className = 'badge'
      if (nth > 0) badge.style.setProperty('--nth', String(nth))
      badge.append(pictureOf(document, emoji))
      return badge
    }))
    return
  }
  const pickStart = spawnPicker(random)
  const total = emojis.length * NOTES_PER_MARK
  // 絵文字を、かわるがわる、等間隔に湧かせる
  tree.replaceChildren(...Array.from({ length: total }, (_, index) => {
    const note = document.createElement('span')
    note.className = 'note'
    note.style.animationDelay = `${(DURATION_IN_S / total) * index}s`
    note.style.animationDuration = `${DURATION_IN_S}s`
    respawn(note, pickStart, random)
    note.addEventListener('animationiteration', () => { respawn(note, pickStart, random) })
    note.append(pictureOf(document, emojis[index % emojis.length]))
    return note
  }))
}

/**
 * 置く先の要素（ホストが、アバターに重ねて用意した要素）に、印を描く。Misskey のアダプターの、印を描くポート（Assembly の avatarMark）。
 * @param {Element} container 置く先の要素
 * @param {readonly { readonly extensions?: Readonly<Record<string, Readonly<Record<string, unknown>>>> }[]} marked そのアバターの利用者について、真になっている、印つきの項目
 * @returns {() => void} 外す関数
 */
export function placeAvatarMarks(container, marked) {
  const box = container.ownerDocument.createElement('div')
  container.append(box)
  drawAvatarMarks(box, avatarMarksOf(marked))
  return () => { box.remove() }
}
