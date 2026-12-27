/**
 * 役割ごとの比べの場面。どちらの側も同じ順。場面の名前は「組-役-場面-幅」。
 * 1 つの場面が落ちても、残りは流し、落ちたことを控える。
 */
import { prefs, voice } from './roles.voice.fixture.js'
import { ADMIN_MODERATION, addToMenu, bodyText, HEADER_PLACES, links, managementPath, navigation, openAs, openWidgets, PAGE, placeWidget, popups, recorder, region, scene, settingsPath, settle, sleep, userMenu, userPopup, widgetPanel } from './roles.walk.fixture.js'

/**
 * @typedef {{ browser: import('playwright-core').Browser, server: import('./roles.sides.fixture.js').Server, width: number, out: string }} Env
 */

/** 役。self は、ふつうの人（me）が API で配信中。guest はログインなし */
const ROLES = /** @type {const} */ ([
  ['guest', null], ['me', 'me'], ['self', 'me'], ['mod', 'mod'], ['admin', 'admin'], ['listen', 'listen'], ['none', 'none'], ['speak', 'speak'],
])

/** 落ちても、次の場面へ */
async function attempt(into, key, work) {
  try {
    await work()
  } catch (error) {
    into.put(`${key}!failed`, { failed: String(error?.message ?? error).slice(0, 600) })
  }
}

/** ページを開いて、1 つの仕事をして、閉じる */
async function visit(env, role, path, work) {
  const opened = await openAs(env.browser, env.server, role, env.width, path)
  try {
    await work(opened)
  } finally {
    await opened.context.close()
  }
}

/** 条件が成り立つまで待つ。かかった秒。成り立たなければ null */
async function waitFor(check, withinMs) {
  const from = Date.now()
  while (Date.now() - from < withinMs) {
    if (await check()) return Math.round((Date.now() - from) / 100) / 10
    await sleep(500)
  }
  return null
}

/** @param {Env} env 役ごとに、場所を歩く */
async function viewers(env, into) {
  const { server, width } = env
  const only = process.env.MOGOMOGO_ROLES_ONLY?.split(',')
  for (const [label, role] of ROLES) {
    if (only !== undefined && !only.includes(label)) continue
    await server.stopAll()
    await server.start('live1')
    await server.start('live2')
    if (label === 'self') await server.start('me')
    const key = (/** @type {string} */ name) => `viewers-${label}-${name}-${width}`
    const live = server.accounts.live1.username
    await attempt(into, key('page'), () => visit(env, role, '/mogomogo', async (opened) => {
      await sleep(1_000)
      await scene(into, opened, key('page'), { page: PAGE }, { body: await bodyText(opened.page) })
      await navigation(into, opened, key('nav'), width)
      // 利用者がメニューに足した形
      if (role !== null && width > 500 && ['me', 'none', 'listen'].includes(label)) {
        await addToMenu(opened.page, server.side)
        await scene(into, opened, key('nav-added'), { page: PAGE }, { mogomogo: (await links(opened.page)).filter((link) => link.href === '/mogomogo') })
      }
    }))
    await attempt(into, key('header'), () => visit(env, role, `/@${live}`, async (opened) => {
      await sleep(1_500)
      await scene(into, opened, key('header'), HEADER_PLACES)
      if (role !== null) await userMenu(into, opened, key('header-menu'))
    }))
    await attempt(into, key('popup'), () => visit(env, role, `/@${live}/raw`, async (opened) => {
      await sleep(800)
      await userPopup(into, opened, key('popup'), live)
    }))
    if (label === 'me' || label === 'self') {
      await attempt(into, key('own'), () => visit(env, role, `/@${server.accounts.me.username}`, async (opened) => {
        await sleep(1_500)
        await scene(into, opened, key('own'), HEADER_PLACES)
      }))
    }
    if (label === 'me') {
      await attempt(into, key('idle'), () => visit(env, role, `/@${server.accounts.third.username}`, async (opened) => {
        await sleep(1_500)
        await scene(into, opened, key('idle'), HEADER_PLACES)
      }))
    }
    if (role === null) continue
    await attempt(into, key('widget'), () => visit(env, role, '/', async (opened) => {
      await placeWidget(opened.page, server.side)
      await openWidgets(opened.page, width)
      await sleep(1_200)
      await scene(into, opened, key('widget'), { widget: widgetPanel(server.side) })
    }))
    await attempt(into, key('settings'), () => visit(env, role, settingsPath(server.side), async (opened) => {
      await sleep(800)
      await scene(into, opened, key('settings'), { page: PAGE })
    }))
    if (label === 'mod' || label === 'admin') {
      await attempt(into, key('admin-user'), () => visit(env, role, `/admin/user/${server.accounts.live1.id}`, async (opened) => {
        await opened.page.getByText('パスワードをリセット').first().waitFor({ timeout: 30_000 }).catch(() => {})
        await sleep(1_500)
        await opened.page.locator(ADMIN_MODERATION).first().scrollIntoViewIfNeeded().catch(() => {})
        await scene(into, opened, key('admin-user'), { moderation: ADMIN_MODERATION })
      }))
    }
  }
  await server.stopAll()
}

/** @param {Env} env 開いたまま、だれかが始める・やめる・聞く */
async function moves(env, into) {
  const { server, width } = env
  const key = (/** @type {string} */ name) => `moves-${name}-${width}`
  const { third: live1, speak: live2 } = server.accounts
  await server.stopAll()
  const viewer = await openAs(env.browser, server, 'me', width, '/mogomogo')
  const shows = (/** @type {string} */ name) => async () => (await region(viewer.page, PAGE)).text.some((line) => line.includes(name))
  try {
    await attempt(into, key('list'), async () => {
      await scene(into, viewer, key('list-empty'), { page: PAGE })
      await server.start('third')
      await scene(into, viewer, key('list-started'), { page: PAGE }, { seconds: await waitFor(shows(live1.name), 70_000) })
      await server.start('speak')
      await waitFor(shows(live2.name), 70_000)
      const heard = [await server.listen('admin', 'third'), await server.listen('mod', 'third')]
      await sleep(3_000)
      await scene(into, viewer, key('list-listened'), { page: PAGE }, { heard })
      await server.stop('third')
      await scene(into, viewer, key('list-stopped'), { page: PAGE }, { seconds: await waitFor(async () => !(await shows(live1.name)()), 70_000) })
      await server.stop('speak')
      await scene(into, viewer, key('list-none'), { page: PAGE }, { seconds: await waitFor(async () => !(await shows(live2.name)()), 70_000) })
    })
    // 自分が（API で）配信中の画面を開いたまま、聞く人が増える・自分がやめる
    await attempt(into, key('own'), async () => {
      await server.start('me')
      await visit(env, 'me', '/mogomogo', async (own) => {
        await sleep(1_500)
        await scene(into, own, key('own-live'), { page: PAGE }, { body: await bodyText(own.page) })
        const heard = [await server.listen('third', 'me'), await server.listen('mod', 'me'), await server.listen('admin', 'me')]
        await sleep(5_000)
        await scene(into, own, key('own-listened'), { page: PAGE }, { heard, body: await bodyText(own.page) })
        await server.stop('me')
        await sleep(4_000)
        await scene(into, own, key('own-stopped'), { page: PAGE }, { body: await bodyText(own.page) })
      })
    })
  } finally {
    await viewer.context.close()
  }
  // 利用者の頭とウィジェットを開いたまま、始める・やめる
  await server.stopAll()
  await attempt(into, key('header'), () => visit(env, 'me', `/@${live1.username}`, async (opened) => {
    await sleep(1_500)
    const button = async () => (await region(opened.page, HEADER_PLACES.actions)).controls.some((control) => control.includes('聞き耳'))
    await scene(into, opened, key('header-before'), HEADER_PLACES)
    await server.start('third')
    await scene(into, opened, key('header-started'), HEADER_PLACES, { seconds: await waitFor(button, 70_000) })
    await server.stop('third')
    await scene(into, opened, key('header-stopped'), HEADER_PLACES, { seconds: await waitFor(async () => !(await button()), 70_000) })
  }))
  await attempt(into, key('widget'), () => visit(env, 'me', '/', async (opened) => {
    await placeWidget(opened.page, server.side)
    await openWidgets(opened.page, width)
    const panel = widgetPanel(server.side)
    const has = async () => (await region(opened.page, panel)).text.some((line) => line.includes(live1.name))
    await scene(into, opened, key('widget-before'), { widget: panel })
    await server.start('third')
    await scene(into, opened, key('widget-started'), { widget: panel }, { seconds: await waitFor(has, 70_000) })
    await server.stop('third')
    await scene(into, opened, key('widget-stopped'), { widget: panel }, { seconds: await waitFor(async () => !(await has()), 70_000) })
  }))
  await server.stopAll()
  into.put(key('end'), { users: (await server.api('me', 'mogomogo/users')).length })
}

/** @param {Env} env モデレーターが、管理の利用者のページから止める。本人の画面・ほかの人の一覧・記録 */
async function stop(env, into) {
  const { server, width } = env
  const key = (/** @type {string} */ name) => `stop-${name}-${width}`
  const { me } = server.accounts
  await server.stopAll()
  await server.start('me')
  const viewer = await openAs(env.browser, server, 'third', width, '/mogomogo')
  const own = await openAs(env.browser, server, 'me', width, '/mogomogo')
  const moderator = await openAs(env.browser, server, 'mod', width, `/admin/user/${me.id}`)
  try {
    await attempt(into, key('confirm'), async () => {
      const box = moderator.page.locator(ADMIN_MODERATION)
      await box.getByText('パスワードをリセット').waitFor({ timeout: 30_000 })
      await sleep(1_500)
      await scene(into, moderator, key('before'), { moderation: ADMIN_MODERATION })
      await scene(into, viewer, key('viewer-before'), { page: PAGE })
      await scene(into, own, key('own-before'), { page: PAGE }, { body: await bodyText(own.page) })
      const button = box.locator('button').filter({ hasText: 'モゴモゴを止める' })
      await button.scrollIntoViewIfNeeded()
      await button.click()
      await sleep(1_500)
      await scene(into, moderator, key('dialog'), { moderation: ADMIN_MODERATION })
      await moderator.page.locator('button').filter({ hasText: /^\s*OK\s*$/ }).filter({ visible: true }).last().click()
      await sleep(2_500)
      await scene(into, own, key('own-after'), { page: PAGE }, { body: await bodyText(own.page) })
      await scene(into, moderator, key('after'), { moderation: ADMIN_MODERATION })
      const left = (await server.api('third', 'mogomogo/users')).map((/** @type {any} */ entry) => entry.user?.username ?? entry.username ?? entry.userId ?? entry.id)
      const seconds = await waitFor(async () => !(await region(viewer.page, PAGE)).text.some((line) => line.includes(me.name)), 70_000)
      await scene(into, viewer, key('viewer-after'), { page: PAGE }, { seconds, usersAfter: left })
    })
  } finally {
    for (const opened of [viewer, own, moderator]) await opened.context.close()
  }
  await attempt(into, key('modlog'), () => visit(env, 'admin', '/admin/modlog', async (opened) => {
    await sleep(2_000)
    await scene(into, opened, key('modlog'), { page: PAGE })
    const entry = opened.page.locator('._pageContainer [data-testid="folder-header"]').first()
    if (await entry.count() > 0) {
      await entry.click()
      await sleep(1_000)
      await scene(into, opened, key('modlog-open'), { page: PAGE })
    }
  }))
  await server.stopAll()
}

/** 管理の画面（切る前）: 有効・無効の口、ロールの決まり */
async function adminScreens(env, into) {
  const { server, width } = env
  const key = (/** @type {string} */ name) => `admin-${name}-${width}`
  // 本家の画面の、モゴモゴに触れているほかの所: アプリの権限の一覧・実績
  await attempt(into, key('permissions'), () => visit(env, 'me', '/miauth/00000000-0000-4000-8000-000000000000?name=compare&permission=read:mogomogo,write:mogomogo,write:admin:mogomogo', async (opened) => {
    await sleep(1_500)
    await scene(into, opened, key('permissions'), { page: 'body' })
  }))
  await attempt(into, key('achievements'), () => visit(env, 'me', '/my/achievements', async (opened) => {
    await sleep(2_000)
    await scene(into, opened, key('achievements'), { page: PAGE }, { count: await opened.page.locator('._pageContainer ._panel').count() })
  }))
  await attempt(into, key('management'), () => visit(env, 'admin', managementPath(server.side), async (opened) => {
    // 元は「全般」の中の折りたたみ、こちらは「プラグイン」の行。開くだけで、保存はしない
    const root = server.side === 'source' ? opened.page.locator('[role="group"]:has([data-testid="folder-header"] i.ti-microphone)').first() : opened.page.locator('[data-plugin="mogomogo"]')
    await root.waitFor({ timeout: 20_000 })
    await scene(into, opened, key('management-closed'), { page: PAGE })
    await (server.side === 'source' ? root.locator('[data-testid="folder-header"]').first() : root.getByRole('button').first()).click()
    await sleep(1_500)
    await root.scrollIntoViewIfNeeded()
    await scene(into, opened, key('management'), { folder: server.side === 'source' ? '[role="group"]:has([data-testid="folder-header"] i.ti-microphone)' : '[data-plugin="mogomogo"]' })
  }))
  await attempt(into, key('policies'), () => visit(env, 'admin', '/admin/roles', async (opened) => {
    await sleep(1_500)
    const base = opened.page.locator('._pageContainer [data-testid="folder-header"]').filter({ hasText: 'ベースロール' }).first()
    if (await base.count() > 0) await base.click()
    await sleep(1_500)
    const found = opened.page.locator('._pageContainer [data-testid="folder-header"]').filter({ hasText: /モゴモゴ|聞き耳/ })
    const titles = await found.allInnerTexts()
    for (let index = 0; index < await found.count(); index += 1) {
      await found.nth(index).click()
      await sleep(700)
    }
    if (titles.length > 0) await found.first().evaluate((element) => element.scrollIntoView({ block: 'start' }))
    const folders = await opened.page.locator('[role="group"]:has(> [data-testid="folder-header"])').filter({ hasText: /モゴモゴ|聞き耳/ }).allInnerTexts().catch(() => [])
    await scene(into, opened, key('policies'), { page: PAGE }, { titles, folders: folders.map((text) => text.slice(0, 500)) })
  }))
}

/** @param {Env} env 管理の画面を見る。切る・取り消す・戻すは、触れる版では行わない（別の回で通っている） */
async function admin(env, into) {
  await env.server.stopAll()
  await adminScreens(env, into)
}

/** @param {Env} env 再読み込み・別のタブ・戻る・進む */
async function history(env, into) {
  const { server, width } = env
  const key = (/** @type {string} */ name) => `history-${name}-${width}`
  await server.stopAll()
  await server.start('third')
  const opened = await openAs(env.browser, server, 'me', width, `/@${server.accounts.me.username}`)
  const { page } = opened
  const state = async (/** @type {string} */ name) => {
    await sleep(2_000)
    await scene(into, opened, key(name), { page: PAGE })
  }
  try {
    await attempt(into, key('walk'), async () => {
      // クライアントの中で移る（頭の「モゴモゴ」のリンク）
      await page.locator('a[href="/mogomogo"]').filter({ visible: true }).first().click()
      await state('arrived')
      await server.start('speak')
      await page.goBack()
      await sleep(1_500)
      await server.stop('third')
      await page.goForward()
      await state('forward')
      await page.goBack()
      await state('back')
      await page.goForward()
      await page.reload()
      await settle(page)
      await state('reload')
      const second = await opened.context.newPage()
      const log = { errors: [], http: [], requests: [] }
      second.on('pageerror', (error) => log.errors.push(error.message.slice(0, 300)))
      await second.goto(`${server.origin}/mogomogo`)
      await settle(second)
      await server.start('third')
      await sleep(4_000)
      await scene(into, { page: second, log }, key('second-tab'), { page: PAGE })
      await page.bringToFront()
      await scene(into, opened, key('first-tab'), { page: PAGE })
      into.put(key('popups'), { popups: await popups(page) })
    })
  } finally {
    await opened.context.close()
    await server.stopAll()
  }
}

const GROUPS = { viewers, moves, stop, admin, history, voice, prefs }

/** @param {string} group @param {Env} env */
export async function run(group, env) {
  const work = GROUPS[/** @type {keyof typeof GROUPS} */ (group)]
  if (work === undefined) throw new Error(`知らない組: ${group}`)
  // voice・prefs は、自分で控えの file を開く
  if (group === 'voice' || group === 'prefs') return work(env)
  await work(env, recorder(env.out, env.server, `${group}-${env.width}${process.env.MOGOMOGO_ROLES_ONLY === undefined ? '' : `-${process.env.MOGOMOGO_ROLES_ONLY.replaceAll(',', '+')}`}`))
}
