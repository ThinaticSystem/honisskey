/**
 * 役割ごとの比べの、話す・聞くと、通知の設定・設定の検索の歩。どちらの側も同じ順。
 * 通話の相手は、同じブラウザーの中の別のページ（tools/honisskey-ref/loopback.mjs）。要求は本物のサーバーへ届き、差し替えるのは SDP だけ。
 * 話す人 S = me、聞く人 L = mod、もう 1 人の配信 = live1（流している間ずっと配信中）。
 */
import { loopBack } from '../../tools/honisskey-ref/loopback.mjs'
import { openAs, recorder, requestLine, scene, settingsPath, settle, sleep, PAGE } from './roles.walk.fixture.js'
import { walkSettings, walkSettingsSearch } from './walk.settings.fixture.js'
import { TEXTS } from './texts.js'

const PLAYER = Object.freeze({ source: 'div._acrylic[role="region"]', ours: 'interactive-ui-surface[place="persistent"]' })
const SETTINGS_DIALOG = Object.freeze({ source: 'div:has(> ._modalBg)', ours: 'dialog[open]' })
const DEFAULT_SETTINGS = Object.freeze({ reminder: true, reminderIntervalMinutes: 15, statusNotification: true })
const T = TEXTS.ja

/** 落ちても、次の歩へ。流せなかった歩は、違いなしに数えない（!failed の場面として残る） */
async function attempt(into, key, work) {
  try {
    await work()
  } catch (error) {
    into.put(`${key}!failed`, { failed: String(error?.message ?? error).split('\n').slice(0, 4).join(' / ').slice(0, 600) })
  }
}

/** @param {import('./roles.scenarios.fixture.js').Env} env */
export async function voice(env) {
  const { server, width } = env
  const into = recorder(env.out, server, `voice-${width}`)
  const key = (/** @type {string} */ name) => `voice-${name}-${width}`
  const { me, live1 } = server.accounts
  const player = PLAYER[server.side]
  const opened = []
  const open = async (role) => {
    const one = await openAs(env.browser, server, role, width, '/mogomogo', { permissions: ['microphone', 'notifications'], prepare: (page) => loopBack(page, server.origin) })
    opened.push(one)
    return one
  }
  const snap = (name, who) => scene(into, who, key(name), { page: PAGE, player })
  const button = (who, name) => who.page.getByRole('button', { name }).filter({ visible: true }).first()
  /** 一覧の、その人の箱（名前と、聞き耳の口の両方を持つ、いちばん内側） */
  const card = (who, name) => who.page.locator(`${PAGE} div`).filter({ hasText: name }).filter({ has: who.page.getByRole('button', { name: /KT|聞き耳/ }) }).last()
  const listen = (who, name) => card(who, name).getByRole('button', { name: /^\s*KT/ }).first().click({ timeout: 10_000 })
  const unlisten = (who, name) => card(who, name).getByRole('button', { name: /畳/ }).first().click({ timeout: 10_000 })
  const start = async (who) => {
    await button(who, 'モゴモゴする').click({ timeout: 15_000 })
    await button(who, 'モゴモゴをやめる').waitFor({ timeout: 25_000 })
    await sleep(3_000)
  }
  /** 誤りや終わりの窓が出ていたら、控えた後で閉じる（ページの「ヒントとコツ」の「わかった」は押さない） */
  const dismiss = async (who) => {
    const ok = who.page.locator(SETTINGS_DIALOG[server.side]).getByRole('button', { name: /^\s*(OK|わかった)\s*$/ }).filter({ visible: true }).last()
    if (await ok.count() > 0) await ok.click({ timeout: 3_000 }).catch(() => {})
  }
  await server.stopAll()
  try {
    const S = await open('me')
    const L = await open('mod')
    await attempt(into, key('open'), async () => { await snap('open-S', S); await snap('open-L', L) })
    await attempt(into, key('start'), async () => {
      await start(S)
      await snap('start-S', S)
      await snap('start-L', L)
    })
    await attempt(into, key('device'), async () => {
      await button(S, /^\s*入力デバイス/).click({ timeout: 8_000 })
      await sleep(1_200)
      await snap('device-open-S', S)
      await S.page.getByText('Fake Audio Input 2', { exact: true }).filter({ visible: true }).first().click({ timeout: 8_000 })
      await sleep(2_500)
      await snap('device-changed-S', S)
    })
    await attempt(into, key('channel'), async () => {
      await S.page.getByText('R', { exact: true }).filter({ visible: true }).first().click({ timeout: 8_000 })
      await sleep(2_000)
      await snap('channel-S', S)
    })
    await attempt(into, key('listen-one'), async () => {
      await listen(L, me.name)
      await sleep(5_000)
      await snap('listen-one-L', L)
      await snap('listen-one-S', S)
    })
    await attempt(into, key('listen-two'), async () => {
      await listen(L, live1.name)
      await sleep(5_000)
      await snap('listen-two-L', L)
    })
    await attempt(into, key('volume'), async () => {
      await L.page.locator(`${player} input[type="range"]`).first().fill('0.3', { timeout: 8_000 })
      await sleep(1_200)
      await snap('volume-L', L)
    })
    await attempt(into, key('speak-and-listen'), async () => {
      await listen(S, live1.name)
      await sleep(5_000)
      await snap('speak-and-listen-S', S)
    })
    await attempt(into, key('move'), async () => {
      // 元は相対の URL、こちらはサーバーの origin の付いた URL。どちらも画面の中で移る（移った先でも面が続くことを控える）
      await S.page.evaluate(() => { window.__iuSameDocument = true })
      await S.page.locator(`${PAGE} a[href$="/@${live1.username}"]`).filter({ visible: true }).first().click({ timeout: 8_000 })
      await sleep(3_000)
      await scene(into, S, key('move-away-S'), { player }, { body: [`同じ文書のまま: ${await S.page.evaluate(() => window.__iuSameDocument === true)}`, `行き先: ${new URL(S.page.url()).pathname.replace(live1.username, '〔live1〕')}`] })
      await S.page.goBack()
      await sleep(2_000)
      await snap('move-back-S', S)
    })
    await attempt(into, key('unlisten'), async () => {
      await unlisten(S, live1.name)
      await unlisten(L, live1.name)
      await sleep(2_500)
      await snap('unlisten-L', L)
      await snap('unlisten-S', S)
    })
    await attempt(into, key('stop'), async () => {
      await button(S, 'モゴモゴをやめる').click({ timeout: 8_000 })
      await sleep(4_000)
      await snap('stop-S', S)
      await snap('stop-L', L)
      await dismiss(L)
    })
    await attempt(into, key('restart'), async () => {
      await start(S)
      await listen(L, me.name)
      await sleep(5_000)
      await snap('restart-S', S)
      await snap('restart-L', L)
    })
    await attempt(into, key('moderated'), async () => {
      const stopped = await server.tryApi('admin', 'admin/mogomogo/stop', { userId: me.id })
      await sleep(5_000)
      await scene(into, S, key('moderated-S'), { page: PAGE, player }, { heard: [`${stopped.status} ${stopped.code}`] })
      await snap('moderated-L', L)
      await dismiss(S)
      await dismiss(L)
    })
    await attempt(into, key('replaced'), async () => {
      await sleep(1_000)
      await start(S)
      await listen(L, me.name)
      await sleep(5_000)
      const second = await open('me')
      await start(second)
      // 前のタブは、次の合図（40〜60 秒ごと）で、ほかで始めたことを知る
      await button(S, 'モゴモゴする').waitFor({ timeout: 75_000 })
      await sleep(3_000)
      await snap('replaced-first-S', S)
      await snap('replaced-second-S', second)
      await snap('replaced-L', L)
      await dismiss(S)
      // 閉じる（pagehide の beacon）
      second.log.requests.splice(0)
      await second.page.goto('about:blank')
      await sleep(5_000)
      into.put(key('close-second'), { requests: second.log.requests.splice(0).map((sent) => requestLine({ ...sent, status: null, response: '' })) })
      await snap('closed-L', L)
    })
  } finally {
    for (const one of opened) await one.context.close()
    await server.stopAll()
  }
}

/** @param {import('./roles.scenarios.fixture.js').Env} env 通知の設定（値を変えて、読み直した後も）と、設定の検索 */
export async function prefs(env) {
  const { server, width } = env
  const into = recorder(env.out, server, `prefs-${width}`)
  const key = (/** @type {string} */ name) => `prefs-${name}-${width}`
  const ours = server.side === 'ours'
  const write = (value) => (ours ? server.api('me', 'i/plugin-settings/update', { name: 'mogomogo', value }) : server.api('me', 'i/update', { mogomogoNotificationSettings: value }))
  const found = await server.api('me', 'i')
  const before = (ours ? found.pluginSettings?.mogomogo : found.mogomogoNotificationSettings) ?? DEFAULT_SETTINGS
  const permissions = ['notifications']
  const channelsAsRegions = (walked) => Object.fromEntries(Object.entries(walked.channels).map(([name, lines]) => [name, { found: true, controls: [], text: lines, marks: [] }]))
  await write(DEFAULT_SETTINGS)
  try {
    await attempt(into, key('settings'), async () => {
      const one = await openAs(env.browser, server, 'me', width, settingsPath(server.side), { permissions })
      try {
        const side = {
          dialog: SETTINGS_DIALOG[server.side],
          settings: {
            folder: (page, label) => page.getByRole('group').filter({ has: page.locator('button[data-testid="folder-header"], button.mk-folder-header', { hasText: label }) }).last(),
            saved: async () => one.log.requests.filter((sent) => /i\/update|plugin-settings/.test(sent.endpoint)).map(requestLine),
          },
        }
        const walked = await walkSettings(one.page, side)
        into.put(key('walk'), { regions: channelsAsRegions(walked), errors: one.log.errors.splice(0), http: one.log.http.splice(0) })
        await one.page.reload()
        await settle(one.page)
        const folders = []
        for (const label of [T.reminder, T.statusNotification]) {
          const folder = side.settings.folder(one.page, label)
          await folder.locator('button[data-testid="folder-header"], button.mk-folder-header').first().click({ timeout: 20_000 })
          await sleep(900)
          const values = await folder.locator('input[type="number"]:visible').evaluateAll((inputs) => inputs.map((input) => input.value))
          const switches = await folder.getByRole('switch').or(folder.getByRole('checkbox')).evaluateAll((inputs) => inputs.map((input) => String(input.getAttribute('aria-checked') ?? input.checked)))
          folders.push(`${label}: 値=${values.join(',')} 入切=${switches.join(',')}`)
        }
        const saved = await server.api('me', 'i')
        into.put(key('reload'), { heard: [...folders, `保存された値: ${JSON.stringify(ours ? saved.pluginSettings?.mogomogo : saved.mogomogoNotificationSettings)}`], errors: one.log.errors.splice(0), http: one.log.http.splice(0) })
      } finally {
        await one.context.close()
      }
    })
    await attempt(into, key('search'), async () => {
      const one = await openAs(env.browser, server, 'me', width, '/settings', { permissions })
      try {
        const walked = await walkSettingsSearch(one.page)
        into.put(key('search'), { regions: channelsAsRegions(walked), errors: one.log.errors.splice(0), http: one.log.http.splice(0) })
        await one.page.screenshot({ path: `${into.shots}/${key('search')}.png` })
      } finally {
        await one.context.close()
      }
    })
  } finally {
    await write(before)
  }
}
