// notification-settings.js: 通知の設定の読みと保存。偽のサーバーに繋いだ session.js ごしに確かめる
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { apiError, opened, rejectsWith } from './opened.fixture.js'
import { fakeScope } from './server.fixture.js'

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
