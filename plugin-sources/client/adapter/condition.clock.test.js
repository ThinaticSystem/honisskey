/**
 * 試し書き（第4版）: 時刻の条件を、時計の状態に依る derived で書いたときと、check の関数が時計をじかに読むときの、違いの仕様。
 * 小さな定義（condition.fixture.js の booth）を使う。時計は、テストが進める。タイマーの1回分は、tick で呼ぶ。
 * - derived: タイマーが、時刻の状態を読み直す操作を呼んだときに、通知が出て、描画の側（押せるか、指せるもの、表現）の条件が変わる。それまでは、古い時刻の条件のまま
 * - check: 時計が進むと、すぐに、コアの答えが変わる（実行は断る）。ただし、通知は出ない（画面は、描き直されない）
 * 試し書き（第5版）: 実行は、derived の条件を作り直す。時刻の状態は、時計をじかに読むので、時計だけが進んだあとの実行は、タイマーを待たずに、その時の時刻で断る
 * （押せるかの答えは、古いまま、食い違う）。
 * 画面のボタンが押せなくなることは、dom.condition.test.js が、実際のブラウザーで確かめる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { narrowingsOf } from '../core/index.js'
import { cli } from './cli.js'
import { runCli } from './arranged.fixture.js'
import { booth } from './condition.fixture.js'

const person = { kind: 'person', client: null, identity: null }

/** 時計とタイマーを、テストが進める券売所。notices は、変更の通知の回数 */
const assemble = () => {
  let time = 100
  /** @type {(() => Promise<unknown>)[]} */
  const timers = []
  const definition = booth({ clock: () => time, every: (callback) => { timers.push(callback) } })
  const session = definition.connect(person)
  const seen = { notices: 0 }
  session.subscribe(() => { seen.notices += 1 })
  return {
    definition,
    session,
    seen,
    /** @param {number} to */
    advance: (to) => { time = to },
    tick: () => Promise.all(timers.map((timer) => timer())),
  }
}

/** @param {import('../core/app.js').Session} session @param {string} name @param {unknown} input */
async function finish(session, name, input) {
  let last = null
  for await (const element of session.invoke(name, input)) last = element
  assert.ok(last !== null)
  return last
}

/** @param {import('../core/app.js').Session} session @returns {unknown} 使う（derived）の、表現に出ている条件 */
const shown = (session) => {
  const view = session.describe().find((candidate) => candidate.name === 'use')
  assert.ok(view?.type === 'operation')
  return narrowingsOf(/** @type {import('../core/standard.js').JsonSchema} */ (/** @type {import('../core/app.js').EntityRefView} */ (view.refs.ticket).condition))
}

describe('時刻の条件: 時計の状態に依る derived と、時計をじかに読む check', () => {
  test('期限の前は、どちらの書き方でも、どちらの券も使える。derived の条件は、表現に、その時の時刻で出る', () => {
    const { session } = assemble()

    assert.deepEqual([session.candidates('use', 'ticket'), session.candidates('useByCheck', 'ticket')], [['soon', 'later'], ['soon', 'later']])
    assert.deepEqual(shown(session), [{ key: 'expiresAt', kind: 'range', exclusiveMinimum: 100 }])
  })

  test('時計だけが進んだ（タイマーは、まだ呼ばれていない）: 通知は出ない。check は、押せるかも、実行も、すぐに断る。derived は、押せるかと、指せるものと、表現は、古い時刻の条件のままだが、実行は、作り直した条件で断り、文言に、その時の時刻が入る', async () => {
    const { session, seen, advance } = assemble()
    session.candidates('use', 'ticket')

    advance(200)

    assert.equal(seen.notices, 0)
    assert.deepEqual([session.can('use', { ticket: 'soon' }), session.can('useByCheck', { ticket: 'soon' })], [true, false])
    assert.deepEqual([session.candidates('use', 'ticket'), shown(session)], [['soon', 'later'], [{ key: 'expiresAt', kind: 'range', exclusiveMinimum: 100 }]])
    assert.deepEqual(await finish(session, 'use', { ticket: 'soon' }), {
      last: true,
      error: {
        code: 'unavailable',
        message: '指したものは、条件「期限 が 200 より大きい」に合いません',
        issues: [{ path: ['ticket', 'expiresAt'], message: '条件「期限 が 200 より大きい」に合いません', narrowing: { key: 'expiresAt', kind: 'range', exclusiveMinimum: 200 } }],
      },
    }, '期限（150）を過ぎた券は、タイマーを待たずに、断る')
    assert.deepEqual(await finish(session, 'use', { ticket: 'later' }), { last: true, value: 'later' })
    assert.equal(session.can('use', { ticket: 'soon' }), true, '実行が断ったあとも、押せるかの答えは、古いまま（実行は、覚えた条件を変えない）')
    assert.deepEqual(await finish(session, 'useByCheck', { ticket: 'soon' }), {
      last: true,
      error: { code: 'unavailable', message: '指したものは、条件「期限の前」に合いません', issues: [{ path: ['ticket'], message: '条件「期限の前」に合いません', check: '期限の前' }] },
    })
  })

  test('タイマーが、時刻の状態を読み直す操作を呼ぶと、通知が出て、描画の側の条件も変わり、期限を過ぎた券は、指せず、断る文言に、その時刻が入る', async () => {
    const { session, seen, advance, tick } = assemble()
    session.candidates('use', 'ticket')
    advance(200)

    await tick()

    assert.equal(seen.notices, 1)
    assert.deepEqual([session.read('now'), session.candidates('use', 'ticket'), session.can('use', { ticket: 'soon' })], [{ ok: true, value: 200 }, ['later'], false])
    assert.deepEqual(shown(session), [{ key: 'expiresAt', kind: 'range', exclusiveMinimum: 200 }])
    assert.deepEqual(await finish(session, 'use', { ticket: 'soon' }), {
      last: true,
      error: {
        code: 'unavailable',
        message: '指したものは、条件「期限 が 200 より大きい」に合いません',
        issues: [{ path: ['ticket', 'expiresAt'], message: '条件「期限 が 200 より大きい」に合いません', narrowing: { key: 'expiresAt', kind: 'range', exclusiveMinimum: 200 } }],
      },
    })
  })

  test('cli のヘルプには、derived の条件が、ヘルプを出した時の時刻で出て、check の条件は、説明文だけが出る', async () => {
    const { definition, advance, tick } = assemble()
    /** @returns {Promise<string[]>} ヘルプの、券を指す引数の行 */
    const lines = async () => (await runCli(cli, definition, [])).stdout.split('\n').filter((line) => line.includes('--ticket:')).map((line) => line.trim())

    const before = await lines()
    advance(200)
    await tick()

    assert.deepEqual(before, ['--ticket: 券（tickets にあるもの。条件: 期限 が 100 より大きい）', '--ticket: 券（tickets にあるもの。条件: 期限の前）'])
    assert.deepEqual(await lines(), ['--ticket: 券（tickets にあるもの。条件: 期限 が 200 より大きい）', '--ticket: 券（tickets にあるもの。条件: 期限の前）'])
  })
})
