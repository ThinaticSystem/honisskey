// 画面の app/mogomogo/app.js が、本物の入口から作ったインフラ層で、最初の状態を作れる（偽のサーバーと、画面の木の偽のホスト。ブラウザーは使わない）。
// zod と lit は画面の木の外の依存なので、test/run.sh が、今ある node_modules へのリンクを置く
import { after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mogomogo } from '../app.js'
import { TEXTS } from '../texts.js'
import { createFakeHost } from '../../../host/misskey.fixture.js'
import { misskeyPlugin } from '../../../adapter/misskey.js'
import { mogomogoSettings } from '../app.js'
import { createRealInfra } from './session.js'
import { ORIGIN, USERS_CHANNEL, fakeClient, fakeScope, fakeServer, fakeTimers, hostPorts, lite, settle } from './server.fixture.js'

const opened = []
after(() => { for (const infra of opened) infra.close() })

/** 本物のインフラ層と、宣言と、その利用者のセッション */
async function declared({ users = [lite('a')], policies, moderator = false, identity = 'me' } = {}) {
  const server = fakeServer({ users, ...(policies === undefined ? {} : { policies }) })
  const timers = fakeTimers()
  const host = createFakeHost({
    origin: ORIGIN,
    user: { id: 'me', username: 'me', avatarUrl: `${ORIGIN}/avatar/me.png`, isModerator: moderator },
    token: 'test-token',
  })
  Object.assign(host.host, hostPorts(server, timers, 'test-token').ports)
  const infra = await createRealInfra(host.host, { language: () => 'ja', clock: timers })
  opened.push(infra)
  const session = mogomogo(infra).connect({ kind: 'person', client: null, identity })
  server.socket.accept()
  await settle()
  const read = async (name, input = {}) => {
    const loaded = await session.load(name, input)
    return loaded.ok ? loaded.value : loaded.error
  }
  const run = async (name, input, options) => {
    let last = {}
    for await (const event of session.invoke(name, input, options)) last = event
    return last
  }
  return { server, session, read, run, infra }
}

describe('宣言（app.js）に本物を渡す', () => {
  test('どの状態も、例外なく最初の値が読める', async () => {
    const { read } = await declared({ users: [lite('a'), lite('far', { host: 'other.example', avatarUrl: null })] })
    assert.deepEqual(await read('broadcast'), {
      id: 'me',
      avatarUrl: `${ORIGIN}/avatar/me.png`,
      live: false,
      listed: false,
      listeners: null,
      deviceUnavailable: false,
    })
    assert.deepEqual((await read('broadcasters')).map((found) => found.id), ['a', 'far'])
    assert.equal(await read('onAir'), null)
    assert.deepEqual(await read('listening'), [])
    assert.deepEqual(await read('reminder'), { id: 'reminder', enabled: true, intervalMinutes: 15 })
    assert.equal(await read('statusNotification'), null)
    assert.equal(await read('reminderNotice'), null)
    assert.equal(await read('statusNotice'), null)
    assert.deepEqual(await read('ears', { user: 'a' }), { id: 'a', listening: false })
  })

  test('一覧が取れた後に見始めた面（後から置かれた、アバターの印など）にも、いまの一覧が届く', async () => {
    const { read, infra } = await declared()
    await read('broadcasters')
    /** @type {string[][]} */
    const seen = []
    const stop = infra.session.watchBroadcasters((list) => { seen.push(list.map((found) => found.id)) })
    await settle()
    assert.deepEqual(seen, [['a']])
    stop()
  })

  test('ほかの端末で始めた自分は、配信中と出さない（始めるまま。面も人数も無い）。一覧に居ること（アバターの印）だけが真になる', async () => {
    const { server, read, session } = await declared()
    await session.load('onAir')
    await session.load('broadcast')
    server.socket.emit(USERS_CHANNEL, 'started', lite('me'))
    server.socket.emit('main', 'mogomogo:mogomogoListenersCountUpdated', { listenersCount: 2 })
    assert.deepEqual(await read('broadcast'), {
      id: 'me',
      avatarUrl: `${ORIGIN}/avatar/me.png`,
      live: false,
      listed: true,
      listeners: null,
      deviceUnavailable: false,
    })
    assert.equal(await read('onAir'), null)
    assert.equal(session.can('stop', { broadcast: 'me' }), false)
  })

  test('モデレーターに止められても、この画面には終わりの知らせを出さない', async () => {
    const { server, read, session } = await declared({ users: [lite('me')] })
    await session.load('endedNotice')
    server.socket.emit('main', 'mogomogo:mogomogoStoppedByModerator', {})
    assert.equal(await read('endedNotice'), null)
  })

  test('モデレーターは stopAsModerator で止められ、一覧が変わる', async () => {
    const { server, read, run, session } = await declared({ moderator: true })
    await session.load('broadcasters')
    assert.equal((await run('stopAsModerator', { user: 'a' })).error?.code, 'confirmation_required')
    assert.equal(server.count('admin/mogomogo/stop'), 0, '確かめの前には送らない')
    assert.equal((await run('stopAsModerator', { user: 'a' }, { confirmed: true })).error, undefined)
    assert.equal(server.count('admin/mogomogo/stop'), 1)
    assert.deepEqual(await read('broadcasters'), [])
  })

  test('ライブラリを持たない入口の「始める」と「聞く」は、見出しと、このブラウザーでは使えない文で断る', async () => {
    const { run } = await declared()
    const start = await run('start', { broadcast: 'me' })
    assert.equal(start.error.message, `${TEXTS.ja.failedToStart}\n${TEXTS.ja._errors.micNotSupported}`)
    const listen = await run('prickEars', { user: 'a' })
    assert.equal(listen.error.message, `${TEXTS.ja.failedToPrickEars}\n${TEXTS.ja._errors.micNotSupported}`)
  })

  test('聞けない利用者には、一覧を見せない', async () => {
    const { read } = await declared({ policies: { 'mogomogo:canMogomogo': true } })
    assert.equal((await read('broadcasters')).code, 'not_permitted')
    assert.equal((await read('broadcast')).live, false)
  })
})

/** 通話のライブラリ（偽）を持つ本物のインフラ層を、宣言と Misskey のアダプターに載せる */
async function mounted({ policies = { 'mogomogo:canMogomogo': true, 'mogomogo:canListenMogomogo': true }, moderator = false, users = [lite('a')] } = {}) {
  const server = fakeServer({ users, policies })
  Object.assign(server.routes, {
    'mogomogo/config': () => ({ iceServers: [], keepAliveIntervalSec: 40, maxBitrate: 1 }),
    'mogomogo/speak/start': () => ({ sessionId: 's1', sessionDescription: { type: 'answer', sdp: '' } }),
  })
  const timers = fakeTimers()
  const client = fakeClient()
  const host = createFakeHost({ origin: ORIGIN, user: { id: 'me', username: 'me', avatarUrl: null, isModerator: moderator }, token: 't', plugin: 'mogomogo' })
  const ports = hostPorts(server, timers, 't')
  Object.assign(host.host, ports.ports)
  const infra = await createRealInfra(host.host, { language: () => 'ja', client, io: { scope: fakeScope() }, clock: timers })
  opened.push(infra)
  const definition = mogomogo(infra)
  /** @type {any[]} */ const questions = []
  /** @type {string[]} */ const failed = []
  const notifier = {
    alert() {},
    tell() {},
    question: (/** @type {any} */ asked) => {
      questions.push(asked)
      return { close() {} }
    },
    fail: (/** @type {string} */ message) => {
      failed.push(message)
    },
    askable: () => false,
    ask: async () => {},
    pin: () => ({ set() {} }),
  }
  misskeyPlugin(host.host, { notifier, avatarMark: () => () => {}, pageLink: () => () => {} }).mount(definition, mogomogoSettings('ja').misskeyPlugin)
  const session = definition.connect({ kind: 'person', client: null, identity: 'me' })
  server.socket.accept()
  await settle()
  return { server, client, host, ports, infra, session, questions, failed }
}

describe('許可が配信中に外れた後の「やめる」（元の stopMogomogo は許可を見ない）', () => {
  for (const [name, policies] of /** @type {const} */ ([['聞くだけになった', { canListenMogomogo: true }], ['どちらも出来なくなった', {}]])) {
    test(`${name}人の「やめる」と、機器が抜けた時の窓の「やめる」は、マイクを放し、止める要求を 1 回出す`, async () => {
      const { server, client, ports, infra, session, questions, failed } = await mounted()
      for (const state of ['broadcast', 'onAir']) await session.load(state)
      await infra.session.start()
      await settle()
      client.sessions[0].emit('inputEnded')
      await settle()
      ports.update({ policies })
      await settle()
      assert.equal(client.sessions[0].ended, false)
      // 面は、状態を読み直してから口を描く
      for (const state of ['broadcast', 'onAir']) await session.load(state)
      assert.equal(session.can('stop', { broadcast: 'me' }), true, '右下の面とページの「やめる」が押せる')
      questions[0].answered(false)
      await settle()
      assert.equal(client.sessions[0].ended, true)
      assert.equal(server.count('mogomogo/speak/stop'), 1)
      assert.deepEqual(failed, [])
    })
  }
})

describe('問いの窓の口の、指す先が無い時', () => {
  test('黙って戻らず、口の名前を言う誤りを出す', async () => {
    const { client, infra, questions, failed } = await mounted()
    await infra.session.start()
    await settle()
    client.sessions[0].emit('inputEnded')
    await settle()
    await infra.session.stop()
    await settle()
    questions[0].answered(false)
    await settle()
    assert.deepEqual(failed, [`「${TEXTS.ja.stop}」は、いま実行できません`])
  })
})

describe('聞く許可の無いモデレーター', () => {
  test('管理の利用者のページの「止める」は出る。ページの節・ウィジェットの一覧は読めないまま', async () => {
    const { session, host } = await mounted({ policies: { 'mogomogo:canMogomogo': true }, moderator: true })
    const pointed = { id: 'a', username: 'a', isMuted: false }
    host.openPlace('admin.user', pointed)
    await settle()
    assert.equal(host.openPlace('admin.user', pointed).length, 1)
    assert.equal((await session.load('broadcasters')).ok, false)
  })
})

// 元の版の `prickEars` は、繋いでいる途中に畳まれたら、何も言わずに戻る（口は、聞いている相手の一覧に従う）
describe('聞き耳を繋いでいる途中に、相手がやめた', () => {
  test('聞き耳は立たない。画面の覚えは「聞いている」に残らず、相手が始め直したら、また「聞き耳を立てる」を押せる', async () => {
    const { server, session, failed } = await mounted()
    const answer = Promise.withResolvers()
    Object.assign(server.routes, {
      'mogomogo/listen/start': () => answer.promise,
      'mogomogo/listen/stop': () => undefined,
    })
    // 画面と同じく、見続ける（見ている側が居ないと、知らせを受ける状態は、読むたびに読み直される）
    session.subscribe(() => {})
    await session.load('broadcasters')
    await session.load('ears', { user: 'a' })
    /** @type {any[]} */
    const events = []
    const listening = (async () => {
      for await (const event of session.invoke('prickEars', { user: 'a' })) events.push(event)
    })()
    await settle()
    server.socket.emit(USERS_CHANNEL, 'stopped', { userId: 'a' })
    answer.resolve({ sessionId: 'l1', tracks: [], requiresImmediateRenegotiation: false })
    await listening
    await settle()
    // 言い直しは、次のタスク。同じ長さの、後から掛けたタイマーで、その後まで待つ
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    assert.deepEqual(session.loaded('ears', { user: 'a' }).value, { id: 'a', listening: false })
    server.socket.emit(USERS_CHANNEL, 'started', lite('a'))
    await settle()
    assert.equal(session.can('prickEars', { user: 'a' }), true)
    assert.equal(server.count('mogomogo/listen/stop'), 1, '繋がってしまった分は、止める')
    assert.deepEqual(failed, [], '誤りの窓は、出さない')
    assert.equal(events.at(-1)?.error, undefined, '断りにもしない')
  })
})
