/**
 * モゴモゴのページの、元（本物の honisskey）の控えと、こちら（フォークに載せたプラグイン）の控えから、違いを数える道具と、見た目の表を作る道具。通信しない（取ってある控えだけを読む）。
 * honisskey.test.js（記録と一致することを見る）と、tools/honisskey-ref/classify-differences.mjs（記録を書く）が使う。
 * 数え方は、プレビューの比べ（page.fixture.js の countedDifferences）と同じ: 取ったものごとに、片方にだけ在る行を、1 つずつ。両方に在る行の、並びの違いは、別に 1 つ。
 * 違うのは、比べる相手が、動かして取った本物の控えそのもの、ということ（本家の部品への読み替え = shims.fixture.js は、通さない）
 */
import { USABILITY, compareScene } from './honisskey.visual.fixture.js'
import { differencesBetween } from './walk.fixture.js'

/**
 * @typedef {import('./honisskey.fixture.js').WidthRecord} WidthRecord
 * @typedef {Omit<import('./walk.fixture.js').Difference, 'side'> & { side: 'source' | 'ours' | 'both', widths: string, where: 'page' | 'outside' }} Counted
 *   数えた違い 1 つ。widths は、その違いが出た幅（「390・1280」「390」「1280」）。where は、モゴモゴのページの中（page）か、外（outside。ホストの枠・浮いた区画）か
 */

/** 違いの、わけ。a こちらの部品、b 宣言の語が足りない、c ホストの入口の枠が無い、d 比べる相手の事情（版の違い・取り方の事情） */
export const REASONS = Object.freeze(['a', 'b', 'c', 'd'])
/** ページの外を取った控えの、取ったものの名前 */
const OUTSIDE = 'ページの外'
/** 見た目の数に入れる、主な場面（画像の名前） */
export const MAIN_SCENES = Object.freeze(['idle', 'live', 'empty', 'listen-only', 'not-available', 'speak-only', 'disabled', 'player',
  'user-header', 'user-header-listening', 'user-header-idle', 'user-header-own', 'user-popup', 'user-popup-listening', 'widget', 'widget-listening', 'widget-empty',
  'admin-user-idle', 'admin-user-live', 'admin-user-confirm', 'admin-user-stopped', 'management', 'management-modified', 'management-unusable',
  'settings-closed-reminder', 'settings-closed-status', 'settings-open-reminder', 'settings-open-status', 'settings-reminder-off', 'settings-typed', 'settings-saved', 'settings-status-off', 'settings-limited',
  // 途中の知らせの回: つながりの乱れた面・終わりの知らせのトースト・断られる値の窓
  'player-reconnecting', 'player-unreachable', 'toast-ended', 'settings-refused'])
/**
 * 動きの設定（アニメーション）を切った場面（画像の名前）。見た目の数には、アバターの、止まった印（種類 badge）だけを、別に数える（ほかの要素は、主な場面と同じものなので、2 度は、数えない）。
 * 終わりの 3 つは、ホストが描くアバター（利用者のページの頭の帯・頭の箱・小窓）の印。アバターの絵（種類 avatar）と、印だけを測った場面
 */
export const MOTIONLESS_SCENES = Object.freeze(['idle-still', 'live-still', 'player-still', 'user-band-still', 'user-profile-still', 'user-popup-still'])

/**
 * 元の控えと、こちらの控えの、違いを数える。幅 390 と 1280 で、同じ違いは、1 つと数える（widths に、両方を書く）。片方の幅にだけ出る違いは、その幅を書く。
 * @param {Record<string, WidthRecord>} source 元（幅ごと）
 * @param {Record<string, WidthRecord>} ours こちら（幅ごと）
 * @returns {Counted[]}
 */
export function countDifferences(source, ours) {
  const [narrow, wide] = Object.keys(source)
  const key = (/** @type {import('./walk.fixture.js').Difference} */ difference) => JSON.stringify([difference.scene, difference.kind, difference.side, difference.text])
  const atWide = differencesBetween(source[wide].channels, ours[wide].channels)
  /** @type {Map<string, number>} 幅の広い側の違い（違いごとの、残りの数） */
  const left = new Map()
  for (const difference of atWide) left.set(key(difference), (left.get(key(difference)) ?? 0) + 1)
  const where = (/** @type {import('./walk.fixture.js').Difference} */ difference) => (difference.kind.startsWith(OUTSIDE) ? 'outside' : 'page')
  return [
    ...differencesBetween(source[narrow].channels, ours[narrow].channels).map((difference) => {
      const remaining = left.get(key(difference)) ?? 0
      if (remaining > 0) left.set(key(difference), remaining - 1)
      return /** @type {Counted} */ ({ ...difference, widths: remaining > 0 ? `${narrow}・${wide}` : narrow, where: where(difference) })
    }),
    ...atWide.filter((difference) => {
      const remaining = left.get(key(difference)) ?? 0
      if (remaining > 0) left.set(key(difference), remaining - 1)
      return remaining > 0
    }).map((difference) => /** @type {Counted} */ ({ ...difference, widths: wide, where: where(difference) })),
  ]
}

/**
 * @typedef {object} Row 見た目の表の 1 行（対の要素 1 つ）
 * @property {string} key 「種類 名前」
 * @property {import('./honisskey.visual.fixture.js').Verdict} verdict
 * @property {string[]} failed 物差しの、外れた決まり
 * @property {[number, number, number, number]} source 元の、x・y・幅・高さ
 * @property {[number, number, number, number]} ours こちらの、x・y・幅・高さ
 * @property {[number, number, number, number]} delta こちら − 元の、x・y・幅・高さ
 * @property {Record<string, [string, string]>} style 違っていた見た目（元、こちら）
 * @property {[string, number, number] | null} gap 上の空き（すぐ上の対の要素、元、こちら）。上に、対の要素が無ければ null
 * @property {[string, string]} [content] 文書の順で対にした要素の、名前（元、こちら）が違うとき（サーバーの中身の違い）
 * @typedef {{ region: { source: [number, number], ours: [number, number] }, firstView: import('./honisskey.visual.fixture.js').FirstView, rows: Row[], onlySource: string[], onlyOurs: string[],
 *   frame?: { source: [number, number, number, number], ours: [number, number, number, number] }, placed?: { source: [number, number, number, number], ours: [number, number, number, number] } }} SceneTable
 *   region は、ページの区画の、幅と高さ。firstView は、送っていない最初の画面に、全部が見えている、行と口の数。
 *   frame は、どのページにも残る面の箱の、画面の、左・上・右・下の端からの距離（面を測った場面だけが、持つ）。
 *   placed は、ホストの画面の中の所（利用者の頭の、操作の並び）の、外の箱（写真の箱）の、左・上・右・下の端からの距離（その所を測った場面だけが、持つ）
 * @typedef {Record<string, number>} Tally
 */

/**
 * 見た目の表。場面（画像の名前）と幅ごとに、対の要素を並べる。数は、主な場面（MAIN_SCENES）の分。
 * @param {Record<string, WidthRecord>} source 元（幅ごと）
 * @param {Record<string, WidthRecord>} ours こちら（幅ごと）
 * @returns {{ '物差し': typeof USABILITY, '数': { 全部: Tally, 種類ごと: Record<string, Tally>, 見た目の違い: Tally, 上の空き: Tally, 最初の画面: { 場面: number, 取っていない: string[], '入っている行・口の数が違う': string[], 'ほかのものの下に無い数が違う': string[] }, 'ページの中身の高さ（こちら − 元）': Record<string, number>, '面の箱の置き場所（画面の端からの距離）': { 場面: number, '同じ（1px 以内）': number, 違う: string[] }, 'ホストの画面の中の所の置き場所（外の箱の端からの距離）': { 場面: number, '同じ（1px 以内）': number, 違う: string[] }, '中身（名前）の違う対（サーバーの中身。比べる相手の事情）': number, 'アバターの、止まった印（動きを切った場面）': Tally, 'ホストが描くアバター（動きを切った場面。印の、すぐ前の絵）': Tally }, scenes: Record<string, SceneTable> }}
 */
export function tableOf(source, ours) {
  /** @type {Record<string, SceneTable>} */
  const scenes = {}
  const tally = () => ({ 対: 0, 同じ: 0, '使い勝手に差が出ない違い': 0, 物差しの外: 0, '読み上げを良くしている口（印の外）': 0, 元にだけ: 0, こちらにだけ: 0 })
  const all = tally()
  /** @type {Record<string, Tally>} */
  const kinds = {}
  /** @type {Tally} */
  const styles = { '見た目（文字の大きさ・太さ・色・背景・角丸・枠線）の違う対': 0 }
  /** @type {Tally} 上の空き（すぐ上の対の要素の下端からの距離）の違い */
  const gaps = { 対: 0, '同じ（1px 以内）': 0, '4px 以内': 0, '4px より大きい': 0 }
  const firstViews = { 場面: 0, 取っていない: /** @type {string[]} */ ([]), '入っている行・口の数が違う': /** @type {string[]} */ ([]), 'ほかのものの下に無い数が違う': /** @type {string[]} */ ([]) }
  /** @type {Record<string, number>} */
  const heights = {}
  const frames = { 場面: 0, '同じ（1px 以内）': 0, 違う: /** @type {string[]} */ ([]) }
  const places = { 場面: 0, '同じ（1px 以内）': 0, 違う: /** @type {string[]} */ ([]) }
  let contents = 0
  const badges = tally()
  const hostAvatars = tally()
  const EDGES = /** @type {const} */ (['left', 'top', 'right', 'bottom'])
  const round = (/** @type {number} */ value) => Math.round(value * 10) / 10 + 0
  const NAMES = /** @type {const} */ ({ same: '同じ', usability: '使い勝手に差が出ない違い', beyond: '物差しの外', improved: '読み上げを良くしている口（印の外）' })
  for (const [width, record] of Object.entries(source)) {
    for (const [scene, measured] of Object.entries(record.visual)) {
      const mine = ours[width]?.visual[scene]
      if (mine === undefined) continue
      const compared = compareScene(measured, mine)
      scenes[`${scene}-${width}`] = {
        region: { source: [measured.region.w, measured.region.h], ours: [mine.region.w, mine.region.h] },
        firstView: compared.firstView,
        rows: compared.pairs.map((pair) => ({
          key: pair.key, verdict: pair.verdict, failed: pair.failed,
          source: [pair.source.x, pair.source.y, pair.source.w, pair.source.h], ours: [pair.ours.x, pair.ours.y, pair.ours.w, pair.ours.h],
          delta: [pair.delta.dx, pair.delta.dy, pair.delta.dw, pair.delta.dh],
          style: Object.fromEntries(pair.style.map((property) => [property, [pair.source[property] ?? '', pair.ours[property] ?? '']])),
          gap: pair.gap === null ? null : [pair.gap.from, pair.gap.source, pair.gap.ours],
          ...(pair.content === undefined ? {} : { content: pair.content }),
        })),
        onlySource: compared.onlySource,
        onlyOurs: compared.onlyOurs,
      }
      if (measured.frame !== undefined && mine.frame !== undefined) {
        const [theirs, own] = [measured.frame, mine.frame]
        scenes[`${scene}-${width}`].frame = { source: [theirs.left, theirs.top, theirs.right, theirs.bottom], ours: [own.left, own.top, own.right, own.bottom] }
        const same = EDGES.every((edge) => Math.abs(own[edge] - theirs[edge]) <= USABILITY.sameWithinPx)
        frames['場面'] += 1
        if (same) frames['同じ（1px 以内）'] += 1
        else frames['違う'].push(`${scene}-${width}`)
      }
      if (measured.placed !== undefined && mine.placed !== undefined) {
        const [theirs, own] = [measured.placed, mine.placed]
        scenes[`${scene}-${width}`].placed = { source: [theirs.left, theirs.top, theirs.right, theirs.bottom], ours: [own.left, own.top, own.right, own.bottom] }
        places['場面'] += 1
        if (EDGES.every((edge) => Math.abs(own[edge] - theirs[edge]) <= USABILITY.sameWithinPx)) places['同じ（1px 以内）'] += 1
        else places['違う'].push(`${scene}-${width}`)
      }
      if (MOTIONLESS_SCENES.includes(scene)) {
        for (const pair of compared.pairs.filter((found) => found.source.kind === 'badge')) {
          badges['対'] += 1
          badges[NAMES[pair.verdict]] += 1
        }
        badges['元にだけ'] += compared.onlySource.filter((key) => key.startsWith('badge ')).length
        badges['こちらにだけ'] += compared.onlyOurs.filter((key) => key.startsWith('badge ')).length
        // ホストが描くアバターだけを測った場面（利用者の頭の帯・頭の箱・小窓）は、アバターの絵も、数える（主な場面では、測っていない）
        if (scene.startsWith('user-')) {
          for (const pair of compared.pairs.filter((found) => found.source.kind === 'avatar')) {
            hostAvatars['対'] += 1
            hostAvatars[NAMES[pair.verdict]] += 1
          }
          hostAvatars['元にだけ'] += compared.onlySource.filter((key) => key.startsWith('avatar ')).length
          hostAvatars['こちらにだけ'] += compared.onlyOurs.filter((key) => key.startsWith('avatar ')).length
        }
      }
      if (!MAIN_SCENES.includes(scene)) continue
      heights[`${scene}-${width}`] = round(mine.region.h - measured.region.h)
      firstViews['場面'] += 1
      if (compared.firstView === null) firstViews['取っていない'].push(`${scene}-${width}`)
      else {
        const { source: theirs, ours: own, uncovered } = compared.firstView
        if (JSON.stringify(theirs) !== JSON.stringify(own)) firstViews['入っている行・口の数が違う'].push(`${scene}-${width}`)
        if (JSON.stringify(uncovered.source) !== JSON.stringify(uncovered.ours)) firstViews['ほかのものの下に無い数が違う'].push(`${scene}-${width}`)
      }
      for (const pair of compared.pairs) {
        if (pair.gap !== null) {
          const apart = Math.abs(pair.gap.ours - pair.gap.source)
          gaps['対'] += 1
          gaps[apart <= USABILITY.sameWithinPx ? '同じ（1px 以内）' : apart <= 4 ? '4px 以内' : '4px より大きい'] += 1
        }
        const kind = (kinds[pair.source.kind] ??= tally())
        for (const counted of [all, kind]) {
          counted['対'] += 1
          counted[NAMES[pair.verdict]] += 1
        }
        if (pair.content !== undefined) contents += 1
        if (pair.style.length > 0) {
          styles['見た目（文字の大きさ・太さ・色・背景・角丸・枠線）の違う対'] += 1
          for (const property of pair.style) styles[property] = (styles[property] ?? 0) + 1
        }
      }
      for (const [side, keys] of /** @type {const} */ ([['元にだけ', compared.onlySource], ['こちらにだけ', compared.onlyOurs]])) {
        all[side] += keys.length
        for (const found of keys) (kinds[found.split(' ')[0]] ??= tally())[side] += 1
      }
    }
  }
  return { 物差し: USABILITY, 数: { 全部: all, 種類ごと: kinds, 見た目の違い: styles, 上の空き: gaps, 最初の画面: firstViews, 'ページの中身の高さ（こちら − 元）': heights, '面の箱の置き場所（画面の端からの距離）': frames, 'ホストの画面の中の所の置き場所（外の箱の端からの距離）': places, '中身（名前）の違う対（サーバーの中身。比べる相手の事情）': contents, 'アバターの、止まった印（動きを切った場面）': badges, 'ホストが描くアバター（動きを切った場面。印の、すぐ前の絵）': hostAvatars }, scenes }
}
