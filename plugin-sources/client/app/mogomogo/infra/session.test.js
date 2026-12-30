// session.js: ポートの各項目と、知らせの受け口と、片付け。偽の fetch・WebSocket・タイマーを、本物の browser.js に差して確かめる
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { TEXTS } from '../texts.js'
import { apiError, opened, rejectsWith } from './opened.fixture.js'
import { ORIGIN, USERS_CHANNEL, fakeClient, fakeScope, lite, settle } from './server.fixture.js'

const LISTENERS = 'mogomogo:mogomogoListenersCountUpdated'
const STOPPED = 'mogomogo:mogomogoStoppedByModerator'

describe('ページを開いただけ', () => {
  test('mogomogo/users のほかに要求を出さない（`i` も config も読まない）', async () => {
    const { names } = await opened()
    assert.deepEqual(names(), ['mogomogo/users'])
  })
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

  test('切られた後は、一覧を取り直さない', async () => {
    const { server, timers, host } = await opened({ realtime: false, accept: false })
    const before = server.count('mogomogo/users')

    host.disable()
    for (let turn = 0; turn < 3; turn += 1) {
      timers.tick()
      await settle()
    }

    assert.equal(server.count('mogomogo/users'), before)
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

describe('閉じる時', () => {
  test('配信中なら止める要求が 1 つ、聞き耳も beacon で止める', async () => {
    const { session, scope } = await opened()
    await session.start()
    await session.listen('a')
    scope.fire('pagehide')

    assert.deepEqual(scope.beacons.map(({ url }) => url), [`${ORIGIN}/api/mogomogo/speak/stop`, `${ORIGIN}/api/mogomogo/listen/stop`])
    assert.deepEqual(await Promise.all(scope.beacons.map(async ({ body }) => JSON.parse(await body.text()))), [
      { sessionId: 'speak-1', i: 'test-token' },
      { sessionId: 'tap-a-1', i: 'test-token' },
    ])
  })

  test('何もしていなければ送らない', async () => {
    const { scope } = await opened()
    scope.fire('pagehide')
    assert.deepEqual(scope.beacons, [])
  })
})

describe('読み上げ', () => {
  const T = TEXTS.ja
  const folded = (name) => T.announceFoldedEars.replace('{name}', name)

  /** 読み上げの依頼を控える偽の端末 */
  function listening() {
    const scope = fakeScope()
    /** @type {string[]} */
    const said = []
    scope.document.addEventListener('honiplug:announce', (event) => { said.push(event.detail) })

    return { scope, said }
  }

  test('前に選んだ機器が無い: 気付いた時に 1 回。抜き差しでは、繰り返さない', async () => {
    const { scope, said } = listening()
    await opened({ scope, saved: { inputDevice: { id: 'gone', label: 'G' } } })
    assert.deepEqual(said, [T.deviceUnavailable])
    scope.fire('devicechange')
    await settle()

    assert.deepEqual(said, [T.deviceUnavailable])
  })

  test('前に選んだ機器が在れば、言わない', async () => {
    const { scope, said } = listening()
    await opened({ scope, saved: { inputDevice: { id: 'mic-b', label: 'B' } } })
    assert.deepEqual(said, [])
  })

  test('止める（画面の口も、端末の通知のボタンも）: やめました', async () => {
    const { scope, said } = listening()
    const { session } = await opened({ scope })
    await session.start()
    await session.stop()
    assert.deepEqual(said, [T.announceStopped])
  })

  test('モデレーターに止められた: やめましたを先に言い、終わりの知らせ（トーストが読み上げる）が後から来る', async () => {
    const { scope, said } = listening()
    const { session, server } = await opened({ scope })
    await session.start()
    /** @type {unknown[]} 言った時の、終わりの知らせ */
    const endedWhenSaid = []
    scope.document.addEventListener('honiplug:announce', () => { endedWhenSaid.push(session.ended()) })
    server.socket.emit('main', 'mogomogo:mogomogoStoppedByModerator', {})
    await settle()

    assert.deepEqual(said, [T.announceStopped])
    assert.deepEqual(endedWhenSaid, [null])
    assert.equal(session.ended().reason, 'moderator')
  })

  test('ひとりでに終わった時は、終わりの知らせの文だけ（やめましたは言わない）', async () => {
    const { scope, said } = listening()
    const { session, client } = await opened({ scope })
    await session.start()
    await client.sessions[0].end('replaced')
    assert.deepEqual(said, [])
  })

  test('相手が始め直して聞き直せたら、聞き耳を立てたことを読み上げる', async () => {
    const { scope, said } = listening()
    const { session, server } = await opened({ scope })
    await session.listen('a')
    said.length = 0
    server.socket.emit(USERS_CHANNEL, 'started', lite('a'))
    await settle()

    assert.deepEqual(said, [T.announcePrickedEars.replace('{name}', 'A')])
  })

  test('相手が始め直して聞き直せなければ、失敗のわけを持つ終わり（読み上げは、終わりの知らせ）', async () => {
    let started = 0
    const { scope, said } = listening()
    const { session, server } = await opened({
      scope,
      routes: {
        'mogomogo/listen/start': () => {
          if (++started > 1) apiError('NOT_MOGOMOGOING')()
          return { sessionId: 'tap-a-1', tracks: [], requiresImmediateRenegotiation: false }
        },
      },
    })

    await session.listen('a')
    said.length = 0
    server.socket.emit(USERS_CHANNEL, 'started', lite('a'))
    await settle()

    assert.deepEqual(said, [])
    assert.deepEqual(session.ended(), { id: 'ended-1', role: 'listen', reason: 'restartFailed', name: 'A', failure: 'notMogomogoing', detail: null })
  })

  test('聞き耳を全部畳む（端末の通知のボタン）: 相手ごとに言う。聞いていない相手は言わない', async () => {
    const { scope, said } = listening()
    const { session } = await opened({ scope })
    await session.listen('a')
    await session.listen('b')
    await session.unlistenAll()
    await session.unlisten('a')

    assert.deepEqual(said, [folded('A'), folded('B')])
  })

  test('管理の設定で切られた: 配信と聞き耳の両方', async () => {
    const { scope, said } = listening()
    const { session, host } = await opened({ scope })
    await session.start()
    await session.listen('a')
    host.disable()
    await settle()

    assert.deepEqual([...said].sort(), [T.announceStopped, folded('A')].sort())
  })
})

describe('常時表示', () => {
  test('常時表示の中身: 配信中・聞き耳中で設定が入の間', async () => {
    const { session, client } = await opened()
    assert.equal(session.ongoing(), null)

    await session.listen('b')
    assert.deepEqual(session.ongoing(), { mogomogoing: false, listeners: 0, hosts: ['B'], avatarUrl: `${ORIGIN}/avatar/me.png`, url: `${ORIGIN}/mogomogo` })

    await session.start()
    client.sessions[1].emit('tappersCount', 2)
    assert.deepEqual(session.ongoing(), { mogomogoing: true, listeners: 2, hosts: ['B'], avatarUrl: `${ORIGIN}/avatar/me.png`, url: `${ORIGIN}/mogomogo` })

    await session.updateSettings({ statusNotification: false })
    assert.equal(session.ongoing(), null)
  })
})
