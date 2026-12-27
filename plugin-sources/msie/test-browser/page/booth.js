/**
 * テスト用のページ: adapter/condition.fixture.js の小さな定義 booth（時計を状態にした券売所）。時計とタイマーは、テストが進める。
 * testControl.advance で時計だけを進め（時刻の状態は、読めば新しい値だが、通知は出ず、覚えた条件も変わらない）、testControl.tick でタイマーを1回分だけ呼ぶ（通知が出て、覚えた条件が変わる）。
 * testControl.can は、コアに、その券を、その操作で使えるかを聞く（画面に描いてあるものとは、別に）。
 */
import { booth } from '../../adapter/condition.fixture.js'
import { start } from './observe.js'

let time = 100
/** @type {(() => Promise<unknown>)[]} */
const timers = []
const definition = booth({ clock: () => time, every: (callback) => { timers.push(callback) } })
const asking = definition.connect({ kind: 'person', client: null, identity: null })

globalThis.testControl = {
  /** @param {number} to */
  advance: (to) => { time = to },
  tick: async () => { await Promise.all(timers.map((timer) => timer())) },
  /** @param {string} name @param {string} ticket */
  can: (name, ticket) => asking.can(name, { ticket }),
}
globalThis.started = start(definition)
