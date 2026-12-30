/**
 * テスト用のページ: アバターの印（Misskey の語彙の avatarMark と、kit/misskey/avatar-mark.js）を、モゴモゴでない宣言で描く。
 * 宣言は、この中の、小さな定義「当番」: 人の一覧（外から読む。変化は、受ける口で届く）。人は、絵と、居るか（印 🔔）・まとめ役か（印 ⭐）・火の番か（印 🔥）・遅れるか（印なし）を持つ。通信しない。
 * 偽のホスト（host/misskey.fixture.js）に、Misskey のプラグインとして載せる。ページ（/duty）は、main に描く。ホストが描くアバターに出す印は、居るか（設定の avatarMark）。
 * 本家が描くアバターの代わりは、header の中の、絵 1 つの箱（`globalThis.testControl.drawAvatar(利用者の id)` で足す）。置き場所 avatar の登録が、描くものが在ると答えた分だけ、
 * 絵に重ねた要素を作って、置かせる（本物のホストと同じに、答えが変わったら、聞き直す）。
 * pageOptions: animation（動きの設定。省くと、動かす）、members（人ごとの、初めの真偽）
 */
import { z } from 'zod'
import { app, itemprop, present, state } from 'msie'
import { entity, fields, id } from 'msie/schema/zod.js'
import { install } from '../../host/misskey.js'
import { createFakeHost } from '../../host/misskey.fixture.js'
import { misskey as vocabulary } from '../../kit/misskey/vocabulary.js'

const { animation = true, members: initial = { u1: { here: true }, u2: {}, u3: { here: true, lead: true } } } = globalThis.pageOptions

/** @param {string} letter @returns {string} 文字 1 つの絵（SVG の data: の URL） */
const picture = (letter) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#58c"/><text x="50" y="66" font-size="46" text-anchor="middle" fill="#fff">${letter}</text></svg>`)}`
const FLAGS = /** @type {const} */ (['here', 'lead', 'fire', 'late'])
/** @type {Record<string, Record<string, boolean>>} 人ごとの真偽 */
const facts = Object.fromEntries(['u1', 'u2', 'u3'].map((userId) => [
  userId,
  Object.fromEntries(FLAGS.map((flag) => [flag, initial[userId]?.[flag] === true])),
]))
/** @type {Set<() => void>} */
const watchers = new Set()

const read = () => Object.entries(facts).map(([userId, flags], index) => ({
  id: userId,
  avatarUrl: picture(String(index + 1)),
  name: `当番 ${index + 1}`,
  ...flags,
}))

const duty = app('duty', () => {
  const member = entity('member', fields({
    id: id('利用者ID'),
    avatarUrl: z.url().meta({ title: '絵', ...itemprop.image }),
    name: z.string().meta({ title: '名前' }),
    here: z.boolean().meta({ title: '居る', ...vocabulary.avatarMark('🔔') }),
    lead: z.boolean().meta({ title: 'まとめ役', ...vocabulary.avatarMark('⭐') }),
    fire: z.boolean().meta({ title: '火の番', ...vocabulary.avatarMark('🔥') }),
    late: z.boolean().meta({ title: '遅れる' }),
  }).meta({ title: '人' }), { name: (found) => found.name })

  const members = state('members', z.array(member), {
    read: async () => read(),
    watch: (_input, tell) => {
      const watcher = () => { tell({ value: read() }) }
      watchers.add(watcher)
      return () => { watchers.delete(watcher) }
    },
  })

  present(members, { name: '当番' })
})

const fake = createFakeHost({ origin: location.origin, user: { id: 'me', username: 'me' }, token: 'token', animation })
const entry = install(fake.host)

/** @type {Map<string, { box: HTMLElement, undo: (() => void)[] }>} 本家が描いているアバターの代わり（利用者の id から） */
const avatars = new Map()

/** @param {string} userId そのアバターの、置き場所を、聞き直す（本物のホストと同じに、描くものが在る登録ごとに、絵に重ねた要素を作る） */
function place(userId) {
  const avatar = avatars.get(userId)
  if (avatar === undefined) return

  for (const undo of avatar.undo) undo()
  avatar.undo = fake.openPlace('avatar', { id: userId }).map((mount) => {
    const container = document.createElement('div')
    container.setAttribute('aria-hidden', 'true')
    container.style.cssText = 'position: absolute; inset: 0; z-index: 3; pointer-events: none;'
    avatar.box.append(container)
    const remove = mount(container)

    return () => {
      remove()
      container.remove()
    }
  })
}

globalThis.testControl = {
  /**
   * @param {string} userId
   * @param {string} flag
   * @param {boolean} on 人の真偽を変えて、見ている相手へ知らせる
   */
  set: (userId, flag, on) => {
    facts[userId][flag] = on
    for (const watcher of [...watchers]) watcher()
  },
  /** @param {string} userId 本家が、その利用者のアバターを描く */
  drawAvatar: (userId) => {
    const box = document.createElement('span')
    box.dataset.user = userId
    box.style.cssText = 'position: relative; display: inline-block; inline-size: 46px; block-size: 46px; margin: 60px 40px 0;'
    const image = document.createElement('img')
    image.src = picture(userId)
    image.alt = ''
    image.style.cssText = 'inline-size: 100%; block-size: 100%; border-radius: 100%;'
    box.append(image)
    document.querySelector('header')?.append(box)
    avatars.set(userId, { box, undo: [] })
    place(userId)
  },
}

globalThis.started = (async () => {
  await entry.register(duty(undefined), { misskeyPlugin: { page: { path: '/duty', state: 'members' }, avatarMark: { members: 'here' } } })
  fake.watchPlace('avatar', () => { for (const userId of avatars.keys()) place(userId) })
  if (document.body === null) await new Promise((resolve) => { document.addEventListener('DOMContentLoaded', resolve, { once: true }) })
  document.body.append(document.createElement('header'), document.createElement('main'))
  fake.openPage('/duty', /** @type {Element} */ (document.querySelector('main')))
  while (document.querySelector('main msie-surface') === null) await new Promise((resolve) => { requestAnimationFrame(resolve) })
})()
