// ears.js: 聞き耳。偽の通話のライブラリと偽のサーバーに繋いだ session.js ごしに確かめる
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { apiError, opened, rejectsWith } from './opened.fixture.js'
import { USERS_CHANNEL, fakeClient, lite, settle } from './server.fixture.js'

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

  test('サーバーが折り返しの合意（renegotiate）を求めたら、申し出を通話のライブラリへ渡し、その答えを、同じセッションで送る', async () => {
    const offer = { type: 'offer', sdp: 'offer' }
    const { session, client, paramsOf } = await opened({
      routes: {
        'mogomogo/listen/start': () => ({ sessionId: 'tap-a-1', tracks: [{ mid: '0' }], requiresImmediateRenegotiation: true, sessionDescription: offer }),
        'mogomogo/listen/renegotiate': () => undefined,
      },
    })

    await session.listen('a')

    assert.deepEqual(client.sessions[0].answer, {
      mogomogoSessionId: 'tap-a-1', tracks: [{ mid: '0' }], requiresImmediateRenegotiation: true, sessionDescription: offer,
    })
    assert.deepEqual(paramsOf('mogomogo/listen/renegotiate'), [{ sessionId: 'tap-a-1', sdp: 'answer' }])
    assert.equal(session.listening()[0].connecting, false)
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
})
