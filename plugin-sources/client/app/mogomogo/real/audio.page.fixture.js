/**
 * 本物のインフラ層（transport.js と、通話のライブラリ mogomogo/client）で、モゴモゴの画面を、偽のホストに載せるページ（real.audio.browser.test.js が束ねて配る）。
 * pageOptions: token（サーバーが利用者を見分ける）、user（ホストの利用者）、path（開く経路）。globalThis.honiplug に、セッションと、ホストが呼ばれた控えを置く
 */
// @ts-expect-error 通話のライブラリは木に無い。束ねる時に、置き場所へ向ける（alias）
import * as client from 'mogomogo/client'
import { start } from '../../../core/index.js'
import { install } from '../../../host/misskey.js'
import { createFakeHost } from '../../../host/misskey.fixture.js'
import { mogomogo, mogomogoSettings } from '../app.js'
import { createRealInfra } from './session.js'
import { hostStandIn } from './host.fixture.js'

const { token, user, path = '/mogomogo' } = Reflect.get(globalThis, 'pageOptions')
const fake = createFakeHost({ origin: location.origin, user, token, language: 'ja-JP', plugin: 'mogomogo' })

const started = (async () => {
  Object.assign(fake.host, (await hostStandIn({ origin: location.origin, token })).ports)
  install(fake.host)
  const infra = await createRealInfra(/** @type {any} */ (fake.host), { language: () => 'ja', client })
  /** 本家が、置き場所に利用者を出す（利用者のページの頭・小窓・アバター）。描くものが後から出る時は、知らせで描き直す。外す関数を返す */
  const place = (/** @type {'avatar' | 'user.header' | 'user.popup' | 'admin.user'} */ name, /** @type {{ id: string }} */ pointed) => {
    const box = document.createElement('div')
    box.id = `place-${name.replace('.', '-')}`
    document.querySelector('header')?.append(box)
    /** @type {(() => void)[]} */
    let removers = []
    const draw = () => {
      if (removers.length > 0) return
      removers = fake.openPlace(name, pointed).map((mount) => {
        const container = document.createElement('div')
        box.append(container)
        return mount(container)
      })
    }
    fake.watchPlace(name, draw)
    draw()
  }
  Reflect.set(globalThis, 'honiplug', { session: infra.session, calls: () => fake.calls, place })
  await start(mogomogo(infra), mogomogoSettings(infra.language()))
  if (document.body === null) await new Promise((resolve) => { document.addEventListener('DOMContentLoaded', resolve, { once: true }) })
  const corner = document.createElement('div')
  corner.id = 'persistent'
  corner.style.cssText = 'position: fixed; z-index: 1000; right: 16px; bottom: 16px; display: flex; flex-direction: column; max-inline-size: calc(100vw - 32px); max-block-size: calc(100dvh - 32px);'
  document.body.append(document.createElement('header'), document.createElement('main'), corner)
  if (fake.persistents.length > 0) fake.openPersistent(0, corner)
  fake.openPage(path, /** @type {HTMLElement} */ (document.querySelector('main')))
})()
Reflect.set(globalThis, 'started', started)
