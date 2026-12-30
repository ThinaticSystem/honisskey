// muttering.js: 配信（始める・止める）と、入力の機器とチャンネルと、配信中のお知らせ。偽の通話のライブラリと偽のサーバーに繋いだ session.js ごしに確かめる
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { detailOf, reasonOf } from '../failure.js'
import { TEXTS } from '../texts.js'
import { apiError, opened, rejectsWith } from './opened.fixture.js'
import { CONFIG, ORIGIN, fakeClient, fakeScope, mediaError, settle } from './server.fixture.js'

describe('始める・止める', () => {
  /** @type {[string, Error | null][]} 題、起こす失敗（null は、成功） */
  const STARTS = [
    ['始まる', null],
    ['マイクが許可されない', mediaError('notAllowed')],
  ]

  for (const [outcome, failure] of STARTS) {
    test(`始めている途中に、もう 1 度始めると、同じ始まりを待つ（${outcome}）。始める要求は 1 回だけ`, async () => {
      const { session, server, client, names } = await opened()
      client.state.failStart = failure
      server.hold('mogomogo/config')
      const starts = [session.start(), session.start()]
      await settle()
      const during = await Promise.race([starts[1].then(() => '済んだ', () => '済んだ'), settle().then(() => '待っている')])

      server.release()
      const results = await Promise.allSettled(starts)

      assert.equal(during, '待っている')
      assert.deepEqual(results.map(({ status }) => status), failure === null ? ['fulfilled', 'fulfilled'] : ['rejected', 'rejected'])
      assert.equal(session.own().live, failure === null)
      assert.equal(names().filter((name) => name === 'mogomogo/config').length, 1)
      assert.equal(client.sessions.length, failure === null ? 1 : 0)
    })
  }

  test('止めている途中に始めると、止まってから始まる', async () => {
    const { session, server, names } = await opened()
    await session.start()
    server.hold('mogomogo/speak/stop')
    const stopping = session.stop()
    const starting = session.start()
    await settle()
    const during = names().filter((name) => name === 'mogomogo/speak/start').length

    server.release()
    await Promise.all([stopping, starting])

    assert.equal(during, 1)
    assert.equal(session.own().live, true)
    assert.equal(names().filter((name) => name === 'mogomogo/speak/start').length, 2)
  })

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
})

describe('お知らせ', () => {
  test('お知らせは配信中だけ。分は経過を丸める。設定を変えると時計を直す', async () => {
    const { session, client } = await opened()
    await session.start()
    const [mine] = client.sessions
    mine.emit('reminder', 15 * 60_000 + 10_000)

    assert.deepEqual(session.reminder(), { id: '1000-910000', minutes: 15, avatarUrl: `${ORIGIN}/avatar/me.png`, url: `${ORIGIN}/mogomogo` })

    await session.updateSettings({ reminderIntervalMinutes: 5 })
    assert.equal(mine.reminderInterval, 300000)

    await session.updateSettings({ reminder: false })
    assert.equal(mine.reminderInterval, undefined)

    await session.stop()
    assert.equal(session.reminder(), null)
  })
})
