/**
 * 要求を減らす仕組み（試し書き: 語の一式・段 4a）の仕様。作者の語は、足していない。
 * - 直 1: 新しくない（古くなった）覚えの値は、条件を確かめるのに使わない。条件が掛かるときは、コアが、実行の前に読んでから確かめる。指す入力の解決には、使ってよい
 * - 減 1: 断られた操作は、何も古くしない（入力の検証・実行条件・指したものの条件・確かめの断りと、作者の断り）。ほかの例外（failed）は、前と同じ（古くする）。
 *   あとの直し: 状態のせいの、作者の断り（unavailable・already_done）は、指したものを引数にした覚えだけを、古くする（仕様は app.refusal-freshness.test.js）
 * - 減 2: 古くなった覚えを、コアは、自分からは読み直さない。古くなった、と知らせるだけ
 * - 減 3: 操作が古くする範囲を、宣言から狭める。changes に書いた状態が、引数に、ものを指す入力を持ち、操作が、同じ種類のものを指していれば、そのものを引数にした覚えだけを、古くする
 * - 減 4: 自分の操作で古くなった覚えに、同じことの知らせ（watch の「古くなった」）が重なっても、読むのは1回
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { warehouse, worldOf } from './warehouse.fixture.js'

const alpha = { kind: /** @type {const} */ ('person'), client: null, identity: 'alpha' }

/** @param {import('./app.js').Session} session @param {string} name @param {unknown} [input] @returns {Promise<import('./app.js').Element>} */
async function finish(session, name, input = {}) {
  let last = null
  for await (const element of session.invoke(name, input)) last = element
  assert.ok(last !== null)
  return last
}

/** 待っている Promise と、then の続きを、進める */
const settle = () => new Promise((resolve) => { setTimeout(resolve, 0) })

describe('直 1: 新しくない覚えの値は、条件を確かめるのに使わない', () => {
  test('一覧の項目そのものの値に条件を書いた操作は、一覧の覚えが古くなったあと、コアが、一覧を読み直してから確かめる（古い値で「もう済んでいる」と断らない）', async () => {
    const world = worldOf()
    const session = warehouse(world).connect(alpha)
    await session.load('boxes')

    const sealed = await finish(session, 'seal', { box: 'b1' })
    const unsealed = await finish(session, 'unseal', { box: 'b1' })

    assert.deepEqual([sealed, unsealed], [{ last: true, value: null }, { last: true, value: null }])
    assert.deepEqual(world.calls, ['boxes', 'seal b1', 'boxes', 'unseal b1'], '封を解く前に、一覧を1回、読み直す')
    assert.equal(world.boxes[0].sealed, false)
  })

  test('読み直した値で、条件に合わなければ、その値で断る（封をした箱に、もう1度、封をすると、もう済んでいる）', async () => {
    const world = worldOf()
    const session = warehouse(world).connect(alpha)
    await session.load('boxes')
    await finish(session, 'seal', { box: 'b1' })

    const again = await finish(session, 'seal', { box: 'b1' })

    assert.equal('error' in again && again.error.code, 'already_done')
    assert.deepEqual(world.calls, ['boxes', 'seal b1', 'boxes'])
  })

  test('条件の無い入力は、新しくない覚えの中のものを、読まずに指せる（解決には、使ってよい）', async () => {
    const world = worldOf()
    const session = warehouse(world).connect(alpha)
    await session.load('boxes')
    await finish(session, 'rename', { box: 'b1', name: '朱の箱' })

    const element = await finish(session, 'rename', { box: 'b1', name: '紅の箱' })

    assert.deepEqual(element, { last: true, value: null })
    assert.deepEqual(world.calls, ['boxes', 'rename b1', 'rename b1'])
  })

  test('新しくない覚えの中のものが、サーバーに、もう無ければ、読み直したあと、指せない（unresolved_reference）', async () => {
    const world = worldOf()
    const session = warehouse(world).connect(alpha)
    await session.load('boxes')
    await finish(session, 'discard', { box: 'b1' })

    const element = await finish(session, 'seal', { box: 'b1' })

    assert.equal('error' in element && element.error.code, 'unresolved_reference')
    assert.deepEqual(world.calls, ['boxes', 'discard b1', 'boxes'])
  })

  test('関数の条件（check）も、新しくないものには、読んでから確かめる', async () => {
    const world = worldOf()
    const session = warehouse(world).connect(alpha)
    await session.load('boxes')
    await finish(session, 'rename', { box: 'b2', name: '藍の箱' })
    world.boxes = world.boxes.map((one) => (one.id === 'b2' ? { ...one, weight: 2 } : one))

    const element = await finish(session, 'carry', { box: 'b2' })

    assert.deepEqual(element, { last: true, value: null }, '覚えの重さ（12）ではなく、読み直した重さ（2）で確かめる')
    assert.deepEqual(world.calls, ['boxes', 'rename b2', 'boxes', 'carry b2'])
  })

  test('描画の側は、読みに行かない。新しくない値についての条件は、まだ分からない（can は真、refusal は null、undetermined が、読む状態と引数を答え、candidates に残る）', async () => {
    const world = worldOf()
    const session = warehouse(world).connect(alpha)
    await session.load('boxes')
    const before = { can: session.can('unseal', { box: 'b1' }), refusal: session.refusal('unseal', { box: 'b1' })?.code, candidates: session.candidates('unseal', 'box') }
    await finish(session, 'rename', { box: 'b2', name: '藍の箱' })
    world.calls.length = 0

    assert.deepEqual(before, { can: false, refusal: 'already_done', candidates: ['b2'] }, '新しい覚えの値では、決まる')
    assert.equal(session.can('unseal', { box: 'b1' }), true)
    assert.equal(session.refusal('unseal', { box: 'b1' }), null)
    assert.deepEqual(session.undetermined('unseal', { box: 'b1' }), [{ state: 'boxes', input: {} }])
    assert.deepEqual(session.candidates('unseal', 'box'), ['b1', 'b2'])
    assert.deepEqual(world.calls, [])
  })

  test('別の形の、新しい覚えの項目についての条件は、ものが、新しくない一覧の中にしか無くても、読まずに確かめる', async () => {
    const world = worldOf()
    const session = warehouse(world).connect(alpha)
    await session.load('boxes')
    await session.load('lock', { box: 'b1' })
    await finish(session, 'rename', { box: 'b1', name: '朱の箱' })
    world.calls.length = 0

    const element = await finish(session, 'lockBox', { box: 'b1' })

    assert.deepEqual(element, { last: true, value: null })
    assert.deepEqual(world.calls, ['lockBox b1'], '一覧も、鍵も、読み直さない')
  })
})

describe('減 1: 断られた操作は、何も古くしない', () => {
  test('作者の断り（refuse）で断られた操作のあと、changes に書いた状態の覚えは、古くならない（次の、条件つきの操作は、読まずに確かめる）', async () => {
    const world = worldOf()
    const session = warehouse(world).connect(alpha)
    await session.load('boxes')
    world.failing = 'refuse'

    const refused = await finish(session, 'seal', { box: 'b1' })
    world.failing = null
    const stale = session.loaded('boxes').stale
    const sealed = await finish(session, 'seal', { box: 'b1' })

    assert.equal('error' in refused && refused.error.code, 'unavailable')
    assert.equal(stale, false)
    assert.deepEqual(sealed, { last: true, value: null })
    assert.deepEqual(world.calls, ['boxes', 'seal b1', 'seal b1'], '断られたあとに、一覧を読み直さない')
  })

  test('作者の run が、ほかの例外で落ちたとき（failed）は、前と同じく、古くする（変更のあとの失敗が、ありうる）', async () => {
    const world = worldOf()
    const session = warehouse(world).connect(alpha)
    await session.load('boxes')
    world.failing = 'throw'

    const failed = await finish(session, 'seal', { box: 'b1' })
    world.failing = null
    const stale = session.loaded('boxes').stale
    await finish(session, 'seal', { box: 'b1' })

    assert.equal('error' in failed && failed.error.code, 'failed')
    assert.equal(stale, true)
    assert.deepEqual(world.calls, ['boxes', 'seal b1', 'boxes', 'seal b1'], '次の、条件つきの操作の前に、一覧を読み直す')
  })

  test('入力の検証・指したものの条件で断られた操作も、何も古くしない', async () => {
    const world = worldOf()
    const session = warehouse(world).connect(alpha)
    await session.load('boxes')

    const invalid = await finish(session, 'rename', { box: 'b1' })
    const unmet = await finish(session, 'seal', { box: 'b2' })

    assert.deepEqual(['error' in invalid && invalid.error.code, 'error' in unmet && unmet.error.code], ['invalid_input', 'already_done'])
    assert.equal(session.loaded('boxes').stale, false)
    assert.deepEqual(world.calls, ['boxes'])
  })
})

describe('減 2: 古くなった覚えを、コアは、自分からは読み直さない', () => {
  test('見ているセッション（通知を受けているセッション）でも、操作のあと、コアは、読み直さない。覚えには、古くなった印が付き、通知が届く', async () => {
    const world = worldOf()
    const session = warehouse(world).connect(alpha)
    let notified = 0
    session.subscribe(() => { notified += 1 })
    await session.load('boxes')
    const before = notified

    await finish(session, 'rename', { box: 'b1', name: '朱の箱' })
    await settle()

    assert.deepEqual(world.calls, ['boxes', 'rename b1'])
    assert.deepEqual([session.loaded('boxes').stale, session.loaded('boxes').phase], [true, 'loaded'])
    assert.equal(/** @type {{ name: string }[]} */ (session.loaded('boxes').value)[0].name, '赤い箱', '値は、前に読んだまま')
    assert.equal(notified > before, true)
  })

  test('外からの「古くなった」（tell()）でも、読み直さない。古くなった印が付き、通知が届く', async () => {
    const world = worldOf()
    const session = warehouse(world).connect(alpha)
    let notified = 0
    session.subscribe(() => { notified += 1 })
    await session.load('boxes')
    const before = { notified, revision: session.loaded('boxes').revision }

    world.tells.get('boxes')?.()
    await settle()

    assert.deepEqual(world.calls, ['boxes'])
    assert.equal(session.loaded('boxes').stale, true)
    assert.deepEqual([notified > before.notified, session.loaded('boxes').revision > before.revision], [true, true])
  })

  test('だれかが読めば、新しい値になり、古くなった印が消える', async () => {
    const world = worldOf()
    const session = warehouse(world).connect(alpha)
    session.subscribe(() => {})
    await session.load('boxes')
    await finish(session, 'rename', { box: 'b1', name: '朱の箱' })

    const read = await session.load('boxes')

    assert.equal(read.ok && /** @type {{ name: string }[]} */ (read.value)[0].name, '朱の箱')
    assert.equal(session.loaded('boxes').stale, false)
    assert.deepEqual(world.calls, ['boxes', 'rename b1', 'boxes'])
  })

  test('読んでいる途中に古くなった覚えは、読み終わっても、古くなった印が残る（コアは、もう1度は読まない）', async () => {
    const world = worldOf()
    const session = warehouse(world).connect(alpha)
    session.subscribe(() => {})
    await session.load('boxes')
    world.hold = true
    const reading = session.load('boxes')
    await settle()

    await finish(session, 'rename', { box: 'b1', name: '朱の箱' })
    world.hold = false
    for (const release of world.held.splice(0)) release()
    await reading
    await settle()

    assert.deepEqual(world.calls, ['boxes', 'boxes', 'rename b1'])
    assert.deepEqual([session.loaded('boxes').stale, session.loaded('boxes').phase], [true, 'loaded'])
  })

  test('古くなった覚えを読み直して、断られたら、断られたことを覚え、古くなった印は消える（読み直す側が、繰り返し読みに行かない）', async () => {
    const world = worldOf()
    const session = warehouse(world).connect(alpha)
    session.subscribe(() => {})
    await session.load('boxes')
    await finish(session, 'rename', { box: 'b1', name: '朱の箱' })
    world.shut = true

    const read = await session.load('boxes')

    assert.equal(!read.ok && read.error.code, 'unavailable')
    assert.deepEqual([session.loaded('boxes').stale, session.loaded('boxes').phase], [false, 'refused'])
  })
})

describe('減 4: 自分の操作で古くなった覚えに、同じことの知らせが重なっても、読むのは1回', () => {
  test('操作が古くした覚えに、外からの「古くなった」（tell()）が重なっても、古くなった印が重なるだけ。そのあと、1回読めば、新しくなる', async () => {
    const world = worldOf()
    const session = warehouse(world).connect(alpha)
    session.subscribe(() => {})
    await session.load('boxes')

    await finish(session, 'rename', { box: 'b1', name: '朱の箱' })
    world.tells.get('boxes')?.()
    await settle()
    const before = [...world.calls]
    await session.load('boxes')

    assert.deepEqual(before, ['boxes', 'rename b1'], '重なっても、コアは、読まない')
    assert.deepEqual(world.calls, ['boxes', 'rename b1', 'boxes'])
    assert.equal(session.loaded('boxes').stale, false)
  })

  test('読み直しを始めたあとに、知らせが届くと、古くなった印が、もう1度付く（すぐ読む側は、2回読むことになる）', async () => {
    const world = worldOf()
    const session = warehouse(world).connect(alpha)
    session.subscribe(() => {})
    await session.load('boxes')
    await finish(session, 'rename', { box: 'b1', name: '朱の箱' })

    await session.load('boxes')
    world.tells.get('boxes')?.()

    assert.equal(session.loaded('boxes').stale, true, '読み終えたあとに届いた知らせは、前の読みと、見分けられない')
  })
})

describe('減 3: 操作が古くする範囲を、宣言から狭める', () => {
  /** @param {import('./app.js').Session} session @returns {boolean[]} 箱 b1 と b2 の、中身の覚えが、古くなったか */
  const staleOf = (session) => ['b1', 'b2'].map((box) => session.loaded('contents', { box }).stale)

  test('changes に書いた状態が、引数に、ものを指す入力を持ち、操作が、同じ種類のものを指していれば、そのものを引数にした覚えだけが、古くなる', async () => {
    const world = worldOf()
    const session = warehouse(world).connect(alpha)
    await session.load('boxes')
    await session.load('contents', { box: 'b1' })
    await session.load('contents', { box: 'b2' })

    await finish(session, 'put', { box: 'b1', item: '椀' })

    assert.deepEqual(staleOf(session), [true, false])
  })

  test('指したものの中に、その種類のものが入っている場合も、同じ（伝票を指す操作は、伝票の中の箱を引数にした覚えだけを、古くする）', async () => {
    const world = worldOf()
    const session = warehouse(world).connect(alpha)
    await session.load('slips')
    await session.load('contents', { box: 'b1' })
    await session.load('contents', { box: 'b2' })

    await finish(session, 'empty', { slip: 'slip-b2' })

    assert.deepEqual(staleOf(session), [false, true])
    assert.equal(world.calls.includes('empty b2'), true)
  })

  test('操作が、その種類のものを指していなければ（結び付かない）、前と同じく、その状態の覚えは、すべて古くなる', async () => {
    const world = worldOf()
    const session = warehouse(world).connect(alpha)
    await session.load('boxes')
    await session.load('contents', { box: 'b1' })
    await session.load('contents', { box: 'b2' })

    await finish(session, 'sweep')

    assert.deepEqual(staleOf(session), [true, true])
  })

  test('引数の無い状態は、前と同じく、すべて古くなる。ものを指していても、狭めない', async () => {
    const world = worldOf()
    const session = warehouse(world).connect(alpha)
    await session.load('boxes')
    await session.load('contents', { box: 'b1' })

    await finish(session, 'rename', { box: 'b2', name: '藍の箱' })

    assert.equal(session.loaded('boxes').stale, true)
    assert.deepEqual(session.loaded('contents', { box: 'b1' }).stale, false, 'changes に書いていない状態は、古くならない')
  })

  test('古くなる範囲は、ほかのセッションの覚えにも、同じに効く', async () => {
    const world = worldOf()
    const definition = warehouse(world)
    const [mine, others] = [definition.connect(alpha), definition.connect({ ...alpha, identity: 'beta' })]
    await others.load('boxes')
    await others.load('contents', { box: 'b1' })
    await others.load('contents', { box: 'b2' })
    await mine.load('boxes')

    await finish(mine, 'put', { box: 'b2', item: '椀' })

    assert.deepEqual(staleOf(others), [false, true])
  })
})
