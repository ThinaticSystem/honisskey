/**
 * モゴモゴの宣言を、ブラウザーなしで動かす。インフラ層は本物（infra/）で、端だけが偽物（world.fixture.js。サーバー・通話のライブラリ・時計）。
 * コアごしに、状態（自分のモゴモゴ・入力の設定・モゴモゴ中の人・聞いているか）と、操作（始める・止める・入力の機器・送るチャンネル・聞く・聞くのをやめる）と、
 * 断り（誤りの種類と文言）と、外から届く変化（聞いている人数、だれかが始めた・止めた）が通ること。
 * 同じ宣言を、ほかのアダプターで出すことは app.adapters.test.js、Misskey のプラグインとして載せることは app.misskey.test.js。ページを描く所は、plugin.page.test.js（Chromium）が確かめる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { exclusiveSetsOf } from 'msie'
import { T, opened } from './app.fixture.js'
import { ORIGIN, USERS_CHANNEL, lite, mediaError, settle, webRtcError } from './infra/server.fixture.js'
import { DEVICES, ME } from './world.fixture.js'

/** @param {unknown} users @returns {string[]} 一覧の、人の id と、聞いているか */
const idsOf = (users) => (/** @type {{ id: string, listening: boolean }[]} */ (users)).map((user) => `${user.id}${user.listening ? '（聞いている）' : ''}`)

describe('始めた時の読み上げの文', () => {
  /** @param {Awaited<ReturnType<typeof opened>>['session']} session */
  const done = (session) => session.describe().find((view) => view.name === 'start')?.text.done

  test('ふつうは「始めました」', async () => {
    const { session, run } = await opened()
    await run('start', { broadcast: ME.id })
    assert.equal(done(session), T.announceStarted)
  })

  test('前に選んだ機器が使えず、既定の機器で始めたら、そのことも続けて言う', async () => {
    const { session, run } = await opened({ saved: { inputDevice: { id: 'gone', label: '' } } })
    await run('start', { broadcast: ME.id })
    assert.equal(done(session), `${T.announceStarted} ${T.deviceUnavailable}`)
  })
})

describe('モゴモゴの宣言が言うこと', () => {
  test('見えるのは、状態 14（自分のモゴモゴ・モゴモゴ中の人・聞いているか・配信中の自分のモゴモゴ・聞いている相手・通知の設定 2 つ・配信中のお知らせ・終わりの知らせ・続いていること・調べた人・機器の問い・聞けないモデレーターが止める指す先）と、操作 16。表示名は、モゴモゴの文言（' +
    'そこに無いものは、足した語）', async () => {
    const { session } = await opened()
    assert.deepEqual(session.describe().map((view) => `${view.type} ${view.name} ${view.text.name}`), [
      `state broadcast ${T.options}`,
      `operation selectInputDevice ${T.inputDevice}`,
      `operation loadInputDevices ${T.inputDevice}`,
      `operation setChannelMode ${T.channelMode}`,
      `operation start ${T.start}`,
      `operation stop ${T.stop}`,
      `state broadcasters ${T.mogomogoingUsers}`,
      `state ears ${T.statusPrickingEarsTitle}`,
      `state playback ${T.tapToPlay}`,
      `operation prickEars ${T.prickEars}`,
      `operation foldEars ${T.foldEars}`,
      `state onAir ${T.mogomogoing}`,
      `state listening ${T.own.listeningTo}`,
      `operation setEarsVolume ${T.own.setVolume}`,
      `operation resumePlayback ${T.tapToPlay}`,
      `state lookedUp ${T.mogomogoingUsers}`,
      `state moderatable ${T.mogomogoingUsers}`,
      `operation lookUp ${T.own.lookUp}`,
      `state inputLost ${T.inputEndedTitle}`,
      `operation switchToDefaultDevice ${T.switchToDefaultDevice}`,
      `operation stopAsModerator ${T.stopAsModerator}`,
      `state reminder ${T.reminder}`,
      `operation setReminder ${T.own.setReminder}`,
      `operation setReminderInterval ${T.own.setReminderInterval}`,
      `operation foldAllEars ${T.foldEars}`,
      `state statusNotice ${T.statusNotification}`,
      `state reminderNotice ${T.own.notice}`,
      `state endedNotice ${T.own.endedNotice}`,
      `state statusNotification ${T.statusNotification}`,
      `operation setStatusNotification ${T.own.setStatusNotification}`,
    ])
  })

  test('始める・止めると、聞く・聞くのをやめるは、どちらか一方だけの組（コアが、宣言から導く）', async () => {
    const { session } = await opened()
    assert.deepEqual(exclusiveSetsOf(session.describe()).map((set) => `${set.entity}.${set.key}: ${set.members.map((member) => member.operation).join('・')}`), [
      'broadcast.live: start・stop',
      'broadcaster.listening: prickEars・foldEars',
    ])
  })

  test('入力の機器の選択肢は、いつも折りたたみで、開いた時の操作（loadInputDevices）を持つ（機器が 1 つでも）', async () => {
    const { session } = await opened({ devices: [DEVICES[0]] })
    const device = /** @type {any} */ (session.describe().find((view) => view.name === 'selectInputDevice')).input.properties.device
    assert.deepEqual([device['x-misskey-folded'], device['x-misskey-onOpen']], [true, 'loadInputDevices'])
  })

  test('許可の前は機器が並ばず、欄を開く操作（loadInputDevices）で許可を求めると、並ぶ', async () => {
    const { session, run } = await opened({ permitted: false })
    const choices = () => /** @type {any} */ (session.describe().find((view) => view.name === 'selectInputDevice')).input.properties.device.enum
    assert.deepEqual(choices(), ['@default'])
    assert.deepEqual(await run('loadInputDevices', { broadcast: ME.id }), { last: true, value: null })
    // 知らせ（中だけの操作 sync）が、見ている側へ届くのを待つ
    await new Promise((resolve) => { setTimeout(resolve, 0) })

    assert.deepEqual(choices(), ['@default', ...DEVICES.map(({ deviceId }) => deviceId)])
  })

  test('欄を開いて許可を断ると、同じ誤り（マイクの使用が許可されていません）', async () => {
    const { session, run, control } = await opened({ permitted: false })
    control.client.listAudioInputDevices = async () => { throw mediaError('notAllowed') }
    const { error } = await run('loadInputDevices', { broadcast: ME.id })
    assert.deepEqual([error?.code, error?.message], ['unavailable', T._errors.micNotAllowed])
    assert.deepEqual(/** @type {any} */ (session.describe().find((view) => view.name === 'selectInputDevice')).input.properties.device.enum, ['@default'])
  })

  test('入力の機器の選択肢は、実行時に決まる（機器の並びから。名前の無い機器は、番号）。いまの値が、既定の値', async () => {
    const { session, control, scope } = await opened({ saved: { inputDevice: { id: 'mic-usb', label: '' } } })
    /** @returns {{ enum: string[], default: string, 'x-labels': Record<string, string> }} */
    const device = () => /** @type {any} */ (session.describe().find((view) => view.name === 'selectInputDevice')).input.properties.device
    assert.deepEqual(device().enum, ['@default', ...DEVICES.map(({ deviceId }) => deviceId)])
    assert.equal(device().default, 'mic-usb')
    assert.equal(device()['x-labels']['@default'], T.defaultDevice)

    control.client.state.devices = [{ deviceId: 'a', label: '' }, { deviceId: 'b', label: 'マイク B' }]
    scope.fire('devicechange')
    await settle()
    assert.deepEqual(device().enum, ['@default', 'a', 'b'])
    assert.deepEqual([device()['x-labels'].a, device()['x-labels'].b], [`${T.inputDevice} 1`, 'マイク B'])
  })

  test('ログインしていない呼び出し元は、どの状態も読めず、どの操作も実行できない（インフラ層へは、何も届かない）', async () => {
    const { read, run, control } = await opened({}, null)
    assert.equal(/** @type {{ code: string }} */ (await read('broadcast')).code, 'not_permitted')
    assert.equal(/** @type {{ code: string }} */ (await read('broadcasters')).code, 'not_permitted')
    assert.equal((await run('start', { broadcast: ME.id })).error?.code, 'not_permitted')
    assert.equal((await run('prickEars', { user: 'popo' })).error?.code, 'not_permitted')
    assert.deepEqual(control.requests, [])
  })
})

describe('開いた直後と、ほかの端末で起きたこと', () => {
  /** 機器も、通知も持たない端末 @param {readonly any[]} users モゴモゴ中の人 @param {import('./app.fixture.js').FakeOptions} [options] */
  const declared = (users, options = {}) =>
    opened({ hosts: users, broadcasting: users.map((user) => user.id), devices: [], notificationPermission: null, ...options })

  test('どの状態も、例外なく最初の値が読める', async () => {
    const { read } = await declared([lite('a'), lite('far', { host: 'other.example', avatarUrl: null })])
    assert.deepEqual(await read('broadcast'), {
      id: 'me',
      avatarUrl: ME.avatarUrl,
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
    const { read, infra } = await declared([lite('a')])
    await read('broadcasters')
    /** @type {string[][]} */
    const seen = []
    const stop = infra.session.watchBroadcasters((list) => { seen.push(list.map((found) => found.id)) })
    await settle()

    assert.deepEqual(seen, [['a']])

    stop()
  })

  test('ほかの端末で始めた自分は、配信中と出さない（始めるまま。面も人数も無い）。一覧に居ること（アバターの印）だけが真になる', async () => {
    const { control: { server }, read, session } = await declared([lite('a')])
    await session.load('onAir')
    await session.load('broadcast')
    server.socket.emit(USERS_CHANNEL, 'started', lite('me'))
    server.socket.emit('main', 'mogomogo:mogomogoListenersCountUpdated', { listenersCount: 2 })

    assert.deepEqual(await read('broadcast'), {
      id: 'me',
      avatarUrl: ME.avatarUrl,
      live: false,
      listed: true,
      listeners: null,
      deviceUnavailable: false,
    })

    assert.equal(await read('onAir'), null)
    assert.equal(session.can('stop', { broadcast: 'me' }), false)
  })

  test('モデレーターに止められても、この画面には終わりの知らせを出さない', async () => {
    const { control: { server }, read, session } = await declared([lite('me')])
    await session.load('endedNotice')
    server.socket.emit('main', 'mogomogo:mogomogoStoppedByModerator', {})
    assert.equal(await read('endedNotice'), null)
  })

  test('モデレーターは stopAsModerator で止められ、一覧が変わる', async () => {
    const { control: { server }, read, run, session } = await declared([lite('a')], { moderator: true })
    await session.load('broadcasters')
    assert.equal((await run('stopAsModerator', { user: 'a' })).error?.code, 'confirmation_required')
    assert.equal(server.count('admin/mogomogo/stop'), 0, '確かめの前には送らない')
    assert.equal((await run('stopAsModerator', { user: 'a' }, { confirmed: true })).error, undefined)
    assert.equal(server.count('admin/mogomogo/stop'), 1)
    assert.deepEqual(await read('broadcasters'), [])
  })

  test('聞けない利用者には、一覧を見せない', async () => {
    const { read } = await declared([lite('a')], { availability: { speak: true, listen: false } })
    assert.equal((await read('broadcasters')).code, 'not_permitted')
    assert.equal((await read('broadcast')).live, false)
  })
})

describe('自分のモゴモゴ', () => {
  test('始める → 配信中（聞いている人数は 0）→ 人数が変わる → 止める。送る API は、一覧（起こした時）・config（初めて始めるとき）・start・stop', async () => {
    const { session, run, read, control } = await opened()
    assert.deepEqual(await read('broadcast'), { id: ME.id, avatarUrl: ME.avatarUrl, live: false, listed: false, listeners: null, deviceUnavailable: false })
    assert.equal(session.can('start', { broadcast: ME.id }), true)
    assert.equal(session.can('stop', { broadcast: ME.id }), false)

    assert.deepEqual(await run('start', { broadcast: ME.id }), { last: true, value: null })
    assert.deepEqual(await read('broadcast'), { id: ME.id, avatarUrl: ME.avatarUrl, live: true, listed: true, listeners: 0, deviceUnavailable: false })

    control.setListeners(3)
    assert.equal(/** @type {{ listeners: number }} */ (await read('broadcast')).listeners, 3)

    assert.deepEqual(await run('stop', { broadcast: ME.id }), { last: true, value: null })
    assert.deepEqual(await read('broadcast'), { id: ME.id, avatarUrl: ME.avatarUrl, live: false, listed: false, listeners: null, deviceUnavailable: false })
    assert.deepEqual(control.requests, ['mogomogo/users', 'mogomogo/config', 'mogomogo/speak/start', 'mogomogo/speak/stop'])
  })

  test('見ているセッションには、聞いている人数の変化が、読み直さずに届く', async () => {
    const { session, run, control } = await opened()
    let told = 0
    session.subscribe(() => { told += 1 })
    await session.load('broadcast')
    await run('start', { broadcast: ME.id })
    await session.load('broadcast')
    const before = told
    control.setListeners(5)

    assert.equal(/** @type {{ listeners: number }} */ (session.loaded('broadcast').value).listeners, 5)
    assert.ok(told > before, '通知が届く')
  })

  test('もう配信中なら、始めるは「もう済んでいる」。配信中でなければ、止めるも同じ', async () => {
    const { run } = await opened()
    assert.equal((await run('stop', { broadcast: ME.id })).error?.code, 'already_done')
    await run('start', { broadcast: ME.id })
    assert.equal((await run('start', { broadcast: ME.id })).error?.code, 'already_done')
  })

  test('前に選んだ機器が無ければ、既定の機器で始めて、知らせる。機器を選び直すと、知らせは消える', async () => {
    const { run, read } = await opened({ saved: { inputDevice: { id: 'gone', label: '' } } })
    await run('start', { broadcast: ME.id })
    assert.equal(/** @type {{ deviceUnavailable: boolean }} */ (await read('broadcast')).deviceUnavailable, true)
    assert.deepEqual(await run('selectInputDevice', { broadcast: ME.id, device: 'mic-headset' }), { last: true, value: null })
    assert.equal(/** @type {{ deviceUnavailable: boolean }} */ (await read('broadcast')).deviceUnavailable, false)
  })

  test('送るチャンネルは、機器ごとに覚える。モノラルの機器で配信中は、選択肢が「モノラル」1 つだけ（選んでいたモードは、覚えたまま。止めるか、ステレオの機器に替えると、切り替える前の選択肢と値に戻る）', async () => {
    const { session, run } = await opened({ saved: { inputDevice: { id: 'mic-built-in', label: '' } } })
    /** @returns {{ default: string, enum: string[], 'x-labels': Record<string, string> }} */
    const mode = () => /** @type {any} */ (session.describe().find((view) => view.name === 'setChannelMode')).input.properties.mode
    const choices = () => mode().enum.map((value) => `${value} ${mode()['x-labels'][value]}`)
    const ALL = [`left ${T.channelModeLeft}`, `right ${T.channelModeRight}`, `mono ${T.channelModeMono}`, `stereo ${T.channelModeStereo}`]

    assert.deepEqual([mode().default, choices()], ['stereo', ALL])

    await run('setChannelMode', { broadcast: ME.id, mode: 'left' })
    assert.deepEqual([mode().default, choices()], ['left', ALL])

    await run('start', { broadcast: ME.id })
    assert.deepEqual([mode().default, choices()], ['mono', [`mono ${T.channelModeMonoInput}`]], 'モノラルの機器で配信中')
    assert.equal((await run('setChannelMode', { broadcast: ME.id, mode: 'left' })).error?.code, 'invalid_input', '選択肢に無いモードは、選べない')

    await run('stop', { broadcast: ME.id })
    assert.deepEqual([mode().default, choices()], ['left', ALL], '止めると、選んでいたモードに戻る')

    await run('start', { broadcast: ME.id })
    await run('selectInputDevice', { broadcast: ME.id, device: 'mic-usb' })
    assert.deepEqual([mode().default, choices()], ['stereo', ALL], 'ステレオの機器（機器ごとに覚えた値）')

    await run('selectInputDevice', { broadcast: ME.id, device: 'mic-built-in' })
    assert.deepEqual([mode().default, choices()], ['mono', [`mono ${T.channelModeMonoInput}`]])
  })

  /** @type {[string, Error | string | null, string, string][]} 題、起こす失敗（通話のライブラリが投げる値か、サーバーの誤りの名前。null は、届かない）、断りの種類、文言 */
  const START_FAILURES = [
    ['マイクが許可されない', mediaError('notAllowed'), 'unavailable', T._errors.micNotAllowed],
    ['マイクが無い', mediaError('notFound'), 'unavailable', T._errors.micNotFound],
    ['接続の時間切れ', webRtcError('connectionTimedOut'), 'unavailable', T._errors.callServerConnectionTimedOut],
    ['通話のサーバーが使えない', 'MOGOMOGO_UNAVAILABLE', 'unavailable', T._errors.callServerUnavailable],
    ['回数の制限', 'RATE_LIMIT_EXCEEDED', 'rate_limited', T.$cannotPerformTemporaryDescription],
    ['混んでいる', 'PLUGIN_BUSY', 'rate_limited', T.own.busy],
    ['届かない', null, 'failed', T._errors.network],
    ['サーバーの中の誤り', 'INTERNAL_ERROR', 'failed', T.$internalServerErrorDescription],
  ]

  for (const [title, failure, code, text] of START_FAILURES) {
    test(`始められない（${title}）: 断りの種類は ${code}。文言は「始められませんでした」と、わけ。配信中にならない`, async () => {
      const { run, read, control } = await opened()
      if (failure instanceof Error) control.client.state.failStart = failure
      else control.server.refuse('mogomogo/speak/start', failure)
      const { error } = await run('start', { broadcast: ME.id })

      assert.equal(error?.code, code)
      assert.equal(error?.message, `${T.failedToStart}\n${text}`)
      assert.deepEqual(error?.origin ?? null, typeof failure === 'string' && code !== 'failed' ? { code: failure, id: null } : null)
      // 待つ秒数を添えるのは、混んでいる断りだけ（画面の、やり直す口の相手。回数の制限には、添えない）
      assert.equal(Reflect.get(Object(error), 'retryAfter'), failure === 'PLUGIN_BUSY' ? 2 : undefined)
      assert.equal(/** @type {{ live: boolean }} */ (await read('broadcast')).live, false)

      // 次は、通る
      control.server.accept('mogomogo/speak/start')
      assert.deepEqual(await run('start', { broadcast: ME.id }), { last: true, value: null })
    })
  }

  test('サーバーで有効かは、読まない（ホストのプラグインの管理が、起こす前に決める）。モゴモゴする・聞くための設定（mogomogo/config）は、初めて、始める・聞くときに、1 度だけ読む', async () => {
    const { read, run, control } = await opened()
    await read('broadcast')
    await read('broadcasters')
    assert.deepEqual(control.requests, ['mogomogo/users'], '自分のモゴモゴは、手元で分かる。一覧を読んでも、設定は、読まない')
    await run('start', { broadcast: ME.id })
    await run('prickEars', { user: 'popo' })

    assert.deepEqual(control.requests, ['mogomogo/users', 'mogomogo/config', 'mogomogo/speak/start', 'mogomogo/listen/start'])
  })

  test('プラグインは起きているのに、サーバーが、モゴモゴを断る（管理の設定で切られた = MOGOMOGO_DISABLED）なら、状態は読めて、始める・聞く操作が、断られる（いまは通らない。文言は「有効になっていません」）', async () => {
    const { read, run, control } = await opened()
    for (const endpoint of ['mogomogo/speak/start', 'mogomogo/listen/start']) control.server.refuse(endpoint, 'MOGOMOGO_DISABLED')
    assert.equal(/** @type {{ live: boolean }} */ (await read('broadcast')).live, false)
    assert.deepEqual(idsOf(await read('broadcasters')), ['yuzu', 'popo'])

    const started = (await run('start', { broadcast: ME.id })).error
    assert.deepEqual(
      [started?.code, started?.message, started?.origin],
      ['unavailable', `${T.failedToStart}\n${T.disabled}`, { code: 'MOGOMOGO_DISABLED', id: null }],
    )

    const listened = (await run('prickEars', { user: 'popo' })).error
    assert.deepEqual(
      [listened?.code, listened?.message, listened?.origin],
      ['unavailable', `${T.failedToPrickEars}\n${T.disabled}`, { code: 'MOGOMOGO_DISABLED', id: null }],
    )

    assert.equal(/** @type {{ live: boolean }} */ (await read('broadcast')).live, false)
  })

  test('ロールの決まりで「聞くだけ」なら、自分のモゴモゴは、読めない（読める条件が、偽。読みに行かずに、コアが断る = 作者の文は、無い。できないことは、伝えない）。モゴモゴ中の人は読めて、聞ける', async () => {
    const { session, read, run } = await opened({ availability: { speak: false, listen: true } })
    assert.deepEqual(await read('broadcast'), { code: 'not_permitted', message: 'この呼び出し元は、この状態を読めません' })
    assert.equal(session.loaded('broadcast').refusal?.code, 'not_permitted', '読む前から、断りが分かる（面は、節を出さない）')
    assert.deepEqual(idsOf(await read('broadcasters')), ['yuzu', 'popo'])
    assert.equal(session.can('start', { broadcast: ME.id }), false)
    assert.equal(session.can('selectInputDevice', { broadcast: ME.id, device: DEVICES[0].deviceId }), false)
    assert.equal(session.can('prickEars', { user: 'popo' }), true)
    assert.deepEqual(await run('prickEars', { user: 'popo' }), { last: true, value: null })
  })

  test('ロールの決まりで「使えない」（どちらも出来ない）なら、自分のモゴモゴは、読む所で断る（文言は「モゴモゴを使えません」= 知らせになる）。モゴモゴ中の人は、読めない', async () => {
    const { session, read, control } = await opened({ availability: { speak: false, listen: false } })
    assert.deepEqual(await read('broadcast'), {
      code: 'not_permitted',
      message: T.notAvailableForThisAccount,
      origin: { code: 'MOGOMOGO_NOT_ALLOWED', id: null },
    })

    assert.equal(T.notAvailableForThisAccount, 'このアカウントではモゴモゴを使えません')
    assert.deepEqual(await read('broadcasters'), { code: 'not_permitted', message: 'この呼び出し元は、この状態を読めません' })
    assert.equal(session.can('start', { broadcast: ME.id }), false)
    assert.equal(session.can('prickEars', { user: 'popo' }), false)
    assert.deepEqual(control.requests, ['mogomogo/users'], '聞く要求は、送らない')
  })

  test('ロールの決まりで「話すだけ」（モゴモゴは出来るが、聞けない）なら、自分のモゴモゴは読めて、始められる。モゴモゴ中の人は、読めない（知らせの文は、無い）。聞く操作は、できない', async () => {
    const { session, read, run, control } = await opened({ availability: { speak: true, listen: false } })
    assert.equal(/** @type {{ live: boolean }} */ (await read('broadcast')).live, false)
    assert.deepEqual(await read('broadcasters'), { code: 'not_permitted', message: 'この呼び出し元は、この状態を読めません' })
    assert.equal(session.loaded('broadcasters').refusal?.code, 'not_permitted')
    assert.equal(session.can('start', { broadcast: ME.id }), true)
    assert.equal(session.can('prickEars', { user: 'popo' }), false)
    assert.equal(session.refusal('prickEars', { user: 'popo' })?.code, 'not_permitted')
    assert.deepEqual(await run('start', { broadcast: ME.id }), { last: true, value: null })
    assert.deepEqual(control.requests, ['mogomogo/users', 'mogomogo/config', 'mogomogo/speak/start'], '聞く要求は、送らない')
  })
})

describe('モゴモゴ中の人', () => {
  test('一覧は、新しく始めた順。0 人なら、空', async () => {
    assert.deepEqual(idsOf(await (await opened()).read('broadcasters')), ['yuzu', 'popo'])
    assert.deepEqual(await (await opened({ broadcasting: [] })).read('broadcasters'), [])
  })

  test('聞く → 聞いている → 聞くのをやめる。聞いているかは、その人ごとの、別の形の状態', async () => {
    const { session, run, read, control } = await opened()
    await read('broadcasters')
    assert.equal(session.can('prickEars', { user: 'popo' }), true)
    assert.deepEqual(await run('prickEars', { user: 'popo' }), { last: true, value: null })
    assert.deepEqual(await read('ears', { user: 'popo' }), { id: 'popo', listening: true })
    assert.deepEqual(idsOf(await read('broadcasters')), ['yuzu', 'popo（聞いている）'])
    assert.equal((await run('prickEars', { user: 'popo' })).error?.code, 'already_done')
    assert.deepEqual(await run('foldEars', { user: 'popo' }), { last: true, value: null })
    assert.deepEqual(await read('ears', { user: 'popo' }), { id: 'popo', listening: false })

    assert.deepEqual(
      control.requests,
      ['mogomogo/users', 'mogomogo/config', 'mogomogo/listen/start', 'mogomogo/listen/stop'],
      '「もう済んでいる」の断りは、インフラ層へ届かない',
    )
  })

  test('見ているセッションには、だれかが始めた・止めたが、読み直さずに届く。聞いている相手が止めたら、聞くのをやめる', async () => {
    const { session, run, control } = await opened()
    session.subscribe(() => {})
    await session.load('broadcasters')
    await run('prickEars', { user: 'popo' })
    control.setBroadcasting('nyanko', true)

    assert.deepEqual(idsOf(session.loaded('broadcasters').value), ['nyanko', 'yuzu', 'popo（聞いている）'])

    control.setBroadcasting('popo', false)
    assert.deepEqual(idsOf(session.loaded('broadcasters').value), ['nyanko', 'yuzu'])
  })

  test('もう止めていた人を聞こうとすると、断り（いまは通らない）。文言は「聞き耳を立てられませんでした」と、わけ', async () => {
    const { run, read, control } = await opened()
    await read('broadcasters')
    control.server.refuse('mogomogo/listen/start', 'NOT_MOGOMOGOING')
    assert.deepEqual((await run('prickEars', { user: 'yuzu' })).error, {
      code: 'unavailable', message: `${T.failedToPrickEars}\n${T._errors.notMogomogoing}`, origin: { code: 'NOT_MOGOMOGOING', id: null },
    })
    assert.deepEqual(await read('ears', { user: 'yuzu' }), { id: 'yuzu', listening: false })
  })
})

describe('モデレーターが、モゴモゴ中の人のモゴモゴを止める（stopAsModerator）', () => {
  /**
   * @param {Awaited<ReturnType<typeof opened>>['session']} session
   * @param {string} userId
   * @param {boolean} [confirmed] 確かめ済みの印
   * @returns {Promise<Record<string,
   *   unknown>>} 操作の、最後の成り行き
   */
  const stopped = async (session, userId, confirmed = false) => {
    let last = {}
    for await (const event of session.invoke('stopAsModerator', { user: userId }, { confirmed })) last = event
    return last
  }

  test('モデレーターか管理者は、実行の前に、確かめられる（確かめの窓で問う）。確かめ済みなら、止まって、その人は、モゴモゴ中の人から消える。送る API は admin/mogomogo/stop', async () => {
    const { session, read, control } = await opened({ moderator: true })
    assert.deepEqual(idsOf(await read('broadcasters')), ['yuzu', 'popo'])

    assert.deepEqual((await stopped(session, 'yuzu')).error, { code: 'confirmation_required', message: '実行の前に、確かめが要ります', question: T.stopAsModeratorConfirm })
    assert.deepEqual(control.requests, ['mogomogo/users'], '確かめの前には、送らない')
    assert.equal((await stopped(session, 'yuzu', true)).error, undefined)

    assert.deepEqual(control.requests, ['mogomogo/users', 'admin/mogomogo/stop'])
    assert.deepEqual(idsOf(await read('broadcasters')), ['popo'], '一覧から消える')
  })

  test('モデレーターでも管理者でもない利用者には、許されていない（not_permitted）。インフラ層へは、届かない。ログインしていない呼び出し元も、同じ', async () => {
    const { session, control } = await opened({ moderator: false })
    assert.deepEqual(
      [(await stopped(session, 'yuzu')).error, (await stopped(session, 'yuzu', true)).error].map((error) => /** @type {{ code: string }} */ (error).code),
      ['not_permitted', 'not_permitted'],
    )

    assert.deepEqual(control.requests, ['mogomogo/users'])

    const anonymous = await opened({ moderator: true }, null)
    assert.equal(/** @type {{ code: string }} */ ((await stopped(anonymous.session, 'yuzu', true)).error).code, 'not_permitted')
    assert.deepEqual(anonymous.control.requests, [])
  })

  test('モゴモゴ中でない人は、指せない（一覧に居ない）。自分が聞いていた相手を止めると、聞くのをやめる（相手が止めたときと、同じ）', async () => {
    const { session, run, read, control } = await opened({ moderator: true })
    assert.equal(/** @type {{ code: string }} */ ((await stopped(session, 'nyanko', true)).error).code, 'unresolved_reference')
    assert.equal(control.requests.includes('admin/mogomogo/stop'), false)

    await run('prickEars', { user: 'popo' })
    assert.deepEqual(await read('ears', { user: 'popo' }), { id: 'popo', listening: true })
    assert.equal((await stopped(session, 'popo', true)).error, undefined)
    assert.deepEqual([await read('ears', { user: 'popo' }), await read('listening')], [{ id: 'popo', listening: false }, []])
  })

  test('止められない（サーバーの中の誤り）: ふつうの失敗。その人は、モゴモゴ中のまま', async () => {
    const { session, read, control } = await opened({ moderator: true })
    control.server.refuse('admin/mogomogo/stop', 'INTERNAL_ERROR')
    assert.deepEqual((await stopped(session, 'yuzu', true)).error, { code: 'failed', message: T.$internalServerErrorDescription })
    assert.deepEqual(idsOf(await read('broadcasters')), ['yuzu', 'popo'])
  })
})

describe('終わりの知らせ（自分で止めたのでは、ないのに、終わった。配信と聞き耳で、引き分けが違う）', () => {
  /** @param {(name: string, input?: Record<string, unknown>) => Promise<unknown>} read @returns {Promise<string | null>} いまの知らせの文 */
  const bodyOf = async (read) => (/** @type {{ body: string } | null} */ (await read('endedNotice')))?.body ?? null

  for (const [reason, text] of /** @type {const} */ ([
    ['sessionLost', T.endedSessionLost], ['replaced', T.endedReplaced], ['rejected', T._errors.notAllowed],
    ['backendUnreachable', T.endedBackendUnreachable], ['connectionFailed', T.connectionFailed], ['moderator', T.stoppedByModerator],
  ])) {
    test(`自分のモゴモゴが、${reason} で終わる → 「${text}」。配信中では、なくなる`, async () => {
      const { run, read, control } = await opened()
      await run('start', { broadcast: ME.id })
      await control.session(null).end(reason)
      assert.equal(await bodyOf(read), text)
      // 読み上げる文は「やめました」（わけの知らせは画面に出し、読み上げは「やめました」。モデレーターの時だけ、知らせの文そのもの）
      assert.equal((await read('endedNotice')).summary, reason === 'moderator' ? null : T.announceStopped)
      assert.equal(/** @type {{ live: boolean }} */ (await read('broadcast')).live, false)
    })
  }

  for (const [reason, text] of /** @type {const} */ ([
    ['sessionLost', T.endedBy.replace('{name}', 'ぽぽ')], ['replaced', T.endedBy.replace('{name}', 'ぽぽ')], ['rejected', T._errors.listenNotAllowed],
    ['backendUnreachable', `ぽぽ: ${T.earsFoldedBackendUnreachable}`], ['connectionFailed', `ぽぽ: ${T.connectionFailed}`],
  ])) {
    test(`ぽぽへの聞き耳が、${reason} で終わる → 「${text}」`, async () => {
      const { run, read, control } = await opened()
      await run('prickEars', { user: 'popo' })
      await control.session('popo').end(reason)
      assert.equal(await bodyOf(read), text)
      assert.equal((await read('endedNotice')).summary, null, '聞き耳の終わりは、知らせの文を読む')
      assert.deepEqual(await read('listening'), [])
    })
  }

  for (const [code, text] of /** @type {const} */ ([
    ['NOT_MOGOMOGOING', T._errors.notMogomogoing],
    ['INTERNAL_ERROR', T.$internalServerErrorDescription],
  ])) {
    test(`始め直した相手を聞き直せない（${code}） → 「ぽぽ: 」と、その失敗の文`, async () => {
      const { run, read, control } = await opened()
      await run('prickEars', { user: 'popo' })
      control.server.refuse('mogomogo/listen/start', code)
      control.setBroadcasting('popo', true)
      await settle()

      assert.equal(await bodyOf(read), `ぽぽ: ${text}`)
    })
  }

  test('聞いている相手が止めた・モデレーターとして止めた相手も、「〈名前〉さんがモゴモゴを終えました」。繋いでいる途中でも出て、聞く操作は、断りにならない', async () => {
    const { session, run, read, control } = await opened({ moderator: true })
    control.server.hold('mogomogo/listen/start')
    const listening = run('prickEars', { user: 'popo' })
    // 聞く要求を送ったあと（指す先は、もう決まっていて、繋いでいる途中）に、止まる
    await settle()
    control.setBroadcasting('popo', false)
    control.server.release()

    assert.equal((await listening).error, undefined)
    assert.equal(await bodyOf(read), T.endedBy.replace('{name}', 'ぽぽ'))

    await run('prickEars', { user: 'yuzu' })
    for await (const _event of session.invoke('stopAsModerator', { user: 'yuzu' }, { confirmed: true })) { /* 読み切る */ }
    assert.equal(await bodyOf(read), T.endedBy.replace('{name}', 'ゆずはら'))
  })

  test('自分で止めた・畳んだ・全部畳んだときは、知らせは無い。聞いていない人が止めても、無い', async () => {
    const { run, read, control } = await opened()
    await run('start', { broadcast: ME.id })
    await run('prickEars', { user: 'popo' })
    await run('foldEars', { user: 'popo' })
    await run('prickEars', { user: 'popo' })
    await run('foldAllEars')
    await run('stop', { broadcast: ME.id })
    control.setBroadcasting('yuzu', false)

    assert.equal(await read('endedNotice'), null)
  })
})

describe('つながりの乱れ（つなぎ直している・サーバーに届かない）', () => {
  /** @param {(name: string) => Promise<unknown>} read @returns {Promise<unknown[]>} 面の行になる値の、乱れと人数（自分、聞いている相手の順） */
  const shown = async (read) => [await read('onAir'), ...(/** @type {unknown[]} */ (await read('listening')))].map((found) => {
    const { reconnecting, unreachable, listeners } = /** @type {{ reconnecting: boolean, unreachable: boolean, listeners: number | null }} */ (found)
    return [reconnecting, unreachable, listeners]
  })

  test('乱れているあいだは、人数の代わりに、わけを 1 つ（つなぎ直しが、届かないより先）。戻ると、人数。ページの、自分のモゴモゴの人数は、そのまま', async () => {
    const { run, read, control } = await opened()
    await run('start', { broadcast: ME.id })
    await run('prickEars', { user: 'popo' })
    control.setListeners(3)

    assert.deepEqual(await shown(read), [[false, false, 3], [false, false, 1]])

    control.session(null).emit('backendReachable', false)
    control.session('popo').emit('reconnecting')
    assert.deepEqual(await shown(read), [[false, true, null], [true, false, null]])

    control.session(null).emit('reconnecting')
    control.session('popo').emit('backendReachable', false)
    assert.deepEqual(await shown(read), [[true, false, null], [true, false, null]])
    assert.equal(/** @type {{ listeners: number }} */ (await read('broadcast')).listeners, 3)

    for (const who of [null, 'popo']) {
      control.session(who).emit('reconnected')
      control.session(who).emit('backendReachable', true)
    }

    assert.deepEqual(await shown(read), [[false, false, 3], [false, false, 1]])
  })

  test('乱れは、終わると消える（始め直し・聞き直しに、持ち越さない）。終わった通話から遅れて届いた乱れも、付かない', async () => {
    const { session: screen, run, read, control } = await opened()
    // 画面の面と同じに、見続ける（見続けないと、覚えた面の行が古いまま、次の操作の条件に使われる）
    screen.subscribe(() => {})
    await run('start', { broadcast: ME.id })
    await run('prickEars', { user: 'popo' })
    const [mine, ear] = [control.session(null), control.session('popo')]
    for (const session of [mine, ear]) session.emit('reconnecting')
    await run('stop', { broadcast: ME.id })
    await run('foldEars', { user: 'popo' })

    // 終わった通話から、遅れて届く
    for (const session of [mine, ear]) session.emit('backendReachable', false)
    await run('start', { broadcast: ME.id })
    await run('prickEars', { user: 'popo' })

    assert.deepEqual(await shown(read), [[false, false, 0], [false, false, 1]])
  })
})

describe('ほかのページへ移っても見せる分（配信中の自分のモゴモゴ・聞いている相手・音量）', () => {
  test('配信中の自分のモゴモゴは、配信中のあいだだけ、値を持つ（人数と、モゴモゴのページの場所）。止める操作は、ここで指したものにも効く', async () => {
    const { session, run, read, control } = await opened()
    assert.equal(await read('onAir'), null)

    await run('start', { broadcast: ME.id })
    assert.deepEqual(await read('onAir'), {
      id: ME.id,
      avatarUrl: ME.avatarUrl,
      live: true,
      reconnecting: false,
      unreachable: false,
      listeners: 0,
      url: `${ORIGIN}/mogomogo`,
    })

    session.subscribe(() => {})
    await session.load('onAir')
    control.setListeners(3)
    assert.equal(/** @type {{ listeners: number }} */ (session.loaded('onAir').value).listeners, 3, '人数の変化は、読み直さずに届く')
    assert.deepEqual(await run('stop', { broadcast: ME.id }), { last: true, value: null })
    assert.equal(session.loaded('onAir').value, null, '止めたら、値が無い')
  })

  test('聞いている相手は、聞き始めた順。繋いでいる途中は、人数が無い。繋がったら、その人を聞いている人数。音量は、初めは 1', async () => {
    const { run, read } = await opened()
    assert.deepEqual(await read('listening'), [])

    await read('broadcasters')
    await run('prickEars', { user: 'popo' })
    await run('prickEars', { user: 'yuzu' })

    assert.deepEqual(
      /** @type {Record<string, unknown>[]} */ (await read('listening')).map(({ avatarUrl: _avatarUrl, ...user }) => user),
      [
        {
          id: 'popo',
          name: 'ぽぽ',
          acct: '@popo',
          url: `${ORIGIN}/@popo`,
          live: true,
          connecting: false,
          reconnecting: false,
          unreachable: false,
          listeners: 1,
          volume: 1,
          playback: 'playing',
        },
        {
          id: 'yuzu',
          name: 'ゆずはら',
          acct: '@yuzuhara',
          url: `${ORIGIN}/@yuzuhara`,
          live: true,
          connecting: false,
          reconnecting: false,
          unreachable: false,
          listeners: 1,
          volume: 1,
          playback: 'playing',
        },
      ],
    )

    await run('foldEars', { user: 'popo' })
    assert.deepEqual(/** @type {{ id: string }[]} */ (await read('listening')).map((user) => user.id), ['yuzu'])
  })

  test('音量は、聞いている相手ごと。0〜1 の、0.01 きざみ。通信しない。聞いていない相手には、できない', async () => {
    const { session, run, read, control } = await opened()
    await read('broadcasters')
    await run('prickEars', { user: 'popo' })
    await run('prickEars', { user: 'yuzu' })
    const sent = [...control.requests]

    assert.deepEqual(await run('setEarsVolume', { user: 'popo', volume: 0.37 }), { last: true, value: null })
    assert.deepEqual(
      /** @type {{ id: string, volume: number }[]} */ (await read('listening')).map((user) => `${user.id} ${user.volume}`),
      ['popo 0.37', 'yuzu 1'],
    )

    assert.deepEqual(control.requests, sent, '音量は、要求を送らない')
    assert.equal((await run('setEarsVolume', { user: 'popo', volume: 1.5 })).error?.code, 'invalid_input', '範囲の外')
    assert.equal((await run('setEarsVolume', { user: 'popo', volume: 0.555 })).error?.code, 'invalid_input', 'きざみの外')

    await run('foldEars', { user: 'popo' })
    assert.equal(session.can('setEarsVolume', { user: 'popo', volume: 0.5 }), false)
    assert.equal((await run('setEarsVolume', { user: 'popo', volume: 0.5 })).error?.code, 'unavailable', '聞いていない相手（いまは通らない）')

    // 聞き直すと、音量は、初めの値から（聞くのをやめたら、音量は捨てる）
    await run('prickEars', { user: 'popo' })
    assert.deepEqual(/** @type {{ id: string, volume: number }[]} */ (await read('listening')).map((user) => `${user.id} ${user.volume}`), ['yuzu 1', 'popo 1'])
  })

  test('ブラウザーが再生を止めた相手には、音量の代わりに「タップして再生」が出る。押すと、止められている全部が再生される。止められていない相手には、できない。音量を変えさせないブラウザーでは、いつも音量が無い', async () => {
    const { session, run, read, control } = await opened()
    // 画面の面と同じに、見続ける
    session.subscribe(() => {})
    await run('prickEars', { user: 'popo' })
    await run('prickEars', { user: 'yuzu' })
    const shown = async () => /** @type {any[]} */ (await read('listening')).map(({ id, volume, playback }) => [id, volume, playback])
    const ears = [control.session('popo'), control.session('yuzu')]

    assert.equal((await run('resumePlayback', { user: 'popo' })).error?.code, 'unavailable')

    ears[0].emit('playbackBlocked', true)
    assert.deepEqual(await shown(), [['popo', null, 'blocked'], ['yuzu', 1, 'playing']])
    assert.deepEqual(await read('playback', { user: 'popo' }), { id: 'popo', playback: 'blocked' })

    assert.equal((await run('resumePlayback', { user: 'popo' })).error, undefined)
    assert.deepEqual(ears.map((ear) => ear.resumed), [1, 1])

    ears[0].emit('playbackBlocked', false)
    assert.deepEqual(await shown(), [['popo', 1, 'playing'], ['yuzu', 1, 'playing']])

    // 音量を変えさせないブラウザー（iOS）
    control.client.isVolumeAdjustable = () => false
    assert.deepEqual(await shown(), [['popo', null, 'playing'], ['yuzu', null, 'playing']])
  })

  test('見ているセッションには、音量と、聞いている相手の変化が、読み直さずに届く', async () => {
    const { session, run, control } = await opened()
    session.subscribe(() => {})
    await session.load('broadcasters')
    await session.load('listening')
    await run('prickEars', { user: 'popo' })
    const listened = () => /** @type {{ id: string, volume: number }[]} */ (session.loaded('listening').value).map((user) => `${user.id} ${user.volume}`)

    assert.deepEqual(listened(), ['popo 1'])

    await run('setEarsVolume', { user: 'popo', volume: 0.2 })
    assert.deepEqual(listened(), ['popo 0.2'])

    control.setBroadcasting('popo', false)
    assert.deepEqual(listened(), [], '聞いている相手が止めたら、一覧から消える')
  })
})

describe('通知の設定（利用者ごと）', () => {
  const SAVE = 'i/plugin-settings/update'
  /** @param {Awaited<ReturnType<typeof opened>>['control']} control @returns {unknown} いちばん新しく保存した値（保存していなければ undefined） */
  const saved = ({ server }) => server.requests.findLast(({ endpoint }) => endpoint === SAVE)?.params.value
  const range = T.reminderIntervalOutOfRange.replace('{min}', '1').replace('{max}', '1440')

  test('何も保存していなければ、既定（リマインドは有効で 15 分、常時表示は有効）。読むための要求は、出さない', async () => {
    const { read, control } = await opened()
    assert.deepEqual(await read('reminder'), { id: 'reminder', enabled: true, intervalMinutes: 15 })
    assert.deepEqual(await read('statusNotification'), { id: 'statusNotification', enabled: true, notPermitted: false })
    assert.deepEqual(control.requests, ['mogomogo/users'])
  })

  test('欠けた値・形の違う値は、項目ごとに既定にする（黙って無効にしない）', async () => {
    const cases = /** @type {[unknown, [boolean, number, boolean]][]} */ ([
      [null, [true, 15, true]],
      ['off', [true, 15, true]],
      [{}, [true, 15, true]],
      [{ reminder: 'false', reminderIntervalMinutes: '30', statusNotification: 0 }, [true, 15, true]],
      [{ reminderIntervalMinutes: 0 }, [true, 15, true]],
      [{ reminderIntervalMinutes: 1441 }, [true, 15, true]],
      [{ reminderIntervalMinutes: 1.5 }, [true, 15, true]],
      [{ reminder: false, reminderIntervalMinutes: 1440, statusNotification: false }, [false, 1440, false]],
      [{ reminderIntervalMinutes: 1 }, [true, 1, true]],
    ])

    for (const [value, expected] of cases) {
      const { read } = await opened({ settings: value })
      const reminder = /** @type {{ enabled: boolean, intervalMinutes: number }} */ (await read('reminder'))
      const status = /** @type {{ enabled: boolean }} */ (await read('statusNotification'))
      assert.deepEqual([reminder.enabled, reminder.intervalMinutes, status.enabled], expected, JSON.stringify(value))
    }
  })

  test('変えると、いまの値に重ねて、丸ごと保存する', async () => {
    const { control, run } = await opened({ settings: { reminderIntervalMinutes: 30 } })
    await run('setReminder', { settings: 'reminder', enabled: false })
    assert.deepEqual(saved(control), { reminder: false, reminderIntervalMinutes: 30, statusNotification: true })
    await run('setStatusNotification', { settings: 'statusNotification', enabled: false })
    assert.deepEqual(saved(control), { reminder: false, reminderIntervalMinutes: 30, statusNotification: false })
  })

  test('間隔は、1〜1440 の整数だけ。ほかは、同じ文で断り、保存しない', async () => {
    const { control, run, read } = await opened()
    await read('reminder')

    for (const minutes of [0, 1441, 1.5, Number.NaN]) {
      const { error } = await run('setReminderInterval', { settings: 'reminder', minutes })
      assert.equal(error?.code, 'invalid_input', String(minutes))
      assert.deepEqual(/** @type {any} */ (error).issues.map((/** @type {{ message: string }} */ issue) => issue.message), [range], String(minutes))
    }

    assert.equal(saved(control), undefined)

    await run('setReminderInterval', { settings: 'reminder', minutes: 1440 })
    assert.deepEqual(saved(control), { reminder: true, reminderIntervalMinutes: 1440, statusNotification: true })
  })

  test('リマインドが切のあいだ、間隔は変えられない', async () => {
    const { control, run } = await opened({ settings: { reminder: false } })
    const { error } = await run('setReminderInterval', { settings: 'reminder', minutes: 5 })
    assert.equal(error?.code, 'unavailable')
    assert.equal(saved(control), undefined)
  })

  test('ほかの端末・タブの保存は、読み直さずに届く', async () => {
    const { session, control } = await opened()
    await session.load('reminder')
    session.subscribe(() => {})
    control.setSettings({ reminder: false, reminderIntervalMinutes: 20, statusNotification: true })
    await settle()

    assert.deepEqual(session.loaded('reminder').value, { id: 'reminder', enabled: false, intervalMinutes: 20 })
    assert.deepEqual(control.requests, ['mogomogo/users'])
  })

  test('保存に失敗したら、誤りになり、値は変わらない', async () => {
    const { control, read, run } = await opened()
    control.server.refuse(SAVE, 'RATE_LIMIT_EXCEEDED')
    assert.equal((await run('setReminder', { settings: 'reminder', enabled: false })).error?.code, 'rate_limited')
    assert.deepEqual(await read('reminder'), { id: 'reminder', enabled: true, intervalMinutes: 15 })
  })

  test('端末の事実: 通知が許可されていなければ notPermitted。通知のボタンに対応しない端末では、常時表示の設定は、値が無い', async () => {
    const limited = await opened({ notificationPermission: 'default' })
    assert.deepEqual(await limited.read('statusNotification'), { id: 'statusNotification', enabled: true, notPermitted: true })
    const unsupported = await opened({ notificationPermission: null })
    assert.equal(await unsupported.read('statusNotification'), null)
  })

  test('ロールで話せない・聞けない利用者にも、設定は読める（有効かだけを見る）', async () => {
    const { read } = await opened({ availability: { speak: false, listen: false } })
    assert.deepEqual(await read('reminder'), { id: 'reminder', enabled: true, intervalMinutes: 15 })
  })
})
