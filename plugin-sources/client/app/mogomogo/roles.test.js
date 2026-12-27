/**
 * モゴモゴ: 役割ごとに、本物のサーバーにつないだ版（run/k4）と元（honisskey-ref）を、同じ歩で動かして控える。
 * MOGOMOGO_ROLES=1 のときだけ通信する。流し方は roles.report.js の頭。
 *   MOGOMOGO_ROLES_SIDE   source | ours
 *   MOGOMOGO_ROLES_GROUP  viewers | moves | stop | admin | history | voice | prefs（カンマで複数）。api はブラウザーを使わない
 *   MOGOMOGO_ROLES_OUT    控えを書くディレクトリ
 *   MOGOMOGO_ROLES_WIDTHS 省くと 390,1280
 */
import { test } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const enabled = process.env.MOGOMOGO_ROLES === '1'
const side = /** @type {'source' | 'ours'} */ (process.env.MOGOMOGO_ROLES_SIDE ?? 'source')
const groups = (process.env.MOGOMOGO_ROLES_GROUP ?? 'viewers,moves,stop,admin,history').split(',')

test(`モゴモゴの役割ごとの控え（${side}: ${groups.join(',')}）`, { skip: enabled ? false : 'MOGOMOGO_ROLES=1 のときだけ、本物のサーバーへ通信する', timeout: 590_000 }, async (t) => {
  const out = process.env.MOGOMOGO_ROLES_OUT
  if (out === undefined) throw new Error('MOGOMOGO_ROLES_OUT が要る')
  const { chromium } = await import('playwright-core')
  const { chromiumExecutablePath } = await import(new URL('../../test-browser/harness.js', import.meta.url).href)
  const { openSide } = await import('./roles.sides.fixture.js')
  const { verifiedKey } = await import('./roles.walk.fixture.js')
  const scenarios = await import('./roles.scenarios.fixture.js')

  if (groups.join(',') === 'api') {
    const { api } = await import('./roles.api.fixture.js')
    const { recorder } = await import('./roles.walk.fixture.js')
    const server = await openSide(side)
    t.after(() => server.close())
    await api(server, recorder(out, server, 'api'))
    return
  }

  const xdg = mkdtempSync(join(tmpdir(), 'msie-roles-'))
  t.after(() => rmSync(xdg, { recursive: true, force: true }))
  const server = await openSide(side)
  t.after(() => server.close())
  const browser = await chromium.launch({
    executablePath: chromiumExecutablePath(),
    args: [`--ignore-certificate-errors-spki-list=${await verifiedKey(server.origin)}`, '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns', '--host-resolver-rules=MAP stun.cloudflare.com ~NOTFOUND'],
    env: { ...process.env, XDG_CONFIG_HOME: xdg, XDG_CACHE_HOME: xdg },
  })
  t.after(() => browser.close())
  const widths = (process.env.MOGOMOGO_ROLES_WIDTHS ?? '390,1280').split(',').map(Number)
  for (const group of groups) {
    for (const width of widths) await scenarios.run(group, { browser, server, width, out })
  }
})
