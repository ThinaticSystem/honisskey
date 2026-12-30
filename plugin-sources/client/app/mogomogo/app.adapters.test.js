/**
 * モゴモゴの宣言が、cli・rest・webmcp のアダプターで出ること（インフラ層は本物で、端だけが偽物。world.fixture.js）
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { cli } from 'msie/adapter/cli.js'
import { rest } from 'msie/adapter/rest.js'
import { webmcp } from 'msie/adapter/webmcp.js'
import { T, opened } from './app.fixture.js'
import { mediaError } from './infra/server.fixture.js'
import { mogomogoSettings } from './placement.js'
import { ME } from './world.fixture.js'

/** @param {import('msie/core/app.js').Definition} definition @param {readonly string[]} argv */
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

describe('同じ宣言を、ほかのアダプターで出す', () => {
  test('マイクの原因の分からない失敗は、ブラウザーのエラー名も出す', async () => {
    const { run, control } = await opened()
    control.client.state.failStart = mediaError('unknown', new DOMException('x', 'AbortError'))
    const { error } = await run('start', { broadcast: ME.id })
    assert.equal(error?.message, `${T.failedToStart}\n${T._errors.micUnknown}\nAbortError`)
  })

  test('cli: ヘルプに、入力の機器の選択肢と、どちらか一方だけの組が出る。始める・止める・断りが、終了コードで分かる', async () => {
    const { definition, control } = await opened()
    const help = (await runCli(definition, [])).stdout
    assert.match(help, /select-input-device --broadcast <broadcast の id> \[--device <@default\|mic-built-in\|mic-usb\|mic-headset\|mic-loopback>\]/)
    assert.match(help, /どちらか一方だけ実行できるコマンド: stop（モゴモゴ中 について）/)
    assert.deepEqual(await runCli(definition, ['start', '--broadcast', ME.id]), { stdout: '完了しました\n', stderr: '', exitCode: 0 })
    assert.deepEqual(await runCli(definition, ['stop', '--broadcast', ME.id]), { stdout: '完了しました\n', stderr: '', exitCode: 0 })

    control.client.state.failStart = mediaError('notAllowed')
    assert.deepEqual(await runCli(definition, ['start', '--broadcast', ME.id]), {
      stdout: '',
      stderr: `失敗（unavailable）: ${T.failedToStart}\n${T._errors.micNotAllowed}\n`,
      exitCode: 1,
    })

    assert.match((await runCli(definition, ['broadcasters'])).stdout, /^- ゆずはら\n {2}利用者ID: yuzu\n/)
  })

  test('webmcp: 状態と操作が、道具として登録される。モゴモゴ中の人（ほかの利用者が決めた名前と絵）は、信頼できない中身の印つき', async () => {
    const { definition } = await opened()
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
    const { definition, control } = await opened()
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

    control.client.state.failStart = mediaError('notAllowed')
    assert.deepEqual(await send('start'), [409, 'unavailable'])
  })

  test('cli: モデレーターの「止める」は、--yes を付けなければ、問いの文を出して、実行しない（終了コード 4）。モデレーターでなければ、許されていない', async () => {
    const { definition, control } = await opened({ moderator: true })
    assert.match(
      (await runCli(definition, [])).stdout,
      /stop-as-moderator --user <利用者（broadcaster） の id> \[--yes\]\n {4}モゴモゴを止める\n {4}--user: .+\n {4}実行の前に確かめる: このユーザーのモゴモゴを止めますか？/,
    )

    const asked = await runCli(definition, ['stop-as-moderator', '--user', 'yuzu'])
    assert.deepEqual([asked.exitCode, asked.stderr.includes(T.stopAsModeratorConfirm), control.requests.includes('admin/mogomogo/stop')], [4, true, false])
    assert.deepEqual(await runCli(definition, ['stop-as-moderator', '--user', 'yuzu', '--yes']), { stdout: '完了しました\n', stderr: '', exitCode: 0 })

    assert.deepEqual(await runCli((await opened()).definition, ['stop-as-moderator', '--user', 'yuzu', '--yes']), {
      stdout: '',
      stderr: '失敗（not_permitted）: この呼び出し元は、この操作を実行できません\n',
      exitCode: 1,
    })
  })

  test('cli: 聞いている相手の一覧と、音量を変えるコマンド', async () => {
    const { definition } = await opened()
    await runCli(definition, ['prick-ears', '--user', 'popo'])
    assert.deepEqual(await runCli(definition, ['set-ears-volume', '--user', 'popo', '--volume', '0.25']), { stdout: '完了しました\n', stderr: '', exitCode: 0 })
    assert.match((await runCli(definition, ['listening'])).stdout, /^- ぽぽ\n(?: {2}.+\n)* {2}音量: 0\.25\n/)
  })

  test('cli: 通知の設定が、状態と操作として出る（指す入力は、ほかの操作と同じ）', async () => {
    const { definition } = await opened()
    const range = T.reminderIntervalOutOfRange.replace('{min}', '1').replace('{max}', '1440')
    assert.match((await runCli(definition, ['set-reminder-interval', '--settings', 'reminder', '--minutes', '0'])).stderr, new RegExp(range))
    assert.match((await runCli(definition, ['reminder'])).stdout, /お知らせの間隔: 15/)
  })
})
