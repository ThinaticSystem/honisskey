/**
 * モゴモゴの宣言を、ブラウザーなしで動かす。インフラ層は、偽物（infra.fake.js。通信も、マイクも使わない）。
 * コアごしに、状態（自分のモゴモゴ・入力の設定・モゴモゴ中の人・聞いているか）と、操作（始める・止める・入力の機器・送るチャンネル・聞く・聞くのをやめる）と、
 * 断り（誤りの種類と文言）と、外から届く変化（聞いている人数、だれかが始めた・止めた）が通ること。
 * 同じ宣言が、cli・rest・webmcp のアダプターで出ること、Misskey のプラグインのアダプターが、ページとナビゲーションの項目（印つき）と、どのページにも残る面を、ホストの口へ登録すること。
 * ページを描く所は、plugin.page.test.js（Chromium）が確かめる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { exclusiveSetsOf, start } from 'msie'
import { cli } from 'msie/adapter/cli.js'
import { rest } from 'msie/adapter/rest.js'
import { webmcp } from 'msie/adapter/webmcp.js'
import { install } from '../../host/misskey.js'
import { createFakeHost } from '../../host/misskey.fixture.js'
import { misskeyPlugin } from '../../adapter/misskey.js'
import { mogomogo, mogomogoSettings } from './app.js'
import { DEVICES, ME, createFakeInfra } from './infra.fake.js'
import { mogomogoPlugin } from './plugin.js'
import { TEXTS } from './texts.js'

/**
 * @typedef {import('./failure.js').FailureReason} FailureReason
 * @typedef {Parameters<typeof createFakeInfra>[0]} FakeOptions
 */

const T = TEXTS.ja

/** @param {FakeOptions} [options] @param {string | null} [identity] 偽のインフラ層と、宣言と、その利用者のセッション */
function opened(options = {}, identity = ME.id) {
  const infra = createFakeInfra(options)
  const definition = mogomogo(infra)
  const session = definition.connect({ kind: 'person', client: null, identity })
  /**
   * @param {string} name @param {Record<string, unknown>} [input] @returns {Promise<{ value?: unknown, error?: { code: string, message: string, origin?:
   *   unknown } }>} 操作の、最後の成り行き
   */
  const run = async (name, input = {}) => {
    let last = {}
    for await (const event of session.invoke(name, input)) last = event
    return last
  }
  /** @param {string} name @param {Record<string, unknown>} [input] @returns {Promise<unknown>} 読めた値。断られたら、断り */
  const read = async (name, input = {}) => {
    const loaded = await session.load(name, input)
    return loaded.ok ? loaded.value : loaded.error
  }
  return { infra, definition, session, run, read, control: infra.control }
}

/** @param {unknown} users @returns {string[]} 一覧の、人の id と、聞いているか */
const idsOf = (users) => (/** @type {{ id: string, listening: boolean }[]} */ (users)).map((user) => `${user.id}${user.listening ? '（聞いている）' : ''}`)

/** @param {ReturnType<typeof mogomogo>} definition @param {readonly string[]} argv */
const runCli = async (definition, argv) => {
  const result = { stdout: '', stderr: '', exitCode: 0 }
  await cli({
    argv,
    stdin: { readLine: async () => null, readAll: async () => '' },
    stdout: { write: (text) => { result.stdout += text } },
    stderr: { write: (text) => { result.stderr += text } },
    readFile: async () => { throw new Error('ファイルがありません') },
    writeFile: async () => {},
    identify: () => ME.id,
    setExitCode: (code) => { result.exitCode = code },
  }).mount(definition)
  return result
}

describe('始めた時の読み上げの文', () => {
  /** @param {ReturnType<typeof opened>['session']} session */
  const done = (session) => session.describe().find((view) => view.name === 'start')?.text.done

  test('ふつうは「始めました」', async () => {
    const { session, run } = opened()
    await run('start', { broadcast: ME.id })
    assert.equal(done(session), T.announceStarted)
  })

  test('前に選んだ機器が使えず、既定の機器で始めたら、そのことも続けて言う', async () => {
    const { session, run } = opened({ savedDeviceId: 'gone' })
    await run('start', { broadcast: ME.id })
    assert.equal(done(session), `${T.announceStarted} ${T.deviceUnavailable}`)
  })
})

describe('モゴモゴの宣言が言うこと', () => {
  test('見えるのは、状態 14（自分のモゴモゴ・モゴモゴ中の人・聞いているか・配信中の自分のモゴモゴ・聞いている相手・通知の設定 2 つ・配信中のお知らせ・終わりの知らせ・続いていること・調べた人・機器の問い・聞けないモデレーターが止める指す先）と、操作 16。表示名は、モゴモゴの文言（' +
    'そこに無いものは、足した語）', () => {
    const { session } = opened()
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

  test('始める・止めると、聞く・聞くのをやめるは、どちらか一方だけの組（コアが、宣言から導く）', () => {
    const { session } = opened()
    assert.deepEqual(exclusiveSetsOf(session.describe()).map((set) => `${set.entity}.${set.key}: ${set.members.map((member) => member.operation).join('・')}`), [
      'broadcast.live: start・stop',
      'broadcaster.listening: prickEars・foldEars',
    ])
  })

  test('入力の機器の選択肢は、いつも折りたたみで、開いた時の操作（loadInputDevices）を持つ（機器が 1 つでも）', () => {
    const { session } = opened({ devices: [DEVICES[0]] })
    const device = /** @type {any} */ (session.describe().find((view) => view.name === 'selectInputDevice')).input.properties.device
    assert.deepEqual([device['x-misskey-folded'], device['x-misskey-onOpen']], [true, 'loadInputDevices'])
  })

  test('許可の前は機器が並ばず、欄を開く操作（loadInputDevices）で許可を求めると、並ぶ', async () => {
    const { session, run } = opened({ devicePermission: 'prompt' })
    const choices = () => /** @type {any} */ (session.describe().find((view) => view.name === 'selectInputDevice')).input.properties.device.enum
    assert.deepEqual(choices(), ['@default'])
    assert.deepEqual(await run('loadInputDevices', { broadcast: ME.id }), { last: true, value: null })
    // 知らせ（中だけの操作 sync）が、見ている側へ届くのを待つ
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    assert.deepEqual(choices(), ['@default', ...DEVICES.map(({ id }) => id)])
  })

  test('欄を開いて許可を断ると、同じ誤り（マイクの使用が許可されていません）', async () => {
    const { session, run, control } = opened({ devicePermission: 'prompt' })
    control.failNext('loadDevices', 'micNotAllowed')
    const { error } = await run('loadInputDevices', { broadcast: ME.id })
    assert.deepEqual([error?.code, error?.message], ['unavailable', T._errors.micNotAllowed])
    assert.deepEqual(/** @type {any} */ (session.describe().find((view) => view.name === 'selectInputDevice')).input.properties.device.enum, ['@default'])
  })

  test('入力の機器の選択肢は、実行時に決まる（機器の並びから。名前の無い機器は、番号）。いまの値が、既定の値', async () => {
    const { session, control, run } = opened({ savedDeviceId: 'mic-usb' })
    /** @returns {{ enum: string[], default: string, 'x-labels': Record<string, string> }} */
    const device = () => /** @type {any} */ (session.describe().find((view) => view.name === 'selectInputDevice')).input.properties.device
    assert.deepEqual(device().enum, ['@default', ...DEVICES.map(({ id }) => id)])
    assert.equal(device().default, 'mic-usb')
    assert.equal(device()['x-labels']['@default'], T.defaultDevice)
    control.setDevices([{ id: 'a', label: '' }, { id: 'b', label: 'マイク B' }])
    // 機器が変わったことは、中だけの操作（sync）が、見ている側へ知らせる。待つのは、その実行
    await run('setChannelMode', { broadcast: ME.id, mode: 'stereo' })
    assert.deepEqual(device().enum, ['@default', 'a', 'b'])
    assert.deepEqual([device()['x-labels'].a, device()['x-labels'].b], [`${T.inputDevice} 1`, 'マイク B'])
  })

  test('ログインしていない呼び出し元は、どの状態も読めず、どの操作も実行できない（インフラ層へは、何も届かない）', async () => {
    const { read, run, control } = opened({}, null)
    assert.equal(/** @type {{ code: string }} */ (await read('broadcast')).code, 'not_permitted')
    assert.equal(/** @type {{ code: string }} */ (await read('broadcasters')).code, 'not_permitted')
    assert.equal((await run('start', { broadcast: ME.id })).error?.code, 'not_permitted')
    assert.equal((await run('prickEars', { user: 'popo' })).error?.code, 'not_permitted')
    assert.deepEqual(control.requests, [])
  })
})

describe('自分のモゴモゴ', () => {
  test('始める → 配信中（聞いている人数は 0）→ 人数が変わる → 止める。本物なら送る API は、config（初めて始めるとき）・start・stop', async () => {
    const { session, run, read, control } = opened()
    assert.deepEqual(await read('broadcast'), { id: ME.id, avatarUrl: ME.avatarUrl, live: false, listed: false, listeners: null, deviceUnavailable: false })
    assert.equal(session.can('start', { broadcast: ME.id }), true)
    assert.equal(session.can('stop', { broadcast: ME.id }), false)

    assert.deepEqual(await run('start', { broadcast: ME.id }), { last: true, value: null })
    assert.deepEqual(await read('broadcast'), { id: ME.id, avatarUrl: ME.avatarUrl, live: true, listed: true, listeners: 0, deviceUnavailable: false })
    control.setListeners(3)
    assert.equal(/** @type {{ listeners: number }} */ (await read('broadcast')).listeners, 3)

    assert.deepEqual(await run('stop', { broadcast: ME.id }), { last: true, value: null })
    assert.deepEqual(await read('broadcast'), { id: ME.id, avatarUrl: ME.avatarUrl, live: false, listed: false, listeners: null, deviceUnavailable: false })
    // 保存されているお知らせの間隔を、始めたあとに 1 度読む
    assert.deepEqual(control.requests, ['mogomogo/config', 'mogomogo/speak/start', 'i/registry/get-all', 'mogomogo/speak/stop'])
  })

  test('見ているセッションには、聞いている人数の変化が、読み直さずに届く', async () => {
    const { session, run, control } = opened()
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
    const { run } = opened()
    assert.equal((await run('stop', { broadcast: ME.id })).error?.code, 'already_done')
    await run('start', { broadcast: ME.id })
    assert.equal((await run('start', { broadcast: ME.id })).error?.code, 'already_done')
  })

  test('前に選んだ機器が無ければ、既定の機器で始めて、知らせる。機器を選び直すと、知らせは消える', async () => {
    const { run, read } = opened({ savedDeviceId: 'gone' })
    await run('start', { broadcast: ME.id })
    assert.equal(/** @type {{ deviceUnavailable: boolean }} */ (await read('broadcast')).deviceUnavailable, true)
    assert.deepEqual(await run('selectInputDevice', { broadcast: ME.id, device: 'mic-headset' }), { last: true, value: null })
    assert.equal(/** @type {{ deviceUnavailable: boolean }} */ (await read('broadcast')).deviceUnavailable, false)
  })

  test('送るチャンネルは、機器ごとに覚える。モノラルの機器で配信中は、選択肢が「モノラル」1 つだけ（選んでいたモードは、覚えたまま。止めるか、ステレオの機器に替えると、切り替える前の選択肢と値に戻る）', async () => {
    const { session, run } = opened({ savedDeviceId: 'mic-built-in' })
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

  /** @type {[FailureReason, string, string, string | null][]} 始めるときの失敗のわけ、断りの種類、文言、サーバーの断りの名前 */
  const START_FAILURES = [
    ['micNotAllowed', 'unavailable', T._errors.micNotAllowed, null],
    ['micNotFound', 'unavailable', T._errors.micNotFound, null],
    ['connectionTimedOut', 'unavailable', T._errors.callServerConnectionTimedOut, null],
    ['unavailable', 'unavailable', T._errors.callServerUnavailable, 'MOGOMOGO_UNAVAILABLE'],
    ['rateLimited', 'rate_limited', T.$cannotPerformTemporaryDescription, 'RATE_LIMIT_EXCEEDED'],
    ['busy', 'rate_limited', T.own.busy, 'PLUGIN_BUSY'],
    ['network', 'failed', T._errors.network, null],
    ['internal', 'failed', T.$internalServerErrorDescription, null],
  ]
  for (const [reason, code, text, origin] of START_FAILURES) {
    test(`始められない（${reason}）: 断りの種類は ${code}。文言は「始められませんでした」と、わけ。配信中にならない`, async () => {
      const { run, read, control } = opened()
      control.failNext('start', reason)
      const { error } = await run('start', { broadcast: ME.id })
      assert.equal(error?.code, code)
      assert.equal(error?.message, `${T.failedToStart}\n${text}`)
      assert.deepEqual(error?.origin ?? null, origin === null ? null : { code: origin, id: null })
      // 待つ秒数を添えるのは、混んでいる断りだけ（画面の、やり直す口の相手。回数の制限には、添えない）
      assert.equal(Reflect.get(Object(error), 'retryAfter'), reason === 'busy' ? 2 : undefined)
      assert.equal(/** @type {{ live: boolean }} */ (await read('broadcast')).live, false)
      // 次は、通る
      assert.deepEqual(await run('start', { broadcast: ME.id }), { last: true, value: null })
    })
  }

  test('サーバーで有効かは、読まない（ホストのプラグインの管理が、起こす前に決める）。モゴモゴする・聞くための設定（mogomogo/config）は、初めて、始める・聞くときに、1 度だけ読む', async () => {
    const { read, run, control } = opened()
    await read('broadcast')
    assert.deepEqual(control.requests, [], '自分のモゴモゴは、手元で分かる')
    await read('broadcasters')
    assert.deepEqual(control.requests, ['mogomogo/users'], '一覧を読んでも、設定は、読まない')
    await run('start', { broadcast: ME.id })
    await run('prickEars', { user: 'popo' })
    assert.deepEqual(control.requests, ['mogomogo/users', 'mogomogo/config', 'mogomogo/speak/start', 'i/registry/get-all', 'mogomogo/listen/start'])
  })

  test('プラグインは起きているのに、サーバーが、モゴモゴを断る（管理の設定で切られた = MOGOMOGO_DISABLED）なら、状態は読めて、始める・聞く操作が、断られる（いまは通らない。文言は「有効になっていません」）', async () => {
    const { read, run } = opened({ enabled: false })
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
    const { session, read, run } = opened({ availability: { speak: false, listen: true } })
    assert.deepEqual(await read('broadcast'), { code: 'not_permitted', message: 'この呼び出し元は、この状態を読めません' })
    assert.equal(session.loaded('broadcast').refusal?.code, 'not_permitted', '読む前から、断りが分かる（面は、節を出さない）')
    assert.deepEqual(idsOf(await read('broadcasters')), ['yuzu', 'popo'])
    assert.equal(session.can('start', { broadcast: ME.id }), false)
    assert.equal(session.can('selectInputDevice', { broadcast: ME.id, device: DEVICES[0].id }), false)
    assert.equal(session.can('prickEars', { user: 'popo' }), true)
    assert.deepEqual(await run('prickEars', { user: 'popo' }), { last: true, value: null })
  })

  test('ロールの決まりで「使えない」（どちらも出来ない）なら、自分のモゴモゴは、読む所で断る（文言は「モゴモゴを使えません」= 知らせになる）。モゴモゴ中の人は、読めない（一覧の要求も、送らない）', async () => {
    const { session, read, control } = opened({ availability: { speak: false, listen: false } })
    assert.deepEqual(await read('broadcast'), {
      code: 'not_permitted',
      message: T.notAvailableForThisAccount,
      origin: { code: 'MOGOMOGO_NOT_ALLOWED', id: null },
    })
    assert.equal(T.notAvailableForThisAccount, 'このアカウントではモゴモゴを使えません')
    assert.deepEqual(await read('broadcasters'), { code: 'not_permitted', message: 'この呼び出し元は、この状態を読めません' })
    assert.equal(session.can('start', { broadcast: ME.id }), false)
    assert.equal(session.can('prickEars', { user: 'popo' }), false)
    assert.deepEqual(control.requests, [], '一覧も、聞く要求も、送らない')
  })

  test('ロールの決まりで「話すだけ」（モゴモゴは出来るが、聞けない）なら、自分のモゴモゴは読めて、始められる。モゴモゴ中の人は、読めない（知らせの文は、無い）。聞く操作は、できない', async () => {
    const { session, read, run, control } = opened({ availability: { speak: true, listen: false } })
    assert.equal(/** @type {{ live: boolean }} */ (await read('broadcast')).live, false)
    assert.deepEqual(await read('broadcasters'), { code: 'not_permitted', message: 'この呼び出し元は、この状態を読めません' })
    assert.equal(session.loaded('broadcasters').refusal?.code, 'not_permitted')
    assert.equal(session.can('start', { broadcast: ME.id }), true)
    assert.equal(session.can('prickEars', { user: 'popo' }), false)
    assert.equal(session.refusal('prickEars', { user: 'popo' })?.code, 'not_permitted')
    assert.deepEqual(await run('start', { broadcast: ME.id }), { last: true, value: null })
    assert.deepEqual(control.requests, ['mogomogo/config', 'mogomogo/speak/start', 'i/registry/get-all'], '一覧も、聞く要求も、送らない')
  })
})

describe('モゴモゴ中の人', () => {
  test('一覧は、新しく始めた順。0 人なら、空', async () => {
    assert.deepEqual(idsOf(await opened().read('broadcasters')), ['yuzu', 'popo'])
    assert.deepEqual(await opened({ broadcasting: [] }).read('broadcasters'), [])
  })

  test('聞く → 聞いている → 聞くのをやめる。聞いているかは、その人ごとの、別の形の状態', async () => {
    const { session, run, read, control } = opened()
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
      ['mogomogo/users', 'i/registry/get-all', 'mogomogo/config', 'mogomogo/listen/start', 'mogomogo/users', 'mogomogo/listen/stop'],
      '「もう済んでいる」の断りは、インフラ層へ届かない',
    )
  })

  test('見ているセッションには、だれかが始めた・止めたが、読み直さずに届く。聞いている相手が止めたら、聞くのをやめる', async () => {
    const { session, run, control } = opened()
    session.subscribe(() => {})
    await session.load('broadcasters')
    await run('prickEars', { user: 'popo' })
    control.setBroadcasting('nyanko', true)
    assert.deepEqual(idsOf(session.loaded('broadcasters').value), ['nyanko', 'yuzu', 'popo（聞いている）'])
    control.setBroadcasting('popo', false)
    assert.deepEqual(idsOf(session.loaded('broadcasters').value), ['nyanko', 'yuzu'])
  })

  test('もう止めていた人を聞こうとすると、断り（いまは通らない）。文言は「聞き耳を立てられませんでした」と、わけ', async () => {
    const { run, read, control } = opened()
    await read('broadcasters')
    control.failNext('listen', 'notMogomogoing')
    assert.deepEqual((await run('prickEars', { user: 'yuzu' })).error, {
      code: 'unavailable', message: `${T.failedToPrickEars}\n${T._errors.notMogomogoing}`, origin: { code: 'NOT_MOGOMOGOING', id: null },
    })
    assert.deepEqual(await read('ears', { user: 'yuzu' }), { id: 'yuzu', listening: false })
  })
})

describe('モデレーターが、モゴモゴ中の人のモゴモゴを止める（stopAsModerator）', () => {
  /**
   * @param {ReturnType<typeof opened>['session']} session @param {string} userId @param {boolean} [confirmed] 確かめ済みの印 @returns {Promise<Record<string,
   *   unknown>>} 操作の、最後の成り行き
   */
  const stopped = async (session, userId, confirmed = false) => {
    let last = {}
    for await (const event of session.invoke('stopAsModerator', { user: userId }, { confirmed })) last = event
    return last
  }

  test('モデレーターか管理者は、実行の前に、確かめられる（確かめの窓で問う）。確かめ済みなら、止まって、その人は、モゴモゴ中の人から消える。本物なら送る API は admin/mogomogo/stop', async () => {
    const { session, read, control } = opened({ moderator: true })
    assert.deepEqual(idsOf(await read('broadcasters')), ['yuzu', 'popo'])

    assert.deepEqual((await stopped(session, 'yuzu')).error, { code: 'confirmation_required', message: '実行の前に、確かめが要ります', question: T.stopAsModeratorConfirm })
    assert.deepEqual(control.requests, ['mogomogo/users'], '確かめの前には、送らない')
    assert.equal((await stopped(session, 'yuzu', true)).error, undefined)

    assert.deepEqual(control.requests, ['mogomogo/users', 'admin/mogomogo/stop'])
    assert.deepEqual(idsOf(await read('broadcasters')), ['popo'], '一覧から消える')
  })

  test('モデレーターでも管理者でもない利用者には、許されていない（not_permitted）。インフラ層へは、届かない。ログインしていない呼び出し元も、同じ', async () => {
    const { session, control } = opened({ moderator: false })
    assert.deepEqual(
      [(await stopped(session, 'yuzu')).error, (await stopped(session, 'yuzu', true)).error].map((error) => /** @type {{ code: string }} */ (error).code),
      ['not_permitted', 'not_permitted'],
    )
    assert.deepEqual(control.requests, [])

    const anonymous = opened({ moderator: true }, null)
    assert.equal(/** @type {{ code: string }} */ ((await stopped(anonymous.session, 'yuzu', true)).error).code, 'not_permitted')
    assert.deepEqual(anonymous.control.requests, [])
  })

  test('モゴモゴ中でない人は、指せない（一覧に居ない）。自分が聞いていた相手を止めると、聞くのをやめる（相手が止めたときと、同じ）', async () => {
    const { session, run, read, control } = opened({ moderator: true })
    assert.equal(/** @type {{ code: string }} */ ((await stopped(session, 'nyanko', true)).error).code, 'unresolved_reference')
    assert.equal(control.requests.includes('admin/mogomogo/stop'), false)

    await run('prickEars', { user: 'popo' })
    assert.deepEqual(await read('ears', { user: 'popo' }), { id: 'popo', listening: true })
    assert.equal((await stopped(session, 'popo', true)).error, undefined)
    assert.deepEqual([await read('ears', { user: 'popo' }), await read('listening')], [{ id: 'popo', listening: false }, []])
  })

  test('止められない（サーバーの中の誤り）: ふつうの失敗。その人は、モゴモゴ中のまま', async () => {
    const { session, read, control } = opened({ moderator: true })
    control.failNext('stopAsModerator', 'internal')
    assert.deepEqual((await stopped(session, 'yuzu', true)).error, { code: 'failed', message: T.$internalServerErrorDescription })
    assert.deepEqual(idsOf(await read('broadcasters')), ['yuzu', 'popo'])
  })
})

describe('プラグインとしての記述（plugin.js）', () => {
  describe('基本', () => {
    test('記述は、名前・版・絵・表示名・説明と、新しく足すページの経路。経路は、載せ方の設定のページの経路と、同じ', () => {
      const about = mogomogoPlugin('ja')

      assert.deepEqual(about, { name: 'mogomogo', icon: 'ti ti-microphone', path: '/mogomogo', title: T.mogomogo, description: T.own.about })
      assert.equal(mogomogoSettings('ja').misskeyPlugin.page.path, about.path)
    })
  })
})

describe('同じ宣言を、ほかのアダプターで出す', () => {
  test('マイクの原因の分からない失敗は、ブラウザーのエラー名も出す', async () => {
    const { run, control } = opened()
    control.failNext('start', 'micUnknown', 'AbortError')
    const { error } = await run('start', { broadcast: ME.id })
    assert.equal(error?.message, `${T.failedToStart}\n${T._errors.micUnknown}\nAbortError`)
  })

  test('cli: ヘルプに、入力の機器の選択肢と、どちらか一方だけの組が出る。始める・止める・断りが、終了コードで分かる', async () => {
    const { definition, control } = opened()
    const help = (await runCli(definition, [])).stdout
    assert.match(help, /select-input-device --broadcast <broadcast の id> \[--device <@default\|mic-built-in\|mic-usb\|mic-headset\|mic-loopback>\]/)
    assert.match(help, /どちらか一方だけ実行できるコマンド: stop（モゴモゴ中 について）/)
    assert.deepEqual(await runCli(definition, ['start', '--broadcast', ME.id]), { stdout: '完了しました\n', stderr: '', exitCode: 0 })
    assert.deepEqual(await runCli(definition, ['stop', '--broadcast', ME.id]), { stdout: '完了しました\n', stderr: '', exitCode: 0 })
    control.failNext('start', 'micNotAllowed')
    assert.deepEqual(await runCli(definition, ['start', '--broadcast', ME.id]), {
      stdout: '',
      stderr: `失敗（unavailable）: ${T.failedToStart}\n${T._errors.micNotAllowed}\n`,
      exitCode: 1,
    })
    assert.match((await runCli(definition, ['broadcasters'])).stdout, /^- ゆずはら\n {2}利用者ID: yuzu\n/)
  })

  test('webmcp: 状態と操作が、道具として登録される。モゴモゴ中の人（ほかの利用者が決めた名前と絵）は、信頼できない中身の印つき', async () => {
    const { definition } = opened()
    /** @type {import('msie/adapter/webmcp.js').Tool[]} */
    const tools = []
    const adapter = webmcp({ modelContext: { registerTool: async (tool) => { tools.push(tool) } }, identify: () => ME.id, confirm: () => true })
    await adapter.mount(definition, mogomogoSettings('ja').webmcp)
    assert.deepEqual(
      tools.map(
        (tool) => `${tool.name}${tool.annotations?.readOnlyHint ? '（読む）' : ''}${tool.annotations?.untrustedContentHint ? '（信頼できない中身）' : ''}`,
      ),
      [
        'mogomogo_broadcast（読む）',
        'mogomogo_selectInputDevice',
        'mogomogo_setChannelMode',
        'mogomogo_start',
        'mogomogo_stop',
        'mogomogo_broadcasters（読む）（信頼できない中身）',
        'mogomogo_ears（読む）',
        'mogomogo_playback（読む）',
        'mogomogo_prickEars',
        'mogomogo_foldEars',
        'mogomogo_onAir（読む）',
        'mogomogo_listening（読む）',
        'mogomogo_setEarsVolume',
        'mogomogo_stopAsModerator',
        'mogomogo_reminder（読む）',
        'mogomogo_setReminder',
        'mogomogo_setReminderInterval',
        'mogomogo_foldAllEars',
        'mogomogo_statusNotification（読む）',
        'mogomogo_setStatusNotification',
      ],
    )
    adapter.close()
  })

  test('rest: 状態と操作が経路になり、始める・止める・断りが、状態コードで分かる', async (t) => {
    const { definition, control } = opened()
    const adapter = rest({ port: 0, identify: () => ME.id })
    await adapter.mount(definition)
    t.after(() => adapter.close())
    const url = adapter.url()
    assert.deepEqual(Object.keys((await (await fetch(`${url}/openapi.json`)).json()).paths), [
      '/states/broadcast',
      '/operations/selectInputDevice',
      '/operations/setChannelMode',
      '/operations/start',
      '/operations/stop',
      '/states/broadcasters',
      '/states/ears',
      '/states/playback',
      '/operations/prickEars',
      '/operations/foldEars',
      '/states/onAir',
      '/states/listening',
      '/operations/setEarsVolume',
      '/operations/stopAsModerator',
      '/states/reminder',
      '/operations/setReminder',
      '/operations/setReminderInterval',
      '/operations/foldAllEars',
      '/states/statusNotification',
      '/operations/setStatusNotification',
    ])
    /** @param {string} operation @returns {Promise<[number, string | null]>} 状態コードと、断りの種類 */
    const send = async (operation) => {
      const response = await fetch(`${url}/operations/${operation}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ broadcast: ME.id }),
      })
      return [response.status, response.status === 204 ? null : (await response.json()).error.code]
    }
    assert.deepEqual([await send('start'), await send('start'), await send('stop')], [[204, null], [409, 'already_done'], [204, null]])
    control.failNext('start', 'micNotAllowed')
    assert.deepEqual(await send('start'), [409, 'unavailable'])
  })

  test('cli: モデレーターの「止める」は、--yes を付けなければ、問いの文を出して、実行しない（終了コード 4）。モデレーターでなければ、許されていない', async () => {
    const { definition, control } = opened({ moderator: true })
    assert.match(
      (await runCli(definition, [])).stdout,
      /stop-as-moderator --user <利用者（broadcaster） の id> \[--yes\]\n {4}モゴモゴを止める\n {4}--user: .+\n {4}実行の前に確かめる: このユーザーのモゴモゴを止めますか？/,
    )
    const asked = await runCli(definition, ['stop-as-moderator', '--user', 'yuzu'])
    assert.deepEqual([asked.exitCode, asked.stderr.includes(T.stopAsModeratorConfirm), control.requests.includes('admin/mogomogo/stop')], [4, true, false])
    assert.deepEqual(await runCli(definition, ['stop-as-moderator', '--user', 'yuzu', '--yes']), { stdout: '完了しました\n', stderr: '', exitCode: 0 })
    assert.deepEqual(await runCli(opened().definition, ['stop-as-moderator', '--user', 'yuzu', '--yes']), {
      stdout: '',
      stderr: '失敗（not_permitted）: この呼び出し元は、この操作を実行できません\n',
      exitCode: 1,
    })
  })

  test('cli: 聞いている相手の一覧と、音量を変えるコマンド', async () => {
    const { definition } = opened()
    await runCli(definition, ['prick-ears', '--user', 'popo'])
    assert.deepEqual(await runCli(definition, ['set-ears-volume', '--user', 'popo', '--volume', '0.25']), { stdout: '完了しました\n', stderr: '', exitCode: 0 })
    assert.match((await runCli(definition, ['listening'])).stdout, /^- ぽぽ\n(?: {2}.+\n)* {2}音量: 0\.25\n/)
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
      const { run, read, control } = opened()
      await run('start', { broadcast: ME.id })
      control.end(null, reason)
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
      const { run, read, control } = opened()
      await run('prickEars', { user: 'popo' })
      control.end('popo', reason)
      assert.equal(await bodyOf(read), text)
      assert.equal((await read('endedNotice')).summary, null, '聞き耳の終わりは、知らせの文を読む')
      assert.deepEqual(await read('listening'), [])
    })
  }

  for (const [failure, detail, text] of /** @type {const} */ ([
    ['notMogomogoing', null, T._errors.notMogomogoing],
    ['micUnknown', 'AbortError', `${T._errors.micUnknown}\nAbortError`],
  ])) {
    test(`始め直した相手を聞き直せない（${failure}） → 「ぽぽ: 」と、その失敗の文`, async () => {
      const { run, read, control } = opened()
      await run('prickEars', { user: 'popo' })
      control.end('popo', 'restartFailed', failure, detail)
      assert.equal(await bodyOf(read), `ぽぽ: ${text}`)
    })
  }

  test('聞いている相手が止めた・モデレーターとして止めた相手も、「〈名前〉さんがモゴモゴを終えました」。繋いでいる途中でも出て、聞く操作は、断りにならない', async () => {
    const { session, run, read, control } = opened({ moderator: true, wait: () => new Promise((resolve) => { setTimeout(resolve, 20) }) })
    const listening = run('prickEars', { user: 'popo' })
    // 聞く要求を送ったあと（指す先は、もう決まっていて、繋いでいる途中）に、止まる
    while (!control.requests.includes('mogomogo/listen/start')) await new Promise((resolve) => { setTimeout(resolve, 1) })
    control.setBroadcasting('popo', false)
    assert.equal((await listening).error, undefined)
    assert.equal(await bodyOf(read), T.endedBy.replace('{name}', 'ぽぽ'))
    await run('prickEars', { user: 'yuzu' })
    for await (const _event of session.invoke('stopAsModerator', { user: 'yuzu' }, { confirmed: true })) { /* 読み切る */ }
    assert.equal(await bodyOf(read), T.endedBy.replace('{name}', 'ゆずはら'))
  })

  test('自分で止めた・畳んだ・全部畳んだときは、知らせは無い。聞いていない人が止めても、無い', async () => {
    const { run, read, control } = opened()
    await run('start', { broadcast: ME.id })
    await run('prickEars', { user: 'popo' })
    await run('foldEars', { user: 'popo' })
    await run('prickEars', { user: 'popo' })
    await run('foldAllEars')
    await run('stop', { broadcast: ME.id })
    control.setBroadcasting('yuzu', false)
    control.end(null, 'replaced')
    control.end('popo', 'connectionFailed')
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
    const { run, read, control } = opened()
    await run('start', { broadcast: ME.id })
    await run('prickEars', { user: 'popo' })
    control.setListeners(3)
    assert.deepEqual(await shown(read), [[false, false, 3], [false, false, 1]])
    control.setTrouble(null, { unreachable: true })
    control.setTrouble('popo', { reconnecting: true })
    assert.deepEqual(await shown(read), [[false, true, null], [true, false, null]])
    control.setTrouble(null, { reconnecting: true })
    control.setTrouble('popo', { unreachable: true })
    assert.deepEqual(await shown(read), [[true, false, null], [true, false, null]])
    assert.equal(/** @type {{ listeners: number }} */ (await read('broadcast')).listeners, 3)
    control.setTrouble(null, { reconnecting: false, unreachable: false })
    control.setTrouble('popo', { reconnecting: false, unreachable: false })
    assert.deepEqual(await shown(read), [[false, false, 3], [false, false, 1]])
  })

  test('乱れは、終わると消える（始め直し・聞き直しに、持ち越さない）。配信中でない・聞いていないものには、付かない', async () => {
    const { session, run, read, control } = opened()
    // 画面の面と同じに、見続ける（見続けないと、覚えた面の行が古いまま、次の操作の条件に使われる）
    session.subscribe(() => {})
    control.setTrouble(null, { unreachable: true })
    control.setTrouble('popo', { unreachable: true })
    await run('start', { broadcast: ME.id })
    await run('prickEars', { user: 'popo' })
    assert.deepEqual(await shown(read), [[false, false, 0], [false, false, 1]])
    control.setTrouble(null, { reconnecting: true })
    control.setTrouble('popo', { reconnecting: true })
    await run('stop', { broadcast: ME.id })
    await run('foldEars', { user: 'popo' })
    await run('start', { broadcast: ME.id })
    await run('prickEars', { user: 'popo' })
    assert.deepEqual(await shown(read), [[false, false, 0], [false, false, 1]])
  })
})

describe('Misskey のプラグインとして載せる（偽のホスト）', () => {
  /** @param {import('node:test').TestContext} t @param {FakeOptions} [options] @param {{ id: string, username: string } | null} [user] */
  async function hosted(t, options = {}, user = { id: ME.id, username: ME.username }) {
    const fake = createFakeHost({ origin: 'https://example.invalid', user, token: user === null ? null : 'token' })
    install(fake.host)
    t.after(() => { delete /** @type {Record<string, unknown>} */ (globalThis).msie })
    const infra = createFakeInfra(options)
    await start(mogomogo(infra), mogomogoSettings('ja'))
    /** @param {string} name @param {Record<string, unknown>} input ページの面とは別の、同じ利用者のセッションが、操作を実行する（同じインフラ層に繋いだ、別の定義） */
    const run = async (name, input) => {
      let last = {}
      for await (const event of mogomogo(infra).connect({ kind: 'person', client: null, identity: ME.id }).invoke(name, input)) last = event
      return last
    }
    return { fake, control: infra.control, run }
  }

  /** 待ちの無い偽物でも、読みと通知は、マイクロタスクを挟む */
  const settled = () => new Promise((resolve) => { setTimeout(resolve, 0) })

  test('新しい経路 /mogomogo のページ（題は「モゴモゴ」、絵はマイク）と、そこへ移るナビゲーションの項目を、登録する', async (t) => {
    const { fake } = await hosted(t)
    assert.deepEqual(fake.calls, [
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
    assert.deepEqual(fake.navigations, [{ item: { path: '/mogomogo', title: T.mogomogo, icon: 'ti ti-microphone' }, indicated: false }])
  })

  test('常時表示の通知: 中身は、配信と聞き耳に従う。ボタンは、いま実行できるものだけで、通知のボタンで実行したあとも、済んだ操作のボタンは、残らない', async (t) => {
    const fake = createFakeHost({ origin: 'https://example.invalid', user: { id: ME.id, username: ME.username }, token: 'token' })
    const infra = createFakeInfra({ wait: () => new Promise((resolve) => { setTimeout(resolve, 20) }) })
    /** @type {(string | string[])[][]} 出し続ける通知に渡した、題と、ボタンの列 */
    const given = []
    let act = /** @type {(action: string) => void} */ (() => {})
    misskeyPlugin(fake.host, { follow: fake.follow, notifier: {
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
    const later = () => new Promise((resolve) => { setTimeout(resolve, 100) })
    t.after(() => infra.control.endByServer())

    await later()
    assert.deepEqual(given.at(-1), [])
    await run('start', { broadcast: ME.id })
    await run('prickEars', { user: 'popo' })
    await later()
    assert.deepEqual(given.at(-1), [T.mogomogoing, ['stop', 'foldAllEars']])
    act('stop')
    await later()
    assert.deepEqual(given.at(-1), [T.statusPrickingEarsTitle, ['foldAllEars']])
    act('foldAllEars')
    await later()
    assert.deepEqual(given.at(-1), [])
    assert.deepEqual(infra.control.requests.filter((request) => request.endsWith('/stop')), ['mogomogo/speak/stop', 'mogomogo/listen/stop'])
  })

  test('終わりの知らせは、画面の中の知らせ（トーストと読み上げ）へ、終わるたびに 1 回ずつ渡る。端末の通知（alert）には、しない', async () => {
    const fake = createFakeHost({ origin: 'https://example.invalid', user: { id: ME.id, username: ME.username }, token: 'token' })
    const infra = createFakeInfra()
    /** @type {string[]} */
    const told = []
    /** @type {unknown[]} */
    const alerted = []
    misskeyPlugin(fake.host, { follow: fake.follow, notifier: {
      alert: (notice) => { alerted.push(notice) },
      tell: (text) => { told.push(text) },
      askable: () => false,
      ask: async () => {},
      pin: () => ({ set: () => {} }),
    } }).mount(mogomogo(infra), mogomogoSettings('ja').misskeyPlugin)
    const person = mogomogo(infra).connect({ kind: 'person', client: null, identity: ME.id })
    /** @param {string} name @param {Record<string, unknown>} input */
    const run = async (name, input) => { for await (const _event of person.invoke(name, input)) { /* 読み切る */ } }
    await settled()
    await run('start', { broadcast: ME.id })
    await run('prickEars', { user: 'popo' })
    await settled()
    assert.deepEqual(told, [])
    infra.control.endByServer()
    await settled()
    assert.deepEqual(told, [T.endedBy.replace('{name}', 'ぽぽ'), T.endedSessionLost])
    // 別の状態の変化では、同じ知らせを、もう 1 度出さない
    await run('prickEars', { user: 'yuzu' })
    await settled()
    assert.equal(told.length, 2)
    assert.deepEqual(alerted, [])
  })

  test('項目は、モゴモゴ出来るか、聞ける利用者にだけ、出す（始める操作か、聞く操作が、許されている。サーバーで使えるかは、ホストが、起こす前に決める）', async (t) => {
    /** @param {FakeOptions} options */
    const shown = async (options) => {
      const { fake } = await hosted(t, options)
      await settled()
      return fake.navigationShown('/mogomogo')
    }
    assert.equal(await shown({}), true)
    assert.equal(await shown({ availability: { speak: false, listen: true } }), true, '聞くだけ')
    assert.equal(await shown({ availability: { speak: true, listen: false } }), true, '話すだけ')
    assert.equal(await shown({ availability: { speak: false, listen: false } }), false, 'どちらも出来ない')
  })

  test('項目に、印（点）は、付かない。配信中でも、だれかを聞いていても', async (t) => {
    const { fake, run } = await hosted(t)
    await settled()
    const indicated = () => fake.navigations[0].indicated
    assert.equal(indicated(), false)
    await run('start', { broadcast: ME.id })
    await settled()
    assert.equal(indicated(), false, '配信中')
    await run('prickEars', { user: 'popo' })
    await settled()
    assert.equal(indicated(), false, 'だれかを聞いている')
    assert.equal(fake.navigationShown('/mogomogo'), true)
  })

  test('アバターの印: モゴモゴ中の人と、配信中の自分の id の利用者に、描くものが在ると答える。始めた・止めたが届くと、ホストへ知らせる。印のためだけの読みは、無い', async (t) => {
    const { fake, control, run } = await hosted(t)
    await settled()
    /** @param {string} userId 本家が、その利用者のアバターを描くとき、置く先の要素を作るか */
    const wanted = (userId) => fake.openPlace('avatar', { id: userId }).length
    let changed = 0
    fake.watchPlace('avatar', () => { changed += 1 })
    assert.deepEqual([wanted('yuzu'), wanted('popo'), wanted('nyanko'), wanted(ME.id), wanted('stranger')], [1, 1, 0, 0, 0])

    control.setBroadcasting('nyanko', true)
    await settled()
    assert.deepEqual([wanted('nyanko'), changed], [1, 1], 'だれかが始めた')
    await run('start', { broadcast: ME.id })
    await settled()
    assert.equal(wanted(ME.id), 1, '配信中の自分')
    await run('stop', { broadcast: ME.id })
    control.setBroadcasting('yuzu', false)
    await settled()
    assert.deepEqual([wanted(ME.id), wanted('yuzu'), wanted('popo')], [0, 0, 1])

    // 印のための状態は、利用者の頭の口・管理の利用者のページの口・ウィジェットと、同じ読み（設定から avatarMark と userActions と adminUserActions を除いた組み立てと、送る要求が、同じ）
    const { misskeyPlugin: { avatarMark: _avatarMark, userActions: _userActions, adminUserActions: _adminUserActions, ...without } } = mogomogoSettings('ja')
    const bare = createFakeHost({ origin: 'https://example.invalid', user: { id: ME.id, username: ME.username }, token: 'token' })
    install(bare.host)
    const infra = createFakeInfra()
    await start(mogomogo(infra), { ...mogomogoSettings('ja'), misskeyPlugin: without })
    await settled()
    assert.deepEqual(bare.calls.filter(([name]) => name === 'place'), [])
    // 始めるときに読む設定（mogomogo/config）は、起動の読みでは、ない
    assert.deepEqual(control.requests.filter((name) => name === 'mogomogo/users'), infra.control.requests)
    assert.deepEqual(infra.control.requests, ['mogomogo/users'])
  })

  test('ウィジェット: ホストに、モゴモゴ中の人のウィジェットを 1 つ足す（題は、状態の表示名。絵は、マイク。題の帯の右のリンクは、モゴモゴのページ）。足すための読みは、無い', async (t) => {
    const { fake, control } = await hosted(t)
    await settled()
    assert.deepEqual(fake.calls.filter(([name]) => name === 'widget'), [['widget', 'broadcasters']])
    const [{ mount: _mount, ...data }] = fake.widgets
    assert.deepEqual(data, { name: 'broadcasters', title: 'モゴモゴしているユーザー', icon: 'ti ti-microphone', link: { path: '/mogomogo', title: 'モゴモゴ' } })
    assert.deepEqual(control.requests, ['mogomogo/users'], '起動の 1 つのまま')
  })

  test('タイムラインの見出しのボタン: ホストに、自分のモゴモゴの窓の中身を 1 つ足す（題は、状態の表示名）。配信できなくなると隠し、できるようになると出す', async (t) => {
    const { fake, control } = await hosted(t)
    await settled()
    assert.deepEqual(fake.calls.filter(([name]) => name === 'timelineButton'), [['timelineButton', 'モゴモゴオプション']])
    const [placed] = fake.timelineButtons
    assert.equal(placed.shown, true)
    control.setAvailability({ speak: false, listen: true })
    await settled()
    assert.equal(placed.shown, false)
    control.setAvailability({ speak: true, listen: true })
    await settled()
    assert.equal(placed.shown, true)
  })

  test('アバターの印: 聞く許可が無くなると、開いたままの画面でも消える（始めていた人の分も、後から始めた人の分も）。戻ると、また出る', async (t) => {
    const { fake, control } = await hosted(t)
    await settled()
    const wanted = () => ['yuzu', 'popo', 'nyanko'].map((userId) => fake.openPlace('avatar', { id: userId }).length)
    assert.deepEqual(wanted(), [1, 1, 0])
    control.setAvailability({ speak: true, listen: false })
    await settled()
    assert.deepEqual(wanted(), [0, 0, 0], '許可が無くなった')
    control.setBroadcasting('nyanko', true)
    await settled()
    assert.deepEqual(wanted(), [0, 0, 0], '後から始めた人')
    control.setAvailability({ speak: true, listen: true })
    await settled()
    assert.deepEqual(wanted(), [1, 1, 1], '戻った')
  })

  test('利用者のページの頭と、利用者の小窓: モゴモゴ中の人の所にだけ、描くものが在ると答える（聞いているあいだも）。始めた・止めたが届くと、ホストへ知らせる。そのための読みは、無い', async (t) => {
    const { fake, control, run } = await hosted(t)
    await settled()
    /** @param {'user.header' | 'user.popup'} place @param {string} userId 本家が、その利用者の所を描くとき、置く先の要素を作るか */
    const wanted = (place, userId) => fake.openPlace(place, { id: userId }).length
    const everywhere = (/** @type {string} */ userId) => [wanted('user.header', userId), wanted('user.popup', userId)]
    let changed = 0
    fake.watchPlace('user.header', () => { changed += 1 })
    assert.deepEqual([everywhere('yuzu'), everywhere('popo'), everywhere('nyanko'), everywhere('stranger')], [[1, 1], [1, 1], [0, 0], [0, 0]])
    // 自分のページの頭には、ページへのリンク（自分のモゴモゴを、読めている）。小窓には、出さない
    assert.deepEqual(everywhere(ME.id), [1, 0])

    control.setBroadcasting('nyanko', true)
    await settled()
    assert.deepEqual([everywhere('nyanko'), changed], [[1, 1], 1], 'だれかが始めた')
    await run('prickEars', { user: 'popo' })
    await settled()
    assert.deepEqual(everywhere('popo'), [1, 1], '聞いているあいだは、聞くのをやめる口')
    control.setBroadcasting('popo', false)
    control.setBroadcasting('yuzu', false)
    await settled()
    assert.deepEqual([everywhere('popo'), everywhere('yuzu'), everywhere('nyanko')], [[0, 0], [0, 0], [1, 1]], '止めた人の所には、何も置かない')
    assert.deepEqual(
      control.requests,
      ['mogomogo/users', 'i/registry/get-all', 'mogomogo/config', 'mogomogo/listen/start'],
      '起動の 1 つと、保存されている通知の設定と、聞くための設定と、聞く要求だけ',
    )
  })

  test('利用者のページの頭と、利用者の小窓: ロールの決まりで、聞くだけの人には、口は出て、自分のページへのリンクは出ない。使えない人には、どこにも、何も置かない', async (t) => {
    /** @param {FakeOptions} options @returns {Promise<number[][]>} モゴモゴ中の人（頭・小窓）と、自分（頭・小窓） */
    const placed = async (options) => {
      const { fake } = await hosted(t, options)
      await settled()
      return ['yuzu', ME.id].map((userId) => [fake.openPlace('user.header', { id: userId }).length, fake.openPlace('user.popup', { id: userId }).length])
    }
    assert.deepEqual(await placed({ availability: { speak: false, listen: true } }), [[1, 1], [0, 0]])
    assert.deepEqual(await placed({ availability: { speak: false, listen: false } }), [[0, 0], [0, 0]])
  })

  test('管理の、利用者のページ: モデレーターには、モゴモゴ中の人の所にだけ、描くものが在ると答える。止めた・始めたが届くと、ホストへ知らせる。モデレーターでない利用者には、だれの所にも、何も置かない。そのための読みは、無い', async (t) => {
    const { fake, control } = await hosted(t, { moderator: true })
    await settled()
    /** @param {string} userId 本家が、その利用者の、管理のページを描くとき、置く先の要素を作るか */
    const wanted = (userId) => fake.openPlace('admin.user', { id: userId }).length
    let changed = 0
    fake.watchPlace('admin.user', () => { changed += 1 })
    assert.deepEqual(fake.calls.filter(([name, place]) => name === 'place' && place === 'admin.user').length, 1)
    assert.deepEqual([wanted('yuzu'), wanted('popo'), wanted('nyanko'), wanted('stranger'), wanted(ME.id)], [1, 1, 0, 0, 0])

    control.setBroadcasting('yuzu', false)
    control.setBroadcasting('nyanko', true)
    await settled()
    assert.deepEqual([wanted('yuzu'), wanted('nyanko'), changed > 0], [0, 1, true])
    assert.deepEqual(control.requests, ['mogomogo/users'], '起動の 1 つのまま')

    const ordinary = await hosted(t, { moderator: false })
    await settled()
    assert.deepEqual(['yuzu', 'popo'].map((userId) => ordinary.fake.openPlace('admin.user', { id: userId }).length), [0, 0])
  })

  test('ウィジェットは、聞ける利用者にだけ、出る（聞けない人には、モゴモゴ中の人を、見せない。使えないサーバーでは、ホストが、プラグインを起こさないので、ウィジェットは、足されない）', async (t) => {
    /** @param {FakeOptions} options */
    const shown = async (options) => {
      const { fake } = await hosted(t, options)
      await settled()
      return fake.widgetShown('broadcasters')
    }
    assert.equal(await shown({}), true)
    assert.equal(await shown({ availability: { speak: false, listen: true } }), true, '聞くだけ')
    assert.equal(await shown({ availability: { speak: true, listen: false } }), false, '話すだけ')
    assert.equal(await shown({ availability: { speak: false, listen: false } }), false, 'どちらも出来ない')
  })

  test('続いている配信と、聞いているものを、サーバーが終わらせたら（管理の設定で切られた = MOGOMOGO_DISABLED）、どのページにも残る面は、消える', async (t) => {
    const { fake, control, run } = await hosted(t)
    await settled()
    await run('start', { broadcast: ME.id })
    await run('prickEars', { user: 'popo' })
    await settled()
    assert.equal(fake.persistents[0].shown, true)
    control.endByServer()
    await settled()
    assert.equal(fake.persistents[0].shown, false)
    assert.deepEqual(
      control.requests,
      ['mogomogo/users', 'mogomogo/config', 'mogomogo/speak/start', 'i/registry/get-all', 'mogomogo/listen/start'],
      '止める・やめる要求は、送らない（もう、終わっている）',
    )
  })

  test('ログインしていなければ、印（アバターの印・利用者の頭の口・ウィジェット）のための読みは、しない（ホストは、項目を出さない）', async (t) => {
    const { fake, control } = await hosted(t, {}, null)
    await settled()
    assert.deepEqual(control.requests, [])
    assert.equal(fake.navigations[0].indicated, false)
    assert.deepEqual(fake.persistents, [], 'どのページにも残る面も、足さない')
  })

  test('どのページにも残る面は、自分が配信中か、だれかを聞いているあいだだけ、出させる（ページを開いていなくても）', async (t) => {
    const { fake, control, run } = await hosted(t)
    await settled()
    const shown = () => fake.persistents.map((placed) => placed.shown)
    assert.deepEqual(shown(), [false], '足した面は 1 つ。初めは、消えている')
    await run('start', { broadcast: ME.id })
    await settled()
    assert.deepEqual(shown(), [true], '配信中')
    await run('prickEars', { user: 'popo' })
    await run('stop', { broadcast: ME.id })
    await settled()
    assert.deepEqual(shown(), [true], '配信は止めたが、聞いている')
    control.setBroadcasting('popo', false)
    await settled()
    assert.deepEqual(shown(), [false], '聞いている相手が止めた')
  })
})

describe('ほかのページへ移っても見せる分（配信中の自分のモゴモゴ・聞いている相手・音量）', () => {
  test('配信中の自分のモゴモゴは、配信中のあいだだけ、値を持つ（人数と、モゴモゴのページの場所）。止める操作は、ここで指したものにも効く', async () => {
    const { session, run, read, control } = opened()
    assert.equal(await read('onAir'), null)
    await run('start', { broadcast: ME.id })
    assert.deepEqual(await read('onAir'), {
      id: ME.id,
      avatarUrl: ME.avatarUrl,
      live: true,
      reconnecting: false,
      unreachable: false,
      listeners: 0,
      url: 'https://honisskey.invalid/mogomogo',
    })
    session.subscribe(() => {})
    await session.load('onAir')
    control.setListeners(3)
    assert.equal(/** @type {{ listeners: number }} */ (session.loaded('onAir').value).listeners, 3, '人数の変化は、読み直さずに届く')
    assert.deepEqual(await run('stop', { broadcast: ME.id }), { last: true, value: null })
    assert.equal(session.loaded('onAir').value, null, '止めたら、値が無い')
  })

  test('聞いている相手は、聞き始めた順。繋いでいる途中は、人数が無い。繋がったら、その人を聞いている人数。音量は、初めは 1', async () => {
    const { run, read } = opened()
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
          url: 'https://honisskey.invalid/@popo',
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
          url: 'https://honisskey.invalid/@yuzuhara',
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
    const { session, run, read, control } = opened()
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

  test('見ているセッションには、音量と、聞いている相手の変化が、読み直さずに届く', async () => {
    const { session, run, control } = opened()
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
  /** 保存の置き場（偽のホストの、mogomogo の分）を持つ偽物 @param {unknown} [saved] 初めから保存されている値 */
  const kept = (saved, options = {}) => {
    const host = createFakeHost({ origin: 'https://example.invalid', plugin: 'mogomogo', stored: saved === undefined ? {} : { mogomogo: saved } })
    return { host, ...opened({ storage: host.host.storage, ...options }) }
  }
  const saved = (/** @type {ReturnType<typeof createFakeHost>} */ host) => host.stored.get('mogomogo')
  const range = T.reminderIntervalOutOfRange.replace('{min}', '1').replace('{max}', '1440')
  const settled = () => new Promise((resolve) => { setTimeout(resolve, 0) })

  test('何も保存していなければ、既定（リマインドは有効で 15 分、常時表示は有効）。読みは、2 つの状態で分け合って 1 度。起こしただけでは、読まない', async () => {
    const { host, read, control } = kept()
    assert.deepEqual(host.calls, [])
    assert.deepEqual(await read('reminder'), { id: 'reminder', enabled: true, intervalMinutes: 15 })
    assert.deepEqual(await read('statusNotification'), { id: 'statusNotification', enabled: true, notPermitted: false })
    assert.deepEqual([host.calls, control.requests], [[['readStorage', 'mogomogo']], ['i/registry/get-all']])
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
      const { read } = kept(value)
      const reminder = /** @type {{ enabled: boolean, intervalMinutes: number }} */ (await read('reminder'))
      const status = /** @type {{ enabled: boolean }} */ (await read('statusNotification'))
      assert.deepEqual([reminder.enabled, reminder.intervalMinutes, status.enabled], expected, JSON.stringify(value))
    }
  })

  test('変えると、いまの値に重ねて、丸ごと保存する', async () => {
    const { host, run } = kept({ reminderIntervalMinutes: 30 })
    await run('setReminder', { settings: 'reminder', enabled: false })
    assert.deepEqual(saved(host), { reminder: false, reminderIntervalMinutes: 30, statusNotification: true })
    await run('setStatusNotification', { settings: 'statusNotification', enabled: false })
    assert.deepEqual(saved(host), { reminder: false, reminderIntervalMinutes: 30, statusNotification: false })
  })

  test('間隔は、1〜1440 の整数だけ。ほかは、同じ文で断り、保存しない', async () => {
    const { host, run, read } = kept()
    await read('reminder')
    for (const minutes of [0, 1441, 1.5, Number.NaN]) {
      const { error } = await run('setReminderInterval', { settings: 'reminder', minutes })
      assert.equal(error?.code, 'invalid_input', String(minutes))
      assert.deepEqual(/** @type {any} */ (error).issues.map((/** @type {{ message: string }} */ issue) => issue.message), [range], String(minutes))
    }
    assert.equal(saved(host), undefined)
    await run('setReminderInterval', { settings: 'reminder', minutes: 1440 })
    assert.deepEqual(saved(host), { reminder: true, reminderIntervalMinutes: 1440, statusNotification: true })
  })

  test('リマインドが切のあいだ、間隔は変えられない', async () => {
    const { host, run } = kept({ reminder: false })
    const { error } = await run('setReminderInterval', { settings: 'reminder', minutes: 5 })
    assert.equal(error?.code, 'unavailable')
    assert.deepEqual(saved(host), { reminder: false })
  })

  test('ほかの端末・タブの保存は、読み直さずに届く', async () => {
    const { host, session, control } = kept()
    await session.load('reminder')
    session.subscribe(() => {})
    host.writeStorage('mogomogo', { reminder: false, reminderIntervalMinutes: 20, statusNotification: true })
    await settled()
    assert.deepEqual(session.loaded('reminder').value, { id: 'reminder', enabled: false, intervalMinutes: 20 })
    assert.deepEqual(control.requests, ['i/registry/get-all'])
  })

  test('読めなければ、誤りになり、次に読み直す。保存に失敗したら、値は変わらない', async () => {
    const { host, control, read, run } = kept()
    control.failNext('readSettings', 'network')
    assert.equal(/** @type {{ code: string }} */ (await read('reminder')).code, 'failed')
    assert.deepEqual(await read('reminder'), { id: 'reminder', enabled: true, intervalMinutes: 15 })
    control.failNext('writeSettings', 'rateLimited')
    assert.equal((await run('setReminder', { settings: 'reminder', enabled: false })).error?.code, 'rate_limited')
    assert.equal(saved(host), undefined)
  })

  test('端末の事実: 通知が許可されていなければ notPermitted。通知のボタンに対応しない端末では、常時表示の設定は、値が無い', async () => {
    const limited = opened({ notificationFacts: () => ({ supported: true, limited: true }) })
    assert.deepEqual(await limited.read('statusNotification'), { id: 'statusNotification', enabled: true, notPermitted: true })
    const unsupported = opened({ notificationFacts: () => ({ supported: false, limited: true }) })
    assert.equal(await unsupported.read('statusNotification'), null)
  })

  test('ロールで話せない・聞けない利用者にも、設定は読める（有効かだけを見る）', async () => {
    const { read } = opened({ availability: { speak: false, listen: false } })
    assert.deepEqual(await read('reminder'), { id: 'reminder', enabled: true, intervalMinutes: 15 })
  })

  test('cli: 状態と操作として出る（指す入力は、ほかの操作と同じ）', async () => {
    const { definition } = opened()
    assert.match((await runCli(definition, ['set-reminder-interval', '--settings', 'reminder', '--minutes', '0'])).stderr, new RegExp(range))
    assert.match((await runCli(definition, ['reminder'])).stdout, /お知らせの間隔: 15/)
  })

  test('設定の検索に足す項目は、検索に出す 3 つ（折りたたみ 2 つと、お知らせの間隔）。「有効にする」は、項目にしない', async (t) => {
    const host = createFakeHost({ origin: 'https://example.invalid', user: { id: ME.id, username: 'honi' }, plugin: 'mogomogo' })
    t.after(() => { delete (/** @type {any} */ (globalThis)).msie })
    install(host.host)
    await start(mogomogo(createFakeInfra()), mogomogoSettings('ja'))

    assert.deepEqual(
      host.settingsSurfaces[0].settings.items.map(({ label, parent }) => [label, parent ?? null]),
      [
        ['モゴモゴ中のリマインド', null],
        ['お知らせの間隔', 'reminder'],
        ['モゴモゴ中/聞き耳中', null],
      ],
    )
  })

  test('プラグインとして載せると、設定の面を、ホストの置き場に 1 つ足す。ログインしていなければ、足さない。置き場の口の無いホストでも、起きる', async (t) => {
    for (const [identity, plugin, expected] of /** @type {const} */ ([
      [{ id: ME.id, username: 'honi' }, 'mogomogo', 1],
      [null, 'mogomogo', 0],
      [{ id: ME.id, username: 'honi' }, null, 0],
    ])) {
      const host = createFakeHost({ origin: 'https://example.invalid', user: identity, plugin })
      t.after(() => {
        delete /** @type {any} */ (globalThis).msie
      })
      const entry = install(host.host)
      await start(mogomogo(createFakeInfra()), mogomogoSettings('ja'))
      assert.equal(host.settingsSurfaces.length, expected)
      assert.equal(host.pages.length, 1, String(entry.protocol))
    }
  })
})
