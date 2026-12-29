/**
 * テスト用のページ: モゴモゴを、Misskey のプラグインとして、偽のホスト（host/misskey.fixture.js）に載せる。インフラ層は、偽物（app/mogomogo/infra.fake.js）。どこへも通信しない。
 * 本家の側の出来事（経路を描く・離れる）は、テストが `globalThis.fakeHost` の関数を呼んで起こす。偽のインフラ層を外から動かす口（聞いている人数を変える、など）は `globalThis.mogomogoFake`。
 * 本家のページの枠の代わりに、header と main を置く。置く先の要素は、main。pageOptions.path があれば、開いたときに、その経路を描く。
 * どのページにも残る面の置く先は、main のあとの div（id は persistent。画面の右下に、固定する。本家の代わりの、置き場所だけ）。ログインしていれば、開いたときに、置く。
 * pageOptions: user（null なら、ログインしていない）、path、fake（偽のインフラ層の選択肢: enabled・broadcasting・savedDeviceId）、latencyInMs（通信と支度の待ち）
 */
import { start } from 'msie'
import { install } from '../../host/misskey.js'
import { createFakeHost } from '../../host/misskey.fixture.js'
import { mogomogo, mogomogoSettings } from '../../app/mogomogo/app.js'
import { createFakeInfra } from '../../app/mogomogo/infra.fake.js'

/** ページの面（どのページにも残る面は、place 属性を持つ） */
const SURFACE = 'msie-surface:not([place])'
const { user = { id: 'me', username: 'honi' }, language = 'ja-JP', path = null, fake: fakeOptions = {}, latencyInMs = 0 } = globalThis.pageOptions

const fake = createFakeHost({ origin: location.origin, user, token: user === null ? null : 'token', language, plugin: 'mogomogo' })
install(fake.host)
const infra = createFakeInfra({
  ...fakeOptions,
  storage: fake.host.storage,
  origin: location.origin,
  language: () => (language.startsWith('ja') ? 'ja' : 'en'),
  ...(latencyInMs === 0 ? {} : { wait: () => new Promise((resolve) => { setTimeout(resolve, latencyInMs) }) }),
})
globalThis.mogomogoFake = infra.control

/** @type {(() => void) | null} いま描いている経路を、外す関数 */
let leave = null

globalThis.fakeHost = {
  calls: () => fake.calls,
  /** 借りた部品のために、利用者を知らせる（実物のインフラ層がする事） */
  knowUsers: (users) => { fake.host.knowUsers(users) },
  lent: () => ({ parts: fake.lent.size, tipWatchers: fake.tipWatchers.size }),
  pages: () => fake.pages.map(({ path: registered, title, icon }) => ({ path: registered, title, icon })),
  navigations: () => fake.navigations.map(({ item, indicated }) => ({ ...item, indicated })),
  navigationShown: (target) => fake.navigationShown(target),
  persistents: () => fake.persistents.map(({ shown }) => shown),
  /** 本家が、その経路を描く。面が、置く先の要素に置かれるまで待つ（ホストとの約束で、mount は、すぐ戻る） */
  openPage: async (target) => {
    leave = fake.openPage(target, document.querySelector('main'))
    while (document.querySelector(`main ${SURFACE}`) === null) await new Promise((resolve) => { requestAnimationFrame(resolve) })
  },
  /** 本家が、タイムラインのボタンの窓を開いて、中身を main に置く */
  openTimelineButton: async () => {
    fake.openTimelineButton(document.querySelector('main'))
    while (document.querySelector(`main ${SURFACE}`) === null) await new Promise((resolve) => { requestAnimationFrame(resolve) })
  },
  /** 本家が、置いたウィジェットの中身を main に置く（外すのは leavePage） */
  openWidget: async () => {
    leave = fake.openWidget('broadcasters', document.querySelector('main'))
    while (document.querySelector(`main ${SURFACE}`) === null) await new Promise((resolve) => { requestAnimationFrame(resolve) })
  },
  /** 本家が、利用者の小窓を出して、置き場所を描く。返るのは、置けた数。小窓は closePopup で閉じる */
  openPopup: (userId) => {
    const box = document.createElement('div')
    box.id = 'popup'
    document.body.prepend(box)
    const undo = fake.openPlace('user.popup', { id: userId }).map((mount) => {
      const container = document.createElement('div')
      box.append(container)
      return mount(container)
    })
    globalThis.fakeHost.closePopup = () => {
      for (const remove of undo) remove()
      box.remove()
    }
    return undo.length
  },
  /** 管理者が、このプラグインを切る */
  turnOff: () => { fake.turnOff() },
  /** 本家が、面を外して取っておく（閉じた小窓・離れたページ） */
  takeOutMain: () => { document.querySelector('main')?.remove() },
  /** 本家が、その経路から離れる */
  leavePage: () => {
    leave?.()
    leave = null
  },
}

globalThis.started = (async () => {
  await start(mogomogo(infra), mogomogoSettings(infra.language()))
  if (document.body === null) await new Promise((resolve) => { document.addEventListener('DOMContentLoaded', resolve, { once: true }) })
  const corner = document.createElement('div')
  corner.id = 'persistent'
  corner.style.cssText = 'position: fixed; z-index: 1000; right: 16px; bottom: 16px; display: flex; flex-direction: column; max-inline-size: calc(100vw - 32px); max-block-size: calc(100dvh - 32px);'
  const main = document.createElement('main')
  // この画面は短いので、字体の行の高さしだいで、固定した面が最後の行の口を覆い、押せなくなる。覆う所を確かめる画面ではないので、面より上へ送れる余白を足す
  main.style.paddingBottom = '100dvh'
  document.body.append(document.createElement('header'), main, corner)
  if (fake.persistents.length > 0) fake.openPersistent(0, corner)
  if (path !== null) await globalThis.fakeHost.openPage(path)
})()
