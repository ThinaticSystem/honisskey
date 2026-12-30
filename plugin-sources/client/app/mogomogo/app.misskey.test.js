/**
 * モゴモゴの宣言を、Misskey のプラグインとして、偽のホスト（host/misskey.fixture.js）に載せる。ブラウザーは使わない。インフラ層は本物で、端だけが偽物（world.fixture.js）。
 * ページとナビゲーションの項目と、どのページにも残る面と、ウィジェットと、設定の面を、ホストの口へ登録すること。問いの窓と、通知と、ホストが描く画面の中の口が、いま出来ることに従うこと
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { misskeyPlugin } from '../../adapter/misskey.js'
import { install } from '../../host/misskey.js'
import { mogomogo } from './app.js'
import { T, connected } from './app.fixture.js'
import { USERS_CHANNEL, lite, settle } from './infra/server.fixture.js'
import { mogomogoSettings } from './placement.js'
import { ME } from './world.fixture.js'

describe('Misskey のプラグインとして載せる（偽のホスト）', () => {
  /** @param {import('./app.fixture.js').FakeOptions} [options] @param {string | null} [identity] */
  async function hosted(options = {}, identity = ME.id) {
    const { fake, infra, control } = await connected(options, identity)
    await install(fake.host).register(mogomogo(infra), mogomogoSettings('ja'))

    /** @param {string} name @param {Record<string, unknown>} input ページの面とは別の、同じ利用者のセッションが、操作を実行する（同じインフラ層に繋いだ、別の定義） */
    const run = async (name, input) => {
      let last = {}
      for await (const event of mogomogo(infra).connect({ kind: 'person', client: null, identity: ME.id }).invoke(name, input)) last = event
      return last
    }

    return { fake, control, run }
  }

  test('新しい経路 /mogomogo のページ（題は「モゴモゴ」、絵はマイク）と、そこへ移るナビゲーションの項目を、登録する', async () => {
    const { fake } = await hosted()
    assert.deepEqual(fake.calls, [
      ['settings', 'mogomogo'],
      ['persistent'],
      ['page', '/mogomogo'],
      ['navigation', '/mogomogo'],
      ['place', 'avatar'],
      ['place', 'user.header'],
      ['place', 'user.popup'],
      ['place', 'admin.user'],
      ['widget', 'broadcasters'],
      ['timelineButton', 'モゴモゴオプション'],
    ])

    assert.deepEqual(fake.pages.map(({ path, title, icon }) => ({ path, title, icon })), [{ path: '/mogomogo', title: T.mogomogo, icon: 'ti ti-microphone' }])
    assert.deepEqual(fake.navigations, [{ path: '/mogomogo', title: T.mogomogo, icon: 'ti ti-microphone' }])
  })

  test('常時表示の通知: 中身は、配信と聞き耳に従う。ボタンは、いま実行できるものだけで、通知のボタンで実行したあとも、済んだ操作のボタンは、残らない', async () => {
    const { fake, infra, control } = await connected()
    /** @type {(string | string[])[][]} 出し続ける通知に渡した、題と、ボタンの列 */
    const given = []
    let act = /** @type {(action: string) => void} */ (() => {})

    misskeyPlugin(fake.host, { notifier: {
      alert: () => {},
      askable: () => false,
      ask: async () => {},
      pin: (_group, _name, pressed) => {
        act = pressed
        return { set: (content) => { given.push(content === null ? [] : [content.title, content.actions.map(({ action }) => action)]) } }
      },
    } }).mount(mogomogo(infra), mogomogoSettings('ja').misskeyPlugin)

    const person = mogomogo(infra).connect({ kind: 'person', client: null, identity: ME.id })
    /** @param {string} name @param {Record<string, unknown>} input */
    const run = async (name, input) => { for await (const _event of person.invoke(name, input)) { /* 読み切る */ } }

    await settle()
    assert.deepEqual(given.at(-1), [])

    await run('start', { broadcast: ME.id })
    await run('prickEars', { user: 'popo' })
    await settle()
    assert.deepEqual(given.at(-1), [T.mogomogoing, ['stop', 'foldAllEars']])

    act('stop')
    await settle()
    assert.deepEqual(given.at(-1), [T.statusPrickingEarsTitle, ['foldAllEars']])

    act('foldAllEars')
    await settle()
    assert.deepEqual(given.at(-1), [])
    assert.deepEqual(control.requests.filter((request) => request.endsWith('/stop')), ['mogomogo/speak/stop', 'mogomogo/listen/stop'])
  })

  test('終わりの知らせは、画面の中の知らせ（トーストと読み上げ）へ、終わるたびに 1 回ずつ渡る。端末の通知（alert）には、しない', async () => {
    const { fake, infra, control } = await connected()
    /** @type {string[]} */
    const told = []
    /** @type {unknown[]} */
    const alerted = []

    misskeyPlugin(fake.host, { notifier: {
      alert: (notice) => { alerted.push(notice) },
      tell: (text) => { told.push(text) },
      askable: () => false,
      ask: async () => {},
      pin: () => ({ set: () => {} }),
    } }).mount(mogomogo(infra), mogomogoSettings('ja').misskeyPlugin)

    const person = mogomogo(infra).connect({ kind: 'person', client: null, identity: ME.id })
    /** @param {string} name @param {Record<string, unknown>} input */
    const run = async (name, input) => { for await (const _event of person.invoke(name, input)) { /* 読み切る */ } }
    await settle()
    await run('start', { broadcast: ME.id })
    await run('prickEars', { user: 'popo' })
    await settle()

    assert.deepEqual(told, [])

    await control.endByServer()
    await settle()
    assert.deepEqual(told, [T.endedSessionLost, T.endedBy.replace('{name}', 'ぽぽ')])

    // 別の状態の変化では、同じ知らせを、もう 1 度出さない
    await run('prickEars', { user: 'yuzu' })
    await settle()
    assert.equal(told.length, 2)
    assert.deepEqual(alerted, [])
  })

  test('項目は、モゴモゴ出来るか、聞ける利用者にだけ、出す（始める操作か、聞く操作が、許されている。サーバーで使えるかは、ホストが、起こす前に決める）', async () => {
    /** @param {FakeOptions} options */
    const shown = async (options) => {
      const { fake } = await hosted(options)
      await settle()
      return fake.navigationShown('/mogomogo')
    }

    assert.equal(await shown({}), true)
    assert.equal(await shown({ availability: { speak: false, listen: true } }), true, '聞くだけ')
    assert.equal(await shown({ availability: { speak: true, listen: false } }), true, '話すだけ')
    assert.equal(await shown({ availability: { speak: false, listen: false } }), false, 'どちらも出来ない')
  })

  test('アバターの印: モゴモゴ中の人と、配信中の自分の id の利用者に、描くものが在ると答える。始めた・止めたが届くと、ホストへ知らせる。印のためだけの読みは、無い', async () => {
    const { fake, control, run } = await hosted()
    await settle()
    /** @param {string} userId 本家が、その利用者のアバターを描くとき、置く先の要素を作るか */
    const wanted = (userId) => fake.openPlace('avatar', { id: userId }).length
    let changed = 0
    fake.watchPlace('avatar', () => { changed += 1 })

    assert.deepEqual([wanted('yuzu'), wanted('popo'), wanted('nyanko'), wanted(ME.id), wanted('stranger')], [1, 1, 0, 0, 0])

    control.setBroadcasting('nyanko', true)
    await settle()
    assert.deepEqual([wanted('nyanko'), changed], [1, 1], 'だれかが始めた')

    await run('start', { broadcast: ME.id })
    await settle()
    assert.equal(wanted(ME.id), 1, '配信中の自分')

    await run('stop', { broadcast: ME.id })
    control.setBroadcasting('yuzu', false)
    await settle()
    assert.deepEqual([wanted(ME.id), wanted('yuzu'), wanted('popo')], [0, 0, 1])

    // 印のための状態は、利用者の頭の口・管理の利用者のページの口・ウィジェットと、同じ読み（設定から avatarMark と userActions と adminUserActions を除いた組み立てと、送る要求が、同じ）
    const { misskeyPlugin: { avatarMark: _avatarMark, userActions: _userActions, adminUserActions: _adminUserActions, ...without } } = mogomogoSettings('ja')
    const bare = await connected()
    await install(bare.fake.host).register(mogomogo(bare.infra), { ...mogomogoSettings('ja'), misskeyPlugin: without })
    await settle()

    assert.deepEqual(bare.fake.calls.filter(([name]) => name === 'place'), [])
    // 始めるときに読む設定（mogomogo/config）は、起動の読みでは、ない
    assert.deepEqual(control.requests.filter((name) => name === 'mogomogo/users'), bare.control.requests)
    assert.deepEqual(bare.control.requests, ['mogomogo/users'])
  })

  test('ウィジェット: ホストに、モゴモゴ中の人のウィジェットを 1 つ足す（題は、状態の表示名。絵は、マイク。題の帯の右のリンクは、モゴモゴのページ）。足すための読みは、無い', async () => {
    const { fake, control } = await hosted()
    await settle()
    assert.deepEqual(fake.calls.filter(([name]) => name === 'widget'), [['widget', 'broadcasters']])
    const [{ mount: _mount, ...data }] = fake.widgets

    assert.deepEqual(data, { name: 'broadcasters', title: 'モゴモゴしているユーザー', icon: 'ti ti-microphone', link: { path: '/mogomogo', title: 'モゴモゴ' } })
    assert.deepEqual(control.requests, ['mogomogo/users'], '起動の 1 つのまま')
  })

  test('タイムラインの見出しのボタン: ホストに、自分のモゴモゴの窓の中身を 1 つ足す（題は、状態の表示名）。配信できなくなると隠し、できるようになると出す', async () => {
    const { fake, control } = await hosted()
    await settle()
    assert.deepEqual(fake.calls.filter(([name]) => name === 'timelineButton'), [['timelineButton', 'モゴモゴオプション']])

    const [placed] = fake.timelineButtons
    assert.equal(placed.shown, true)

    control.setAvailability({ speak: false, listen: true })
    await settle()
    assert.equal(placed.shown, false)

    control.setAvailability({ speak: true, listen: true })
    await settle()
    assert.equal(placed.shown, true)
  })

  test('アバターの印: 聞く許可が無くなると、開いたままの画面でも消える（始めていた人の分も、後から始めた人の分も）。戻ると、また出る', async () => {
    const { fake, control } = await hosted()
    await settle()
    const wanted = () => ['yuzu', 'popo', 'nyanko'].map((userId) => fake.openPlace('avatar', { id: userId }).length)
    assert.deepEqual(wanted(), [1, 1, 0])

    control.setAvailability({ speak: true, listen: false })
    await settle()
    assert.deepEqual(wanted(), [0, 0, 0], '許可が無くなった')

    control.setBroadcasting('nyanko', true)
    await settle()
    assert.deepEqual(wanted(), [0, 0, 0], '後から始めた人')

    control.setAvailability({ speak: true, listen: true })
    await settle()
    assert.deepEqual(wanted(), [1, 1, 1], '戻った')
  })

  test('利用者のページの頭と、利用者の小窓: モゴモゴ中の人の所にだけ、描くものが在ると答える（聞いているあいだも）。始めた・止めたが届くと、ホストへ知らせる。そのための読みは、無い', async () => {
    const { fake, control, run } = await hosted()
    await settle()
    /** @param {'user.header' | 'user.popup'} place @param {string} userId 本家が、その利用者の所を描くとき、置く先の要素を作るか */
    const wanted = (place, userId) => fake.openPlace(place, { id: userId }).length
    const everywhere = (/** @type {string} */ userId) => [wanted('user.header', userId), wanted('user.popup', userId)]
    let changed = 0
    fake.watchPlace('user.header', () => { changed += 1 })

    assert.deepEqual([everywhere('yuzu'), everywhere('popo'), everywhere('nyanko'), everywhere('stranger')], [[1, 1], [1, 1], [0, 0], [0, 0]])
    // 自分のページの頭には、ページへのリンク（自分のモゴモゴを、読めている）。小窓には、出さない
    assert.deepEqual(everywhere(ME.id), [1, 0])

    control.setBroadcasting('nyanko', true)
    await settle()
    assert.deepEqual([everywhere('nyanko'), changed], [[1, 1], 1], 'だれかが始めた')

    await run('prickEars', { user: 'popo' })
    await settle()
    assert.deepEqual(everywhere('popo'), [1, 1], '聞いているあいだは、聞くのをやめる口')

    control.setBroadcasting('popo', false)
    control.setBroadcasting('yuzu', false)
    await settle()
    assert.deepEqual([everywhere('popo'), everywhere('yuzu'), everywhere('nyanko')], [[0, 0], [0, 0], [1, 1]], '止めた人の所には、何も置かない')

    assert.deepEqual(
      control.requests,
      ['mogomogo/users', 'mogomogo/config', 'mogomogo/listen/start', 'mogomogo/listen/stop'],
      '起動の 1 つと、聞くための設定と、聞く・やめる要求だけ',
    )
  })

  test('利用者のページの頭と、利用者の小窓: ロールの決まりで、聞くだけの人には、口は出て、自分のページへのリンクは出ない。使えない人には、どこにも、何も置かない', async () => {
    /** @param {FakeOptions} options @returns {Promise<number[][]>} モゴモゴ中の人（頭・小窓）と、自分（頭・小窓） */
    const placed = async (options) => {
      const { fake } = await hosted(options)
      await settle()
      return ['yuzu', ME.id].map((userId) => [fake.openPlace('user.header', { id: userId }).length, fake.openPlace('user.popup', { id: userId }).length])
    }

    assert.deepEqual(await placed({ availability: { speak: false, listen: true } }), [[1, 1], [0, 0]])
    assert.deepEqual(await placed({ availability: { speak: false, listen: false } }), [[0, 0], [0, 0]])
  })

  test('管理の、利用者のページ: モデレーターには、モゴモゴ中の人の所にだけ、描くものが在ると答える。止めた・始めたが届くと、ホストへ知らせる。モデレーターでない利用者には、だれの所にも、何も置かない。そのための読みは、無い', async () => {
    const { fake, control } = await hosted({ moderator: true })
    await settle()
    /** @param {string} userId 本家が、その利用者の、管理のページを描くとき、置く先の要素を作るか */
    const wanted = (userId) => fake.openPlace('admin.user', { id: userId }).length
    let changed = 0
    fake.watchPlace('admin.user', () => { changed += 1 })

    assert.deepEqual(fake.calls.filter(([name, place]) => name === 'place' && place === 'admin.user').length, 1)
    assert.deepEqual([wanted('yuzu'), wanted('popo'), wanted('nyanko'), wanted('stranger'), wanted(ME.id)], [1, 1, 0, 0, 0])

    control.setBroadcasting('yuzu', false)
    control.setBroadcasting('nyanko', true)
    await settle()
    assert.deepEqual([wanted('yuzu'), wanted('nyanko'), changed > 0], [0, 1, true])
    assert.deepEqual(control.requests, ['mogomogo/users'], '起動の 1 つのまま')

    const ordinary = await hosted({ moderator: false })
    await settle()
    assert.deepEqual(['yuzu', 'popo'].map((userId) => ordinary.fake.openPlace('admin.user', { id: userId }).length), [0, 0])
  })

  test('ウィジェットは、聞ける利用者にだけ、出る（聞けない人には、モゴモゴ中の人を、見せない。使えないサーバーでは、ホストが、プラグインを起こさないので、ウィジェットは、足されない）', async () => {
    /** @param {FakeOptions} options */
    const shown = async (options) => {
      const { fake } = await hosted(options)
      await settle()
      return fake.widgetShown('broadcasters')
    }

    assert.equal(await shown({}), true)
    assert.equal(await shown({ availability: { speak: false, listen: true } }), true, '聞くだけ')
    assert.equal(await shown({ availability: { speak: true, listen: false } }), false, '話すだけ')
    assert.equal(await shown({ availability: { speak: false, listen: false } }), false, 'どちらも出来ない')
  })

  test('続いている配信と、聞いているものを、サーバーが終わらせたら（管理の設定で切られた = MOGOMOGO_DISABLED）、どのページにも残る面は、消える', async () => {
    const { fake, control, run } = await hosted()
    await settle()
    await run('start', { broadcast: ME.id })
    await run('prickEars', { user: 'popo' })
    await settle()

    assert.equal(fake.persistents[0].shown, true)

    await control.endByServer()
    await settle()
    assert.equal(fake.persistents[0].shown, false)

    assert.deepEqual(
      control.requests,
      ['mogomogo/users', 'mogomogo/config', 'mogomogo/speak/start', 'mogomogo/listen/start', 'mogomogo/speak/stop', 'mogomogo/listen/stop'],
      '通話のライブラリは、サーバーの答えで終わった時も、止める要求を送る',
    )
  })

  test('ログインしていなければ、印（アバターの印・利用者の頭の口・ウィジェット）のための読みは、しない（ホストは、項目を出さない）', async () => {
    const { fake, control } = await hosted({}, null)
    await settle()
    assert.deepEqual(control.requests, [])
    assert.deepEqual(fake.persistents, [], 'どのページにも残る面も、足さない')
  })

  test('どのページにも残る面は、自分が配信中か、だれかを聞いているあいだだけ、出させる（ページを開いていなくても）', async () => {
    const { fake, control, run } = await hosted()
    await settle()
    const shown = () => fake.persistents.map((placed) => placed.shown)
    assert.deepEqual(shown(), [false], '足した面は 1 つ。初めは、消えている')

    await run('start', { broadcast: ME.id })
    await settle()
    assert.deepEqual(shown(), [true], '配信中')

    await run('prickEars', { user: 'popo' })
    await run('stop', { broadcast: ME.id })
    await settle()
    assert.deepEqual(shown(), [true], '配信は止めたが、聞いている')

    control.setBroadcasting('popo', false)
    await settle()
    assert.deepEqual(shown(), [false], '聞いている相手が止めた')
  })

  test('設定の検索に足す項目は、検索に出す 3 つ（折りたたみ 2 つと、お知らせの間隔）。「有効にする」は、項目にしない', async () => {
    const { fake, infra } = await connected()
    await install(fake.host).register(mogomogo(infra), mogomogoSettings('ja'))

    assert.deepEqual(
      fake.settingsSurfaces[0].settings.items.map(({ label, parent }) => [label, parent ?? null]),
      [
        ['モゴモゴ中のリマインド', null],
        ['お知らせの間隔', 'reminder'],
        ['モゴモゴ中/聞き耳中', null],
      ],
    )
  })

  test('プラグインとして載せると、設定の面を、ホストの置き場に 1 つ足す。ログインしていなければ、足さない', async () => {
    for (const [identity, expected] of /** @type {const} */ ([
      [ME.id, 1],
      [null, 0],
    ])) {
      const { fake, infra } = await connected({}, identity)
      await install(fake.host).register(mogomogo(infra), mogomogoSettings('ja'))
      assert.equal(fake.settingsSurfaces.length, expected)
      assert.equal(fake.pages.length, 1)
    }
  })
})

/** 宣言を、知らせのポートを控えて、Misskey のアダプターに載せる。モゴモゴ中の人は a だけ @param {import('./app.fixture.js').FakeOptions} [options] */
async function mounted(options = {}) {
  const { fake, infra, control } = await connected({ hosts: [lite('a')], broadcasting: ['a'], notificationPermission: null, ...options })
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

  misskeyPlugin(fake.host, { notifier, avatarMark: () => () => {}, pageLink: () => () => {} }).mount(definition, mogomogoSettings('ja').misskeyPlugin)
  const session = definition.connect({ kind: 'person', client: null, identity: ME.id })
  await settle()
  return { server: control.server, client: control.client, control, fake, infra, session, questions, failed }
}

describe('許可が配信中に外れた後の「やめる」（止めるのに、許可は要らない）', () => {
  for (const [name, availability] of /** @type {const} */ ([
    ['聞くだけになった', { speak: false, listen: true }],
    ['どちらも出来なくなった', { speak: false, listen: false }],
  ])) {
    test(`${name}人の「やめる」と、機器が抜けた時の窓の「やめる」は、マイクを放し、止める要求を 1 回出す`, async () => {
      const { server, client, control, infra, session, questions, failed } = await mounted()
      for (const state of ['broadcast', 'onAir']) await session.load(state)
      await infra.session.start()
      await settle()
      client.sessions[0].emit('inputEnded')
      await settle()
      control.setAvailability(availability)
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

describe('入力の機器が抜けた時の窓で「切り替える」と答える', () => {
  test('既定の機器で配信が続き、前の機器が使えないことが出る。止める要求は出ない', async () => {
    const { server, client, infra, session, questions, failed } = await mounted()
    await infra.session.start()
    const [mine] = client.sessions
    mine.emit('inputEnded')
    await settle()

    questions[0].answered(true)
    await settle()

    assert.deepEqual([mine.switched, mine.ended], [[undefined], false])

    const own = (await session.load('broadcast')).value
    assert.deepEqual([own.live, own.deviceUnavailable], [true, true])
    assert.equal((await session.load('inputLost')).value, null, '問いは、消える')
    assert.equal(server.count('mogomogo/speak/stop'), 0)
    assert.deepEqual(failed, [])
  })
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

    assert.deepEqual(failed, [`「${T.stop}」は、いま実行できません`])
  })
})

describe('聞く許可の無いモデレーター', () => {
  test('管理の利用者のページの「止める」は出る。ページの節・ウィジェットの一覧は読めないまま', async () => {
    const { session, fake } = await mounted({ availability: { speak: true, listen: false }, moderator: true })
    const pointed = { id: 'a', username: 'a', isMuted: false }
    fake.openPlace('admin.user', pointed)
    await settle()

    assert.equal(fake.openPlace('admin.user', pointed).length, 1)
    assert.equal((await session.load('broadcasters')).ok, false)
  })
})

// 繋いでいる途中に畳まれた聞き耳の口は、聞いている相手の一覧に従う（聞いていないので、「聞き耳を立てる」に戻る）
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

    assert.deepEqual(session.loaded('ears', { user: 'a' }).value, { id: 'a', listening: false })

    server.socket.emit(USERS_CHANNEL, 'started', lite('a'))
    await settle()
    assert.equal(session.can('prickEars', { user: 'a' }), true)
    assert.equal(server.count('mogomogo/listen/stop'), 1, '繋がってしまった分は、止める')
    assert.deepEqual(failed, [], '誤りの窓は、出さない')
    assert.equal(events.at(-1)?.error, undefined, '断りにもしない')
    assert.equal(events.at(-1)?.ensured, false, '聞き耳は立っていないので、面は「立てました」と読み上げない')
  })
})
