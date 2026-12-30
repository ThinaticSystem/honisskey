// broadcasters.js: モゴモゴ中の人の一覧と、ミュートしている人の調べ。偽のサーバーに繋いだ session.js ごしに確かめる
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { opened, rejectsWith } from './opened.fixture.js'
import { ORIGIN, USERS_CHANNEL, lite, settle } from './server.fixture.js'

describe('モゴモゴ中の人の一覧', () => {
  test('サーバーの順で、自分を除き、ポートの形にする。limit は 100', async () => {
    const remote = lite('far', { host: 'other.example', name: null })
    const { server, session } = await opened({ users: [remote, lite('me'), lite('a')] })
    const list = await session.broadcasters()

    assert.deepEqual(list[0], {
      id: 'far',
      name: 'far',
      acct: '@far@other.example',
      url: `${ORIGIN}/@far@other.example`,
      avatarUrl: remote.avatarUrl,
      live: true,
      listening: false,
      connecting: false,
    })

    assert.deepEqual(list.map((found) => found.id), ['far', 'a'])
    assert.equal(server.requests.find((request) => request.endpoint === 'mogomogo/users').params.limit, 100)
  })

  test('追えているあいだは、読んでも通信しない', async () => {
    const { server, session } = await opened({ users: [lite('a')] })
    const before = server.count('mogomogo/users')
    await session.broadcasters()
    assert.equal(server.count('mogomogo/users'), before)
  })

  test('started・stopped の知らせで、読み直さずに変わる', async () => {
    const { server, lists, channel, ids } = await opened({ users: [lite('a')] })
    const before = server.count('mogomogo/users')
    channel('started', lite('b'))
    channel('stopped', { userId: 'a' })

    assert.deepEqual(lists.slice(-2), [['b', 'a'], ['b']])
    assert.deepEqual(await ids(), ['b'])
    assert.equal(server.count('mogomogo/users'), before)
  })

  test('形の違う知らせは、無視する', async () => {
    const { channel, ids } = await opened({ users: [lite('a')] })
    channel('started', { id: 1 })
    channel('stopped', {})
    channel('other', lite('b'))
    assert.deepEqual(await ids(), ['a'])
  })

  test('取っている間に届いた知らせは、取った一覧に後から当てる', async () => {
    const answers = []
    const { server, channel, ids, lists } = await opened({ users: [lite('a')] })
    server.routes['mogomogo/users'] = () => new Promise((resolve) => { answers.push(resolve) })
    server.socket.drop()
    const reading = ids()
    await settle()
    server.socket.readyState = 1
    channel('started', lite('new'))
    channel('stopped', { userId: 'a' })
    answers[0]([lite('a'), lite('old')])

    assert.deepEqual(await reading, ['new', 'old'])
    assert.deepEqual(lists.at(-1), ['new', 'old'])
  })

  test('取っている間につながり直したら、もう一度取る', async () => {
    const answers = []
    const users = () => new Promise((resolve) => { answers.push(resolve) })
    const { server, timers, ids } = await opened({ routes: { 'mogomogo/users': users }, accept: false })
    server.socket.accept()
    answers[0]([lite('first')])
    await settle()

    assert.equal(answers.length, 1, '起こしてすぐに channel へ入れても、取り直さない（要求は 1 回のまま）')

    server.socket.drop()
    timers.fire()
    server.socket.accept()
    await settle()

    assert.equal(answers.length, 2)

    server.socket.drop()
    timers.fire()
    server.socket.accept()
    answers[1]([lite('stale')])
    await settle()
    answers[2]([lite('fresh')])
    await settle()

    assert.deepEqual(await ids(), ['fresh'])
  })

  test('つながり直したら、読まなくても取り直して、知らせる', async () => {
    const { server, timers, lists } = await opened({ users: [lite('a')] })
    server.socket.drop()
    server.users = [lite('b')]
    timers.fire()
    server.socket.accept()
    await settle()

    assert.deepEqual(lists.at(-1), ['b'])
  })

  test('知らせを使えない間は、15 秒ごとに取り直す。画面が隠れているあいだと、追えているあいだは、取らない', async () => {
    const { server, timers, screen, lists } = await opened({ users: [lite('a')] })
    assert.deepEqual(timers.intervals(), [15000])

    const synced = server.count('mogomogo/users')
    timers.tick()
    await settle()
    assert.equal(server.count('mogomogo/users'), synced, '追えている')

    server.socket.drop()
    server.users = [lite('b')]
    screen.visible = false
    timers.tick()
    await settle()

    assert.equal(server.count('mogomogo/users'), synced, '隠れている')

    screen.visible = true
    timers.tick()
    await settle()
    assert.deepEqual(lists.at(-1), ['b'])
  })

  test('channel に入れないまま（知らせが一度も使えない）でも、定期に取り直す', async () => {
    const { server, timers, lists } = await opened({ users: [lite('a')], accept: false })
    server.users = [lite('b')]
    timers.tick()
    await settle()
    assert.deepEqual(lists, [['a'], ['b']])
  })

  test('つながっていても取れなかったら、定期に取り直す', async () => {
    let fail = true

    const users = () => {
      if (fail) throw { status: 500, error: { code: 'INTERNAL_ERROR', id: 'x' } }
      return [lite('a')]
    }

    const { timers, lists } = await opened({ routes: { 'mogomogo/users': users } })
    assert.deepEqual(lists, [])

    fail = false
    timers.tick()
    await settle()
    assert.deepEqual(lists, [['a']])
  })

  test('一覧の取り直しが続けて失敗しても警告は 1 件で、成功の後にまた失敗すると 2 件目が出る', async (t) => {
    const warnings = []
    t.mock.method(console, 'warn', (text) => { warnings.push(text) })
    let fail = true

    const users = () => {
      if (fail) throw { status: 500, error: { code: 'INTERNAL_ERROR', id: 'x' } }
      return []
    }

    const { server, timers } = await opened({ routes: { 'mogomogo/users': users }, realtime: false, accept: false })

    const tick = async () => {
      timers.tick()
      await settle()
    }

    const warning = '[mogomogo] Could not read who is mogomogo-ing. Reading again later'

    await tick()
    await tick()

    assert.equal(server.count('mogomogo/users'), 3)
    assert.deepEqual(warnings, [warning])

    fail = false
    await tick()
    fail = true
    await tick()

    assert.deepEqual(warnings, [warning, warning])
  })

  test('読みの失敗は、ポートの失敗', async () => {
    const { session } = await opened({ routes: { 'mogomogo/users': () => { throw new TypeError('offline') } } })
    await rejectsWith(session.broadcasters(), 'network')
  })

  test('配列でない答えは internal', async () => {
    const { session } = await opened({ routes: { 'mogomogo/users': () => ({}) } })
    await rejectsWith(session.broadcasters(), 'internal')
  })

  test('close の後は、定期の取り直しも、つなぎ直しもしない', async () => {
    const { server, timers, infra } = await opened()
    infra.close()
    assert.deepEqual(timers.intervals(), [])
    assert.deepEqual(timers.delays(), [])
    assert.equal(server.socket.readyState, 3)
  })
})

describe('ミュートしている人の調べ', () => {
  test('ミュートしていない人・一覧に居る人は呼ばない。モゴモゴ中なら調べた分に入り（一覧には入らない）、やめた知らせで外れる', async () => {
    const { session, server, paramsOf } = await opened({ routes: { 'mogomogo/show': (params) => ({ isMogomogoing: params.userId === 'm' }) } })
    await session.lookUp(lite('x'))
    await session.lookUp({ ...lite('a'), isMuted: true })
    await session.lookUp({ ...lite('n'), isMuted: true })
    await session.lookUp({ ...lite('m'), isMuted: true })

    assert.deepEqual(paramsOf('mogomogo/show'), [{ userId: 'n' }, { userId: 'm' }])
    assert.deepEqual(session.lookedUp().map((found) => found.id), ['m'])
    assert.deepEqual((await session.broadcasters()).map((found) => found.id), ['a', 'b'])

    server.socket.emit(USERS_CHANNEL, 'stopped', { userId: 'm' })
    assert.deepEqual(session.lookedUp(), [])
  })
})
