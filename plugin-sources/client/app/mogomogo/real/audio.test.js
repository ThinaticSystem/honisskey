// session.js の音の版: 配信・聞き耳・入力・通知の設定・終わり方。偽の通話のライブラリと偽のサーバーを、本物の transport に差して確かめる
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { detailOf, reasonOf } from '../failure.js'
import { TEXTS } from '../texts.js'
import { createRealInfra } from './session.js'
import { ORIGIN, USERS_CHANNEL, fakeClient, fakeScope, fakeServer, fakeTimers, hostPorts, lite, settle } from './server.fixture.js'

const CONFIG = { iceServers: [{ urls: 'stun:x' }], keepAliveIntervalSec: 20, maxBitrate: 128000 }

/** @param {object} [options] */
async function opened({
  users = [lite('a'), lite('b')],
  saved = undefined,
  client = fakeClient(),
  scope = fakeScope(),
  routes = {},
  claims = [],
  pluginSettings = undefined,
} = {}) {
  const server = fakeServer({ users })
  let speaking = 0
  let tapping = 0
  Object.assign(server.routes, {
    i: () => ({
      id: 'me',
      policies: { 'mogomogo:canMogomogo': true, 'mogomogo:canListenMogomogo': true },
      ...(pluginSettings === undefined ? {} : { pluginSettings }),
    }),
    'mogomogo/config': () => CONFIG,
    'mogomogo/speak/start': () => ({ sessionId: `speak-${++speaking}`, sessionDescription: { type: 'answer', sdp: 'answer' } }),
    'mogomogo/listen/start': (params) => ({ sessionId: `tap-${params.userId}-${++tapping}`, tracks: [], requiresImmediateRenegotiation: false }),
    'mogomogo/listen/stop': () => undefined,
    'i/plugin-settings/update': () => undefined,
    ...routes,
  })
  if (saved !== undefined) for (const [key, value] of Object.entries(saved)) scope.localStorage.setItem(`mogomogo:${key}`, JSON.stringify(value))
  const timers = fakeTimers()
  const host = hostPorts(server, timers, 't')
  const infra = await createRealInfra(
    {
      origin: ORIGIN,
      token: () => 't',
      user: () => ({ id: 'me', avatarUrl: `${ORIGIN}/me.png` }),
      claimAchievement: (name) => {
        claims.push(name)
      },
      ...host.ports,
    },
    { language: () => 'ja', client, io: { scope }, clock: timers },
  )
  const { session } = infra
  let told = 0
  session.subscribe(() => {
    told += 1
  })
  const settingsSeen = []
  session.watchSettings((next) => {
    settingsSeen.push(next)
  })
  server.socket.accept()
  await settle()
  const names = () => server.requests.map((request) => request.endpoint)
  const paramsOf = (endpoint) => server.requests.filter((request) => request.endpoint === endpoint).map(({ params: { i: _token, ...params } }) => params)
  return { server, timers, infra, session, client, scope, claims, names, paramsOf, settingsSeen, told: () => told, host }
}

const rejectsWith = (promise, reason) => assert.rejects(promise, (error) => {
  assert.equal(reasonOf(error), reason)
  return true
})
const apiError = (code, status = 400) => () => { throw { status, error: { code, id: 'x' } } }

describe('ページを開いただけ', () => {
  test('mogomogo/users のほかに要求を出さない（`i` も config も読まない）', async () => {
    const { names } = await opened()
    assert.deepEqual(names(), ['mogomogo/users'])
  })
})

describe('始める・止める', () => {
  test('config を読んでから始め、人数・実績を出し、止めると同じ引数で送る', async () => {
    const { session, names, paramsOf, claims, client } = await opened()
    const starting = session.start()
    assert.equal(session.inputs().locked, true)
    await starting
    assert.deepEqual(names().slice(-2), ['mogomogo/config', 'mogomogo/speak/start'])
    assert.equal(session.own().live, true)
    assert.equal(session.own().listeners, 0)
    assert.equal(session.listed(), true)
    assert.equal(session.inputs().locked, false)
    assert.deepEqual(claims, ['mogomogo1'])
    const [mine] = client.sessions
    assert.deepEqual(
      {
        maxBitrate: mine.options.maxBitrate,
        keepAliveInterval: mine.options.keepAliveInterval,
        rtc: mine.options.rtcConfiguration,
        fallback: mine.options.fallbackToDefaultDevice,
        mode: mine.options.channelMode,
        reminder: mine.options.reminderInterval,
      },
      {
        maxBitrate: 128000,
        keepAliveInterval: 20000,
        rtc: { iceServers: CONFIG.iceServers, bundlePolicy: 'max-bundle' },
        fallback: true,
        mode: 'stereo',
        reminder: 900000,
      },
    )
    await session.stop()
    assert.equal(session.own().live, false)
    assert.equal(session.listed(), false)
    assert.equal(session.ended(), null)
    assert.deepEqual(paramsOf('mogomogo/speak/stop'), [{ sessionId: 'speak-1' }])
    await session.start()
    assert.equal(names().filter((name) => name === 'mogomogo/config').length, 1, '2 回目は読み直さない')
  })

  test('config を読めなければ、次に読み直す', async () => {
    let fail = true
    const { session } = await opened({ routes: { 'mogomogo/config': () => { if (fail) throw new TypeError('offline'); return CONFIG } } })
    await rejectsWith(session.start(), 'network')
    assert.equal(session.own().live, false)
    fail = false
    await session.start()
    assert.equal(session.own().live, true)
  })

  for (const [code, reason] of [['MOGOMOGO_DISABLED', 'disabled'], ['MOGOMOGO_NOT_ALLOWED', 'notAllowed'], ['MOGOMOGO_UNAVAILABLE', 'unavailable']]) {
    test(`サーバーが断ると ${reason}`, async () => {
      const { session } = await opened({ routes: { 'mogomogo/speak/start': apiError(code) } })
      await rejectsWith(session.start(), reason)
      assert.equal(session.own().live, false)
      assert.equal(session.inputs().locked, false)
    })
  }

  for (const [thrown, reason] of [
    [{ code: 'MEDIA_INPUT_ERROR', reason: 'notAllowed' }, 'micNotAllowed'],
    [{ code: 'MEDIA_INPUT_ERROR', reason: 'notFound' }, 'micNotFound'],
    [{ code: 'MEDIA_INPUT_ERROR', reason: 'notReadable' }, 'micNotReadable'],
    [{ code: 'WEB_RTC_ERROR', reason: 'connectionTimedOut' }, 'connectionTimedOut'],
  ]) {
    test(`マイク・通話の失敗は ${reason}`, async () => {
      const client = fakeClient()
      // ライブラリの失敗は Error（code と reason を持つ）
      client.state.failStart = Object.assign(new Error(thrown.reason), thrown)
      const { session } = await opened({ client })
      await rejectsWith(session.start(), reason)
    })
  }

  test('マイクの原因の分からない失敗は、micUnknown と、ブラウザーのエラー名を持つ', async () => {
    const client = fakeClient()
    client.state.failStart = Object.assign(new Error('Audio input failed'), {
      code: 'MEDIA_INPUT_ERROR',
      reason: 'unknown',
      cause: new DOMException('x', 'AbortError'),
    })
    const { session } = await opened({ client })
    await assert.rejects(session.start(), (error) => reasonOf(error) === 'micUnknown' && detailOf(error) === 'AbortError')
  })

  test('人数の知らせ（stream と keep-alive）を出し、5 人で実績', async () => {
    const { session, server, client, claims } = await opened()
    await session.start()
    server.socket.emit('main', 'mogomogo:mogomogoListenersCountUpdated', { listenersCount: 2 })
    assert.equal(session.own().listeners, 2)
    client.sessions[0].emit('tappersCount', 5)
    assert.equal(session.own().listeners, 5)
    assert.ok(claims.includes('mogomogoListeners5'))
  })

  test('つなぎ直しと届かないの印', async () => {
    const { session, client } = await opened()
    await session.start()
    const [mine] = client.sessions
    mine.emit('reconnecting')
    assert.equal(session.own().reconnecting, true)
    mine.emit('reconnected')
    assert.equal(session.own().reconnecting, false)
    mine.emit('backendReachable', false)
    assert.equal(session.own().unreachable, true)
    mine.emit('backendReachable', true)
    assert.equal(session.own().unreachable, false)
  })

  for (const reason of ['sessionLost', 'replaced', 'rejected', 'backendUnreachable', 'connectionFailed']) {
    test(`ひとりでに終わると ended にわけ ${reason}`, async () => {
      const { session, client } = await opened()
      await session.start()
      await client.sessions[0].end(reason)
      assert.equal(session.own().live, false)
      assert.deepEqual(session.ended(), { id: 'ended-1', role: 'speak', reason, name: null })
    })
  }

  test('モデレーターに止められると、すぐ止めて moderator', async () => {
    const { session, server, paramsOf } = await opened()
    await session.start()
    server.socket.emit('main', 'mogomogo:mogomogoStoppedByModerator', {})
    await settle()
    assert.equal(session.own().live, false)
    assert.equal(session.ended().reason, 'moderator')
    assert.equal(paramsOf('mogomogo/speak/stop').length, 1)
  })

  test('keep-alive の答えの変換（配信）', async () => {
    const answers = {
      NOT_MOGOMOGOING: { isActive: false },
      MOGOMOGO_DISABLED: { isActive: false },
      MOGOMOGO_REPLACED: { isActive: false, reason: 'replaced' },
      MOGOMOGO_NOT_ALLOWED: { isActive: false, reason: 'rejected' },
    }
    const { session, server, client } = await opened()
    await session.start()
    const { transport } = client.sessions[0].options
    for (const [code, expected] of Object.entries(answers)) {
      server.routes['mogomogo/speak/keep-alive'] = apiError(code)
      assert.deepEqual(await transport.keepAlive({ mogomogoSessionId: 's' }), expected, code)
    }
    server.routes['mogomogo/speak/keep-alive'] = () => ({ listenersCount: 3 })
    assert.deepEqual(await transport.keepAlive({ mogomogoSessionId: 's' }), { isActive: true, tappersCount: 3 })
    server.routes['mogomogo/speak/keep-alive'] = apiError('INTERNAL_ERROR', 500)
    await assert.rejects(transport.keepAlive({ mogomogoSessionId: 's' }))
  })
})

describe('入力の機器とチャンネル', () => {
  test('許可の前（id が空）は、覚えた機器だけを選択肢に残す', async () => {
    const client = fakeClient({ devices: [{ deviceId: '', label: '' }] })
    const { session } = await opened({ client, saved: { inputDevice: { id: 'mic-z', label: 'Z' }, channelModes: { 'mic-z': 'left' } } })
    assert.deepEqual(session.inputs(), { devices: [{ id: 'mic-z', label: 'Z' }], deviceId: 'mic-z', channelMode: 'left', monoInput: false, locked: false })
  })

  test('覚えた機器が無ければ、既定にして知らせる', async () => {
    const { session } = await opened({ saved: { inputDevice: { id: 'gone', label: 'G' }, channelModes: { '': 'mono', gone: 'left' } } })
    assert.equal(session.inputs().deviceId, null)
    assert.equal(session.inputs().channelMode, 'mono')
    assert.equal(session.own().deviceUnavailable, true)
  })

  test('選ぶと端末に覚え、配信中は途切れず替える（機器ごとのチャンネルを戻す）', async () => {
    const { session, client, scope } = await opened({ saved: { channelModes: { 'mic-b': 'right' } } })
    await session.start()
    await session.selectInputDevice('mic-b')
    const [mine] = client.sessions
    assert.deepEqual(mine.switched, ['mic-b'])
    assert.equal(mine.channelMode, 'right')
    assert.equal(session.inputs().channelMode, 'right')
    await session.setChannelMode('mono')
    assert.equal(mine.channelMode, 'mono')
    assert.deepEqual(JSON.parse(scope.stored.get('mogomogo:inputDevice')), { id: 'mic-b', label: 'B' })
    assert.deepEqual(JSON.parse(scope.stored.get('mogomogo:channelModes')), { 'mic-b': 'mono' })
    await session.selectInputDevice(null)
    assert.equal(JSON.parse(scope.stored.get('mogomogo:inputDevice')), null)
  })

  test('始めている途中の変更は、始まるのを待つ', async () => {
    const { session, client } = await opened()
    const starting = session.start()
    const choosing = session.selectInputDevice('mic-b')
    await Promise.all([starting, choosing])
    assert.deepEqual(client.sessions[0].switched, ['mic-b'])
  })

  test('前に選んだ機器が使えず既定で始めたら、知らせて既定にする', async () => {
    const client = fakeClient()
    client.state.unavailable = 'mic-a'
    const { session } = await opened({ client, saved: { inputDevice: { id: 'mic-a', label: 'A' }, channelModes: { '': 'left', 'mic-a': 'right' } } })
    await session.start()
    assert.equal(session.inputs().deviceId, null)
    assert.equal(session.inputs().channelMode, 'left')
    assert.equal(session.own().deviceUnavailable, true)
  })

  test('モノラルの機器なら monoInput（配信中だけ）', async () => {
    const { session } = await opened({ client: fakeClient({ channels: 1 }) })
    assert.equal(session.inputs().monoInput, false)
    await session.start()
    assert.equal(session.inputs().monoInput, true)
    await session.stop()
    assert.equal(session.inputs().monoInput, false)
  })
})

describe('聞く', () => {
  test('繋いでいる途中も聞いている。音量、人数、実績、やめる', async () => {
    const { session, claims, client, paramsOf, names } = await opened()
    const listening = session.listen('a')
    assert.equal(session.listeningTo('a'), true)
    assert.deepEqual(
      session.listening().map(({ id, connecting, listeners, volume }) => ({ id, connecting, listeners, volume })),
      [{ id: 'a', connecting: true, listeners: null, volume: 1 }],
    )
    session.setVolume('a', 0.4)
    await listening
    assert.deepEqual(names().slice(-2), ['mogomogo/config', 'mogomogo/listen/start'])
    assert.deepEqual(paramsOf('mogomogo/listen/start'), [{ userId: 'a' }])
    assert.equal(client.sessions[0].volume, 0.4)
    assert.deepEqual(claims, ['prickEars1'])
    assert.equal((await session.broadcasters()).find((found) => found.id === 'a').listening, true)
    client.sessions[0].emit('tappersCount', 4)
    assert.equal(session.listening()[0].listeners, 4)
    session.setVolume('a', 0.2)
    assert.equal(client.sessions[0].volume, 0.2)
    await session.unlisten('a')
    assert.deepEqual(session.listening(), [])
    assert.deepEqual(paramsOf('mogomogo/listen/stop'), [{ sessionId: 'tap-a-1' }])
    assert.equal(session.ended(), null)
  })

  test('全部やめる', async () => {
    const { session, paramsOf } = await opened()
    await session.listen('a')
    await session.listen('b')
    await session.unlistenAll()
    assert.deepEqual(session.listening(), [])
    assert.deepEqual(paramsOf('mogomogo/listen/stop').map((params) => params.sessionId), ['tap-a-1', 'tap-b-2'])
  })

  test('相手がやめた（stream の stopped）で畳んで知らせる', async () => {
    const { session, server } = await opened()
    await session.listen('a')
    server.socket.emit(USERS_CHANNEL, 'stopped', { userId: 'a' })
    await settle()
    assert.deepEqual(session.listening(), [])
    assert.deepEqual(session.ended(), { id: 'ended-1', role: 'listen', reason: 'sessionLost', name: 'A' })
  })

  test('相手が始め直したら、音量を引き継いで聞き直す（知らせない）', async () => {
    const { session, server, paramsOf } = await opened()
    await session.listen('a')
    session.setVolume('a', 0.3)
    server.socket.emit(USERS_CHANNEL, 'started', lite('a'))
    await settle()
    assert.equal(session.listening()[0].volume, 0.3)
    assert.equal(paramsOf('mogomogo/listen/start').length, 2)
    assert.deepEqual(paramsOf('mogomogo/listen/stop'), [{ sessionId: 'tap-a-1' }])
    assert.equal(session.ended(), null)
  })

  test('もうやめていた相手は、一覧から外して notMogomogoing', async () => {
    const { session } = await opened({ routes: { 'mogomogo/listen/start': apiError('NOT_MOGOMOGOING') } })
    await rejectsWith(session.listen('a'), 'notMogomogoing')
    assert.deepEqual(session.listening(), [])
    assert.deepEqual((await session.broadcasters()).map((found) => found.id), ['b'])
  })

  test('聞けないと断られたら listenNotAllowed', async () => {
    const { session } = await opened({ routes: { 'mogomogo/listen/start': apiError('MOGOMOGO_LISTEN_NOT_ALLOWED') } })
    await rejectsWith(session.listen('a'), 'listenNotAllowed')
  })

  test('繋いでいる途中にやめたら、何も出さない', async () => {
    let answer
    const { session, client } = await opened({ routes: { 'mogomogo/listen/start': () => new Promise((resolve) => { answer = resolve }) } })
    const listening = session.listen('a')
    await settle()
    await session.unlisten('a')
    answer({ sessionId: 'late', tracks: [], requiresImmediateRenegotiation: false })
    await listening
    await settle()
    assert.deepEqual(session.listening(), [])
    assert.equal(client.sessions[0].ended, true)
  })

  test('keep-alive の答えの変換（聞き耳）', async () => {
    const answers = {
      NO_SUCH_LISTEN_SESSION: { isActive: false },
      MOGOMOGO_DISABLED: { isActive: false },
      MOGOMOGO_LISTEN_NOT_ALLOWED: { isActive: false, reason: 'rejected' },
    }
    const { session, server, client } = await opened()
    await session.listen('a')
    const { transport } = client.sessions[0].options
    for (const [code, expected] of Object.entries(answers)) {
      server.routes['mogomogo/listen/keep-alive'] = apiError(code)
      assert.deepEqual(await transport.keepAlive({ mogomogoSessionId: 's' }), expected, code)
    }
    server.routes['mogomogo/listen/keep-alive'] = () => ({ isMogomogoing: false, listenersCount: 0 })
    assert.deepEqual(await transport.keepAlive({ mogomogoSessionId: 's' }), { isActive: false })
    server.routes['mogomogo/listen/keep-alive'] = () => ({ isMogomogoing: true, listenersCount: 2 })
    assert.deepEqual(await transport.keepAlive({ mogomogoSessionId: 's' }), { isActive: true, tappersCount: 2 })
  })

  for (const [reason, expected] of [
    ['sessionLost', 'sessionLost'],
    ['backendUnreachable', 'backendUnreachable'],
    ['connectionFailed', 'connectionFailed'],
    ['rejected', 'rejected'],
  ]) {
    test(`ひとりでに畳まれると ended ${reason}`, async () => {
      const { session, client } = await opened()
      await session.listen('a')
      await client.sessions[0].end(reason)
      assert.deepEqual(session.ended(), { id: 'ended-1', role: 'listen', reason: expected, name: 'A' })
    })
  }

  test('自動再生が止められたら blocked。勝手には再生し直さず、resumePlayback で全部を再生する', async () => {
    const { session, client, scope } = await opened()
    await session.listen('a')
    await session.listen('b')
    client.sessions[0].emit('playbackBlocked', true)
    assert.deepEqual(session.listening().map((heard) => heard.blocked), [true, false])
    scope.fire('pointerdown')
    scope.fire('keydown')
    assert.equal(client.sessions[0].resumed, 0)
    await session.resumePlayback()
    assert.deepEqual(client.sessions.map((one) => one.resumed), [1, 1])
    client.sessions[0].emit('playbackBlocked', false)
    assert.deepEqual(session.listening().map((heard) => heard.blocked), [false, false])
  })

  test('ライブラリが音量を変えられないと言えば、そう答える', async () => {
    const client = fakeClient()
    client.isVolumeAdjustable = () => false
    const { session } = await opened({ client })
    assert.equal(session.volumeAdjustable(), false)
    assert.equal((await opened()).session.volumeAdjustable(), true)
  })

  test('見ている側が例外を投げても、止める処理は通話を閉じる', async () => {
    const client = fakeClient()
    const { session } = await opened({ client })
    await session.start()
    await settle()
    let broken = true
    session.subscribe(() => { if (broken) throw new Error('broken part') })
    await session.stop().catch(() => {})
    broken = false
    await settle()
    assert.equal(client.sessions[0].ended, true)
  })

  test('入口がライブラリの名前を 1 つ渡し忘れると、起こす時に断る（黙って「変えられる」にしない）', async () => {
    const client = fakeClient()
    delete client.isVolumeAdjustable
    await assert.rejects(opened({ client }), /isVolumeAdjustable/)
  })
})

describe('入力の機器が抜けた時の問い', () => {
  test('問いは 1 つ。答える前は何も替えず、切り替えると覚えた機器を変えずに既定へ。止まると問いは消え、押しても何も起きない', async () => {
    const { session, client, scope } = await opened({ saved: { inputDevice: { id: 'mic-b', label: 'B' } } })
    assert.equal(session.inputLost(), null)
    await session.start()
    const [mine] = client.sessions
    mine.emit('inputEnded')
    const asked = session.inputLost()
    mine.emit('inputEnded')
    assert.deepEqual(session.inputLost(), asked)
    assert.deepEqual(mine.switched, [])
    await session.switchToDefaultInput()
    assert.deepEqual(mine.switched, [undefined])
    assert.equal(session.inputLost(), null)
    assert.equal(session.inputs().deviceId, null)
    assert.equal(session.own().deviceUnavailable, true)
    assert.equal(scope.localStorage.getItem('mogomogo:inputDevice'), JSON.stringify({ id: 'mic-b', label: 'B' }))
    mine.emit('inputEnded')
    assert.notEqual(session.inputLost().id, asked.id)
    await session.stop()
    assert.equal(session.inputLost(), null)
    await session.switchToDefaultInput()
    assert.deepEqual(mine.switched, [undefined])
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

describe('お知らせと常時表示', () => {
  test('お知らせは配信中だけ。分は経過を丸める。設定を変えると時計を直す', async () => {
    const { session, client } = await opened()
    await session.start()
    const [mine] = client.sessions
    mine.emit('reminder', 15 * 60_000 + 10_000)
    assert.deepEqual(session.reminder(), { id: '1000-910000', minutes: 15, avatarUrl: `${ORIGIN}/me.png`, url: `${ORIGIN}/mogomogo` })
    await session.updateSettings({ reminderIntervalMinutes: 5 })
    assert.equal(mine.reminderInterval, 300000)
    await session.updateSettings({ reminder: false })
    assert.equal(mine.reminderInterval, undefined)
    await session.stop()
    assert.equal(session.reminder(), null)
  })

  test('常時表示の中身: 配信中・聞き耳中で設定が入の間', async () => {
    const { session, client } = await opened()
    assert.equal(session.ongoing(), null)
    await session.listen('b')
    assert.deepEqual(session.ongoing(), { mogomogoing: false, listeners: 0, hosts: ['B'], avatarUrl: `${ORIGIN}/me.png`, url: `${ORIGIN}/mogomogo` })
    await session.start()
    client.sessions[1].emit('tappersCount', 2)
    assert.deepEqual(session.ongoing(), { mogomogoing: true, listeners: 2, hosts: ['B'], avatarUrl: `${ORIGIN}/me.png`, url: `${ORIGIN}/mogomogo` })
    await session.updateSettings({ statusNotification: false })
    assert.equal(session.ongoing(), null)
  })
})

describe('通知の設定', () => {
  test('起こした時の account の設定を読み、足りない値は既定。要求は増えない', async () => {
    const { session, names } = await opened({ pluginSettings: { mogomogo: { reminderIntervalMinutes: 30 } } })
    assert.deepEqual(await session.reminderSettings(), { id: 'reminder', enabled: true, intervalMinutes: 30 })
    assert.equal(names().filter((name) => name === 'i').length, 0)
  })

  test('丸ごと置き換えて保存し、見る人に知らせる。範囲外は送らない', async () => {
    const { session, paramsOf, settingsSeen } = await opened()
    await session.updateSettings({ reminderIntervalMinutes: 30 })
    assert.deepEqual(paramsOf('i/plugin-settings/update'), [
      { name: 'mogomogo', value: { reminder: true, reminderIntervalMinutes: 30, statusNotification: true } },
    ])
    assert.equal(settingsSeen.at(-1).reminder.intervalMinutes, 30)
    await session.updateSettings({ reminderIntervalMinutes: 0 })
    assert.equal(paramsOf('i/plugin-settings/update').length, 1)
  })

  test('保存を断られたら、値を変えない', async () => {
    const { session } = await opened({ routes: { 'i/plugin-settings/update': apiError('RATE_LIMIT_EXCEEDED', 429) } })
    await rejectsWith(session.updateSettings({ reminder: false }), 'rateLimited')
    assert.equal((await session.reminderSettings()).enabled, true)
  })

  test('ホストの account の設定が変わったら映す。決まりだけの変更では、この画面で保存した値を戻さない', async () => {
    const { session, host, settingsSeen } = await opened()
    await session.updateSettings({ reminderIntervalMinutes: 30 })
    host.update({ policies: { canMogomogo: true } })
    assert.equal((await session.reminderSettings()).intervalMinutes, 30)
    assert.equal(settingsSeen.length, 1)
    host.update({ settings: { reminder: false } })
    assert.equal((await session.reminderSettings()).enabled, false)
    assert.equal(settingsSeen.length, 2)
  })

  test('通知のボタンに対応する端末だけ、常時表示の節を出す。許可が無いと notPermitted', async () => {
    const Notification = Object.assign(() => {}, { maxActions: 2, permission: 'default', prototype: { actions: [] } })
    Notification.prototype = { actions: [] }
    const { session } = await opened({ scope: fakeScope({ notification: Notification }) })
    assert.deepEqual(await session.statusNotificationSettings(), { id: 'statusNotification', enabled: true, notPermitted: true })
    assert.equal(await (await opened()).session.statusNotificationSettings(), null)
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
      { sessionId: 'speak-1', i: 't' },
      { sessionId: 'tap-a-1', i: 't' },
    ])
  })

  test('何もしていなければ送らない', async () => {
    const { scope } = await opened()
    scope.fire('pagehide')
    assert.deepEqual(scope.beacons, [])
  })
})

describe('ライブラリを持たない入口', () => {
  test('始める・聞くは「このブラウザーでは使えません」。通話の要求は出さない', async () => {
    const { session, names } = await opened({ client: null })
    await rejectsWith(session.start(), 'micNotSupported')
    await rejectsWith(session.listen('a'), 'micNotSupported')
    assert.ok(!names().some((name) => name.startsWith('mogomogo/speak') || name.startsWith('mogomogo/listen') || name === 'mogomogo/config'))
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

describe('入力の機器の欄を開いた時の許可', () => {
  /** 許可の前は id も名前も空で、求められると、答え（granted）に従う偽のライブラリ */
  function gated({ granted = true, devices = [{ deviceId: 'mic-a', label: 'A' }] } = {}) {
    const client = fakeClient({ devices })
    /** @type {boolean[]} 一覧を取るたびに、許可を求めたか */
    const asked = []
    let permitted = false
    client.listAudioInputDevices = async ({ requestPermission = false } = {}) => {
      asked.push(requestPermission)
      if (requestPermission && !permitted) {
        if (!granted) throw Object.assign(new Error('Audio input failed: Permission denied'), { code: 'MEDIA_INPUT_ERROR', reason: 'notAllowed' })
        permitted = true
      }
      return permitted ? client.state.devices : [{ kind: 'audioinput', deviceId: '', label: '' }]
    }
    return { client, asked }
  }

  test('開いただけでは求めない。開いた時に求めて、機器を選べるようになる', async () => {
    const { client, asked } = gated()
    const { session } = await opened({ client })
    assert.deepEqual([asked, session.inputs().devices], [[false], []])
    await session.loadDevices({ requestPermission: true })
    assert.deepEqual([asked, session.inputs().devices], [[false, true], [{ id: 'mic-a', label: 'A' }]])
  })

  test('断られたら、「マイクの使用が許可されていません」のわけで失敗し、ログに残る', async (t) => {
    const logged = []
    t.mock.method(console, 'error', (text) => { logged.push(text) })
    const { client } = gated({ granted: false })
    const { session } = await opened({ client })
    await rejectsWith(session.loadDevices({ requestPermission: true }), 'micNotAllowed')
    assert.deepEqual(logged, ['[mogomogo] Failed to list the input devices'])
    assert.deepEqual(session.inputs().devices, [])
  })

  test('前に選んだ機器が無ければ、開くたびに読み上げる', async () => {
    const scope = fakeScope()
    const said = []
    scope.document.addEventListener('honiplug:announce', (event) => { said.push(event.detail) })
    const { client } = gated()
    const { session } = await opened({ client, scope, saved: { inputDevice: { id: 'gone', label: 'G' } } })
    assert.deepEqual(said, [], '許可の前は、判断しない')
    await session.loadDevices({ requestPermission: true })
    await session.loadDevices({ requestPermission: true })
    assert.deepEqual(said, [TEXTS.ja.deviceUnavailable, TEXTS.ja.deviceUnavailable])
  })

  test('通話のライブラリの無い入口では、「このブラウザーではマイクを使えません」', async () => {
    const { session } = await opened({ client: null })
    await rejectsWith(session.loadDevices({ requestPermission: true }), 'micNotSupported')
  })
})
