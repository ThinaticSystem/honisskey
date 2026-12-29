// session.js: ポートの各項目。偽の fetch・WebSocket・タイマーを、本物の transport に差して確かめる
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { reasonOf } from '../failure.js'
import { createRealInfra } from './session.js'
import { ORIGIN, USERS_CHANNEL, fakeClient, fakeServer, fakeTimers, hostPorts, lite, settle } from './server.fixture.js'

const LISTENERS = 'mogomogo:mogomogoListenersCountUpdated'
const STOPPED = 'mogomogo:mogomogoStoppedByModerator'

async function opened({
  users = [],
  policies,
  user = { id: 'me', avatarUrl: `${ORIGIN}/avatar/me.png` },
  token = 'test-token',
  routes = {},
  accept = true,
  realtime,
  pollingInMs,
  client,
} = {}) {
  const server = fakeServer({ users, ...(policies === undefined ? {} : { policies }) })
  Object.assign(server.routes, routes)
  const timers = fakeTimers()
  const screen = { visible: true }
  const host = hostPorts(server, timers, token, { realtime, pollingInMs })
  const infra = await createRealInfra(
    { origin: ORIGIN, token: () => token, user: () => user, ...host.ports },
    { language: () => 'ja', visible: () => screen.visible, clock: timers, client },
  )
  const { session } = infra
  const lists = []
  const owns = []
  session.subscribe(() => {
    owns.push(session.own())
  })
  session.watchBroadcasters((list) => {
    lists.push(list.map((found) => found.id))
  })
  if (accept) server.socket?.accept()
  await settle()
  const main = (type, body) => server.socket.emit('main', type, body)
  const channel = (type, body) => server.socket.emit(USERS_CHANNEL, type, body)
  const ids = async () => (await session.broadcasters()).map((found) => found.id)
  return { server, timers, screen, infra, session, lists, owns, main, channel, ids, host }
}

const rejectsWith = (promise, reason) => assert.rejects(promise, (error) => {
  assert.equal(reasonOf(error), reason)
  return true
})

describe('話せるか・聞けるか', () => {
  for (const [speak, listen] of [[true, true], [true, false], [false, true], [false, false]]) {
    test(`ロールの値から: speak=${speak} listen=${listen}`, async () => {
      const { session } = await opened({ policies: { 'mogomogo:canMogomogo': speak, 'mogomogo:canListenMogomogo': listen } })
      assert.deepEqual(session.availability(), { speak, listen })
    })
  }

  test('頭の無い名前や、値が無いものは、許されていない', async () => {
    const { session } = await opened({ policies: { canMogomogo: true, canListenMogomogo: true } })
    assert.deepEqual(session.availability(), { speak: false, listen: false })
  })

  test('ホストの account が変わったら（ロールの変更）、決まりを読み直して、subscribe の相手を呼ぶ', async () => {
    const { session, owns, host } = await opened()
    const before = owns.length
    host.update({ policies: { canListenMogomogo: true } })
    assert.deepEqual(session.availability(), { speak: false, listen: true })
    assert.equal(owns.length, before + 1)
  })

  test('開いた後に「話す」が許されたら、機器の一覧を読む', async () => {
    const client = fakeClient()
    const { session, host } = await opened({ policies: { 'mogomogo:canListenMogomogo': true }, client })
    assert.deepEqual(session.inputs().devices, [])
    host.update({ policies: { canMogomogo: true, canListenMogomogo: true } })
    await settle()
    assert.deepEqual(session.inputs().devices.map((device) => device.id), ['mic-a', 'mic-b'])
  })

  test('通信の口の無いホストでは、起こせない', async () => {
    await assert.rejects(createRealInfra({ origin: ORIGIN, token: () => 't', user: () => ({ id: 'me' }) }, { language: () => 'ja' }), /通信の口/)
  })

  test('開くと、要求は mogomogo/users の 1 回だけ（`i` は呼ばない）', async () => {
    const { server } = await opened()
    assert.deepEqual(server.requests.map((request) => request.endpoint), ['mogomogo/users'])
  })

  test('リアルタイムモードを切った人は、WebSocket を開かず、画面が見えている間だけ、ホストの「ポーリング間隔」で一覧を取り直す', async () => {
    const { server, timers, screen, lists } = await opened({ users: [lite('a')], realtime: false, pollingInMs: 22_500, accept: false })
    assert.equal(server.sockets.length, 0)
    assert.deepEqual(timers.intervals(), [22_500])
    server.users = [lite('b'), lite('a')]
    screen.visible = false
    timers.tick()
    await settle()
    assert.equal(server.count('mogomogo/users'), 1)
    screen.visible = true
    timers.tick()
    await settle()
    assert.equal(server.count('mogomogo/users'), 2)
    assert.deepEqual(lists.at(-1), ['b', 'a'])
  })

  test('ログインしていなければ、何も通信しない', async () => {
    const { server, session } = await opened({ user: null, token: null, accept: false })
    assert.deepEqual(session.availability(), { speak: false, listen: false })
    assert.equal(server.requests.length, 0)
    assert.equal(server.sockets.length, 0)
    assert.equal(session.moderator(), false)
  })

  test('モデレーターか管理者かは、ホストの利用者から', async () => {
    assert.equal((await opened()).session.moderator(), false)
    assert.equal((await opened({ user: { id: 'me', isModerator: true } })).session.moderator(), true)
    assert.equal((await opened({ user: { id: 'me', isAdmin: true } })).session.moderator(), true)
  })
})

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

describe('自分のモゴモゴ（配信中は、この画面で始めた分だけ。始めていない画面の姿）', () => {
  const idle = {
    id: 'me',
    avatarUrl: `${ORIGIN}/avatar/me.png`,
    live: false,
    listeners: null,
    deviceUnavailable: false,
    stopping: false,
    url: `${ORIGIN}/mogomogo`,
    reconnecting: false,
    unreachable: false,
  }

  test('一覧に自分が居なければ、配信中でなく、印も付かない', async () => {
    const { session } = await opened({ users: [lite('a')] })
    assert.deepEqual(session.own(), idle)
    assert.equal(session.listed(), false)
  })

  test('ほかの端末で始めた自分は、配信中にならず、人数も出ない。印（listed）だけが付き、subscribe の相手を呼ぶ', async () => {
    const { session, owns, main, channel } = await opened()
    const before = owns.length
    channel('started', lite('me'))
    main(LISTENERS, { listenersCount: 2 })
    assert.deepEqual(session.own(), idle)
    assert.equal(session.listed(), true)
    assert.equal(owns.length, before + 1, '人数の知らせでは、呼ばない')
    channel('stopped', { userId: 'me' })
    assert.equal(session.listed(), false)
    assert.equal(owns.length, before + 2)
  })

  test('開く前からほかの端末で配信中でも、同じ（0 人とは出さない）', async () => {
    const { session } = await opened({ users: [lite('me')] })
    assert.deepEqual(session.own(), idle)
    assert.equal(session.listed(), true)
    assert.equal(session.reminder(), null)
    assert.equal(session.ongoing(), null)
  })

  test('つなぎ直しのあいだも、つながりの乱れは出さない。取り直した一覧が、印に効く', async () => {
    const { server, timers, session } = await opened({ users: [lite('me')] })
    server.socket.drop()
    assert.deepEqual(session.own(), idle)
    server.users = []
    timers.fire()
    server.socket.accept()
    await settle()
    assert.equal(session.listed(), false)
  })

  test('モデレーターに止められた知らせは、この画面の終わりの知らせにしない（配信していた画面ではない）', async () => {
    const { session, owns, main } = await opened({ users: [lite('me')] })
    const before = owns.length
    main(STOPPED, {})
    assert.equal(session.ended(), null)
    assert.equal(owns.length, before)
  })

  test('ほかの人が止めたものは、終わりの知らせにしない', async () => {
    const { session, channel } = await opened({ users: [lite('me'), lite('a')] })
    channel('stopped', { userId: 'a' })
    assert.equal(session.ended(), null)
  })

  test('止めるは何も送らない（ほかの端末の配信を、うっかり止めない）', async () => {
    const { server, session } = await opened({ users: [lite('me')] })
    await session.stop()
    assert.equal(server.count('mogomogo/speak/stop'), 0)
  })
})

describe('モデレーターの「止める」', () => {
  test('admin/mogomogo/stop を送り、知らせを待たずに一覧から外して、知らせる', async () => {
    const { server, session, lists, ids } = await opened({ users: [lite('a'), lite('b')] })
    await session.stopAsModerator('a')
    assert.deepEqual(server.requests.at(-1).params, { userId: 'a', i: 'test-token' })
    assert.equal(server.requests.at(-1).endpoint, 'admin/mogomogo/stop')
    assert.deepEqual(lists.at(-1), ['b'])
    assert.deepEqual(await ids(), ['b'])
  })

  test('もう止めていた（wasMogomogoing: false）でも、失敗しない', async () => {
    const { session, lists } = await opened({ users: [lite('a')], routes: { 'admin/mogomogo/stop': () => ({ wasMogomogoing: false }) } })
    await session.stopAsModerator('a')
    assert.deepEqual(lists.at(-1), [])
  })

  test('取っている間に止めた人は、取った一覧にも出さない', async () => {
    const { server, session, ids } = await opened({ users: [lite('a')] })
    let answer
    server.routes['mogomogo/users'] = () => new Promise((resolve) => { answer = resolve })
    server.socket.drop()
    const reading = ids()
    await settle()
    await session.stopAsModerator('a')
    answer([lite('a'), lite('b')])
    assert.deepEqual(await reading, ['b'])
  })

  test('断られたら、一覧に残し、わけを投げる', async () => {
    const { session, ids } = await opened({
      users: [lite('a')],
      routes: {
        'admin/mogomogo/stop': () => {
          throw { status: 403, error: { code: 'ROLE_PERMISSION_DENIED', id: 'x' } }
        },
      },
    })
    await rejectsWith(session.stopAsModerator('a'), 'internal')
    assert.deepEqual(await ids(), ['a'])
  })

  test('管理の設定で切られていたら disabled。取り直して、畳む', async () => {
    const { server, session, lists } = await opened({
      users: [lite('a')],
      routes: {
        'admin/mogomogo/stop': () => {
          throw { status: 400, error: { code: 'MOGOMOGO_DISABLED', id: 'x' } }
        },
      },
    })
    server.users = []
    await rejectsWith(session.stopAsModerator('a'), 'disabled')
    await settle()
    assert.deepEqual(lists.at(-1), [])
  })

  test('止められた本人は、一覧の知らせで印が消える。自分以外の一覧は変わらないので、知らせ直さない', async () => {
    const { session, lists, main, channel } = await opened({ users: [lite('me'), lite('a')] })
    channel('stopped', { userId: 'me' })
    main(STOPPED, {})
    assert.equal(session.listed(), false)
    assert.deepEqual(lists, [['a']])
  })
})

describe('API の誤りの対応', () => {
  for (const [code, reason] of [
    ['NOT_MOGOMOGOING', 'notMogomogoing'],
    ['MOGOMOGO_UNAVAILABLE', 'unavailable'],
    ['MOGOMOGO_REPLACED', 'replaced'],
    ['MOGOMOGO_DISABLED', 'disabled'],
    ['MOGOMOGO_NOT_ALLOWED', 'notAllowed'],
    ['MOGOMOGO_LISTEN_NOT_ALLOWED', 'listenNotAllowed'],
    ['RATE_LIMIT_EXCEEDED', 'rateLimited'],
    ['INTERNAL_ERROR', 'internal'],
    ['NO_SUCH_USER', 'internal'],
    ['toString', 'internal'],
    ['PLUGIN_BUSY', 'busy'],
  ]) {
    test(`${code} → ${reason}`, async () => {
      const { session } = await opened({
        routes: {
          'admin/mogomogo/stop': () => {
            throw { status: 400, error: { code, id: 'x' } }
          },
        },
      })
      await rejectsWith(session.stopAsModerator('a'), reason)
    })
  }

  test('届かない → network', async () => {
    const { session } = await opened({ routes: { 'admin/mogomogo/stop': () => { throw new TypeError('fetch failed') } } })
    await rejectsWith(session.stopAsModerator('a'), 'network')
  })
})

describe('この画面の管理で切られた（ホストの watchDisabled）', () => {
  /** サーバーは、切った後の止める要求を断る */
  const refused = () => { throw { status: 400, error: { code: 'MOGOMOGO_DISABLED', id: 'x' } } }
  const speakStart = () => ({ sessionId: 'mine', sessionDescription: { type: 'answer', sdp: 'answer' } })
  const listenStart = ({ userId }) => ({ sessionId: `ear-${userId}`, tracks: [], requiresImmediateRenegotiation: false })
  const routes = {
    'mogomogo/config': () => ({ iceServers: [], maxBitrate: 128_000, keepAliveIntervalSec: 20 }),
    'mogomogo/speak/start': speakStart,
    'mogomogo/listen/start': listenStart,
    'mogomogo/speak/stop': refused,
    'mogomogo/listen/stop': refused,
  }

  test('話すのも、聞いている全部も、その場で止める。止める要求が断られても、手元は止まる', async () => {
    const client = fakeClient()
    const { session, host, server } = await opened({ users: [lite('a'), lite('b')], routes, client })
    await session.start()
    await session.listen('a')
    await session.listen('b')
    host.disable()
    await settle()
    assert.deepEqual(client.sessions.map((made) => made.ended), [true, true, true])
    assert.equal(session.own().live, false)
    assert.deepEqual(session.listening(), [])
    assert.deepEqual([server.count('mogomogo/speak/stop'), server.count('mogomogo/listen/stop')], [1, 2])
  })

  test('始めている途中に切られたら、始まった分を残さず、「無効」で断る', async () => {
    const client = fakeClient()
    const gate = Promise.withResolvers()
    const { session, host } = await opened({ routes: { ...routes, 'mogomogo/speak/start': async () => { await gate.promise; return speakStart() } }, client })
    const starting = session.start()
    await settle()
    host.disable()
    gate.resolve()
    await rejectsWith(starting, 'disabled')
    assert.deepEqual(client.sessions.map((made) => made.ended), [true])
    assert.equal(session.own().live, false)
  })

  test('聞き始めている途中に切られたら、聞かない', async () => {
    const client = fakeClient()
    const gate = Promise.withResolvers()
    const { session, host } = await opened({
      users: [lite('a')],
      routes: {
        ...routes,
        'mogomogo/listen/start': async (params) => {
          await gate.promise
          return listenStart(params)
        },
      },
      client,
    })
    const listening = session.listen('a')
    await settle()
    host.disable()
    gate.resolve()
    await listening
    await settle()
    assert.deepEqual(client.sessions.map((made) => made.ended), [true])
    assert.deepEqual(session.listening(), [])
  })

  test('機器を切り替えている途中に切られても、配信は残らない', async () => {
    const client = fakeClient()
    const gate = Promise.withResolvers()
    const { session, host } = await opened({ routes, client })
    await session.start()
    client.sessions[0].switchInputDevice = () => gate.promise
    const switching = session.selectInputDevice('mic-b')
    await settle()
    host.disable()
    assert.equal(client.sessions[0].ended, true)
    gate.resolve()
    await switching
    await settle()
    assert.equal(session.own().live, false)
  })

  test('切った後にまた有効にしたら、同じ画面で始められる', async () => {
    const client = fakeClient()
    const { session, host } = await opened({ routes, client })
    await session.start()
    host.disable()
    await settle()
    await session.start()
    assert.equal(session.own().live, true)
  })
})

describe('ホストが混んでいて断られた（PLUGIN_BUSY）', () => {
  const busy = () => { throw { status: 503, error: { code: 'PLUGIN_BUSY', id: 'x' } } }
  const routes = {
    'mogomogo/config': () => ({ iceServers: [], maxBitrate: 128_000, keepAliveIntervalSec: 20 }),
    'mogomogo/speak/start': () => ({ sessionId: 'mine', sessionDescription: { type: 'answer', sdp: 'answer' } }),
    'mogomogo/listen/start': ({ userId }) => ({ sessionId: `ear-${userId}`, tracks: [], requiresImmediateRenegotiation: false }),
    'mogomogo/speak/keep-alive': busy,
    'mogomogo/listen/keep-alive': busy,
    'mogomogo/speak/stop': busy,
    'mogomogo/listen/stop': busy,
  }

  test('キープアライブは、終わったと答えず、届かなかった失敗のまま（通話のライブラリが、続けて失敗した長さで終える）', async () => {
    const client = fakeClient()
    const { session } = await opened({ users: [lite('a')], routes, client })
    await session.start()
    await session.listen('a')
    for (const made of client.sessions) {
      await assert.rejects(
        made.transport.keepAlive({ mogomogoSessionId: made.mogomogoSessionId }),
        (error) => Reflect.get(Object(error), 'code') === 'PLUGIN_BUSY',
      )
    }
    assert.equal(session.own().live, true)
    assert.equal(session.listening().length, 1)
  })

  test('止める要求が断られても、手元は止まる', async () => {
    const client = fakeClient()
    const { session, server } = await opened({ users: [lite('a')], routes, client })
    await session.start()
    await session.listen('a')
    await session.stop()
    await session.unlisten('a')
    assert.deepEqual(client.sessions.map((made) => made.ended), [true, true])
    assert.equal(session.own().live, false)
    assert.deepEqual(session.listening(), [])
    assert.deepEqual([server.count('mogomogo/speak/stop'), server.count('mogomogo/listen/stop')], [1, 1])
  })

  test('始められなければ busy。押し直せば、通る', async (t) => {
    t.mock.method(console, 'error', () => {})
    const client = fakeClient()
    let refused = false
    const { session } = await opened({
      routes: { ...routes, 'mogomogo/speak/start': (params) => (refused ? routes['mogomogo/speak/start'](params) : ((refused = true), busy())) },
      client,
    })
    await rejectsWith(session.start(), 'busy')
    assert.equal(session.own().live, false)
    await session.start()
    assert.equal(session.own().live, true)
  })
})

describe('失敗の詳細が、開発者ツールに残る', () => {
  const speakStart = () => ({ sessionId: 'mine', sessionDescription: { type: 'answer', sdp: 'answer' } })
  const listenStart = ({ userId }) => ({ sessionId: `ear-${userId}`, tracks: [], requiresImmediateRenegotiation: false })
  const routes = {
    'mogomogo/config': () => ({ iceServers: [], maxBitrate: 128_000, keepAliveIntervalSec: 20 }),
    'mogomogo/speak/start': speakStart,
    'mogomogo/listen/start': listenStart,
    'mogomogo/listen/stop': () => undefined,
  }
  const webRtc = () => Object.assign(new Error('connect: ICE failed'), { code: 'WEB_RTC_ERROR', reason: 'connectionFailed' })

  /** @returns {[string, string, unknown][]} [console の口, 文, 添えた値] */
  function capture(t) {
    const lines = []
    for (const method of ['error', 'warn']) t.mock.method(console, method, (text, error) => { lines.push([method, text, error]) })
    return lines
  }

  const told = (lines) => lines.map(([method, text, error]) => [method, text, error?.message])

  test('始められなかった', async (t) => {
    const lines = capture(t)
    const client = fakeClient()
    const { session } = await opened({ routes, client })
    client.state.failStart = webRtc()
    await rejectsWith(session.start(), 'connectionFailed')
    assert.deepEqual(told(lines), [['error', '[mogomogo] Failed to start mogomogo', 'connect: ICE failed']])
  })

  test('配信中: 届かない・つなぎ直し・失敗で終わった', async (t) => {
    const lines = capture(t)
    const client = fakeClient()
    const { session } = await opened({ routes, client })
    await session.start()
    const mine = client.sessions[0]
    mine.emit('backendReachable', false, new Error('timed out'))
    mine.emit('backendReachable', true)
    mine.emit('reconnecting')
    mine.emit('end', 'connectionFailed', webRtc())
    assert.deepEqual(told(lines), [
      ['warn', '[mogomogo] The keep-alive of mogomogo failed. Retrying', 'timed out'],
      ['warn', '[mogomogo] The connection of mogomogo was lost. Reconnecting', undefined],
      ['error', '[mogomogo] Failed to keep mogomogo-ing (connectionFailed)', 'connect: ICE failed'],
    ])
  })

  test('聞き耳: ふつうに起きる断りは警告、ほかは誤り。つながった後の乱れと終わりも', async (t) => {
    const lines = capture(t)
    const client = fakeClient()
    const { session, server } = await opened({ users: [lite('a'), lite('b'), lite('c')], routes, client })
    server.routes['mogomogo/listen/start'] = () => { throw { status: 400, error: { code: 'MOGOMOGO_LISTEN_NOT_ALLOWED', id: 'x' } } }
    await rejectsWith(session.listen('a'), 'listenNotAllowed')
    server.routes['mogomogo/listen/start'] = () => { throw { status: 500, error: { code: 'INTERNAL_ERROR', id: 'x' } } }
    await rejectsWith(session.listen('b'), 'internal')
    server.routes['mogomogo/listen/start'] = listenStart
    await session.listen('c')
    const ear = client.sessions.at(-1)
    ear.emit('backendReachable', false, new Error('timed out'))
    ear.emit('reconnecting')
    ear.emit('end', 'connectionFailed', webRtc())
    assert.deepEqual(told(lines).map(([method, text]) => [method, text]), [
      ['warn', '[mogomogo] Could not prick ears to a (MOGOMOGO_LISTEN_NOT_ALLOWED)'],
      ['error', '[mogomogo] Failed to prick ears'],
      ['warn', '[mogomogo] The keep-alive of the ears to c failed. Retrying'],
      ['warn', '[mogomogo] The connection of the ears to c was lost. Reconnecting'],
      ['error', '[mogomogo] Failed to keep the ears to c (connectionFailed)'],
    ])
    assert.equal(lines[1][2].code, 'INTERNAL_ERROR')
  })

  test('機器の一覧・機器の切り替え・チャンネルの切り替え・既定の機器への切り替え', async (t) => {
    const lines = capture(t)
    const client = fakeClient()
    const list = client.listAudioInputDevices
    client.listAudioInputDevices = async () => { throw new Error('enumerate failed') }
    const { session } = await opened({ routes, client })
    client.listAudioInputDevices = list
    await session.start()
    const mine = client.sessions[0]
    mine.switchInputDevice = async () => { throw new Error('switch failed') }
    await assert.rejects(session.selectInputDevice('mic-b'))
    mine.setChannelMode = async () => { throw new Error('mode failed') }
    await assert.rejects(session.setChannelMode('left'))
    mine.emit('inputEnded')
    await assert.rejects(session.switchToDefaultInput())
    await settle()
    assert.deepEqual(told(lines), [
      ['error', '[mogomogo] Failed to list the input devices', 'enumerate failed'],
      ['error', '[mogomogo] Failed to switch the input device', 'switch failed'],
      ['error', '[mogomogo] Failed to change the channel mode', 'mode failed'],
      ['error', '[mogomogo] Failed to switch to the default input device', 'switch failed'],
    ])
  })
})
