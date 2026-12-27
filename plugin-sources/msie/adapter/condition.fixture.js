/**
 * テスト用の小さな定義: ものを指す入力の条件を、画面で確かめるためのもの。題材を持たない。
 * cabinet（書類棚）は、ファイルとフォルダー（どちらも、もの）の一覧と、条件の付いた操作を持つ。
 * - 画像として見る: 1つ目のもの（ファイル）に条件がある（種類が image/ で始まる）。ファイルの所のボタンになる
 * - 移す: 2つ目のもの（移す先のフォルダー）に条件がある（固定されていない、空きがある）。ファイルの所のフォームの、選ぶ部品になる。
 *   「空きがある」は、項目どうしを比べるので、形を狭めるだけでは書けず、check(説明文, 関数) で書く
 * - 固定する: フォルダーに条件がある（固定されていない）。固定すると、そのフォルダーは、移す先に選べなくなる
 * 試し書き（第4版）: booth（券売所）は、時計を状態にした定義。券（もの）には期限があり、期限の前の券だけを使える。同じ条件を、2通りに書いてある。
 * - 使う: 時刻の状態に依る derived（形を狭めたスキーマを返す）。タイマーが、時刻の状態を読み直す操作を呼ぶと、通知が出て、描画の側の条件が変わる。
 *   試し書き（第5版）: 時刻の状態は、時計を、じかに読む。実行は、条件を作り直すので、タイマーを待たずに、その時の時刻で断る
 * - 使う（check）: check の関数が、時計を、じかに読む。時計が進んでも、状態は変わらず、通知は出ない
 */
import { z } from 'zod'
import { app, check, derived, operation, present, reread, state } from '../core/index.js'
import { entity, fields, id, ref } from '../schema/zod.js'

const folder = entity('folder', fields({
  id: id('フォルダーID'),
  locked: z.boolean().meta({ title: '固定' }),
  count: z.int().min(0).meta({ title: '入っている数' }),
  capacity: z.int().min(0).meta({ title: '入る数' }),
}))

const file = entity('file', fields({
  id: id('ファイルID'),
  kind: z.string().meta({ title: '種類' }),
  folder: z.string().nullable().meta({ title: '入っているフォルダー' }),
}))

export const cabinet = app('cabinet', () => {
  /** @type {{ id: string, locked: boolean, count: number, capacity: number }[]} */
  let folders = [
    { id: 'open', locked: false, count: 0, capacity: 2 }, { id: 'sealed', locked: true, count: 0, capacity: 2 },
    { id: 'full', locked: false, count: 2, capacity: 2 }, { id: 'packed', locked: true, count: 1, capacity: 1 },
  ]
  /** @type {{ id: string, kind: string, folder: string | null }[]} */
  let files = [{ id: 'photo', kind: 'image/png', folder: null }, { id: 'memo', kind: 'text/plain', folder: null }]

  present(state('files', z.array(file), { read: () => files }), { name: 'ファイル' })
  present(state('folders', z.array(folder), { read: () => folders }), { name: 'フォルダー' })
  present(operation('show', {
    input: fields({ file: ref(file, 'ファイル', z.object({ kind: z.string().startsWith('image/') })) }),
    changes: [],
    yields: z.string().meta({ title: '見たファイル' }),
    run: ({ file: shown }) => /** @type {{ id: string }} */ (shown).id,
  }), { name: '画像として見る' })
  present(operation('move', {
    input: fields({ file: ref(file, 'ファイル'), folder: ref(folder, '移す先', z.object({ locked: z.literal(false) }), check('空きがある', (found) => found.count < found.capacity)) }),
    changes: [file, folder],
    run: ({ file: moved, folder: destination }) => {
      const to = /** @type {{ id: string }} */ (destination).id
      files = files.map((found) => (found.id === /** @type {{ id: string }} */ (moved).id ? { ...found, folder: to } : found))
      folders = folders.map((found) => (found.id === to ? { ...found, count: found.count + 1 } : found))
    },
  }), { name: '移す' })
  present(operation('lock', {
    input: fields({ folder: ref(folder, 'フォルダー', z.object({ locked: z.literal(false) })) }),
    changes: [folder],
    run: ({ folder: locked }) => {
      folders = folders.map((found) => (found.id === /** @type {{ id: string }} */ (locked).id ? { ...found, locked: true } : found))
    },
  }), { name: '固定する' })
})

const ticket = entity('ticket', fields({ id: id('券ID'), expiresAt: z.int().meta({ title: '期限' }) }))

/**
 * @typedef {object} BoothInfra
 * @property {() => number} clock 現在時刻
 * @property {(callback: () => Promise<unknown>) => void} every callback を呼び続けるタイマー。callback の Promise は拒否されない
 */

export const booth = app('booth', (/** @type {BoothInfra} */ { clock, every }) => {
  const tickets = [{ id: 'soon', expiresAt: 150 }, { id: 'later', expiresAt: 900 }]
  // 試し書き（第5版）: 時刻は、時計を、じかに読む状態。実行のときは、条件を作り直すので、その時の時刻で断る。
  // 描画の側（押せるか、表現）は、覚えた条件を使うので、時計が進んだことは、タイマーが、読み直しの操作（tick）で知らせる
  const now = state('now', z.int().meta({ title: '時刻' }), { read: clock })
  const unexpired = derived([now], ([current]) => z.object({ expiresAt: z.int().gt(/** @type {number} */ (current)) }))
  /** @param {Record<string, unknown>} input @returns {string} */
  const used = (input) => /** @type {{ id: string }} */ (input.ticket).id

  present(state('tickets', z.array(ticket), { read: () => tickets }), { name: '券' })
  present(now, { name: '時刻' })
  present(operation('use', {
    input: fields({ ticket: ref(ticket, '券', unexpired) }),
    changes: [],
    yields: z.string().meta({ title: '使った券' }),
    run: used,
  }), { name: '使う' })
  present(operation('useByCheck', {
    input: fields({ ticket: ref(ticket, '券', check('期限の前', (found) => found.expiresAt > clock())) }),
    changes: [],
    yields: z.string().meta({ title: '使った券' }),
    run: used,
  }), { name: '使う（check）' })
  // だれにも present せず、タイマーだけが内部から呼ぶ。時刻の状態を、読み直したことにする（時計は、外で進む）
  const tick = operation('tick', { changes: [reread(now)], run: () => {} })
  every(() => tick.invoke())
})
