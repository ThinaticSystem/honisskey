/**
 * Misskey プラグインのアダプターの仕様。ホストは、ホストの口を持ち、呼ばれたことを控えるだけの偽物（host/misskey.fixture.js）で、ブラウザーは使わない。
 * 宣言は、ファイルの中の「照明」。題材の機能ではなく、テストのための小さな定義。
 * ページを描く所（置く先の要素に、dom アダプターで描く）は、文書が要るので、ここでは確かめない（app/mogomogo/plugin.page.test.js が、Chromium で確かめる）。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { app, caller, derived, keyword, operation, present, refusalKind, refuse, state, vocabulary, weight } from 'msie'
import { entity, fields, id, ref } from 'msie/schema/zod.js'
import { createFakeHost } from '../host/misskey.fixture.js'
import { misskeyPlugin } from './misskey.js'

/**
 * 照明の、外の世界。読む関数と、run が、呼ばれるたびに、calls に記録する。
 * @typedef {object} World
 * @property {string[]} calls
 * @property {Set<string>} lit 点いている照明の id
 * @property {boolean} unreadable 真なら、点いているかの読みが、失敗する
 * @property {boolean} broken 真なら、点ける操作を、外の世界が断る
 * @property {string[]} rooms 部屋の名前
 */

/** @returns {World} */
const worldOf = () => ({ calls: [], lit: new Set(['l2']), unreadable: false, broken: false, rooms: ['居間'] })

const BROKEN = { message: 'The lamp is broken.', code: 'BROKEN_LAMP', id: '0b6d2f5e-1c0a-4d53-9a55-6f1a2b3c4d5e' }

/** @param {unknown} input @returns {string} 入力が指した照明の id（操作の run の入力には、型が付かないので、ここで言い切る） */
const lampIdOf = (input) => /** @type {{ lamp: { id: string } }} */ (input).lamp.id

/**
 * 照明。照明の一覧（ホストが見せている。同期に読む）と、部屋の一覧、照明が点いているか（照明の、別の形。あとから読む）。
 * 点ける（turnOn）と消す（turnOff）は、点いているかについての、排他な操作の組。消すは、危険な重み。名前を変える（rename）は、組に入らない。
 * @param {World} world
 * @param {{ known?: boolean }} [options] known が真なら、ホストが見せている照明が、点いているかを持つ（読まなくても、いまの側が決まる）
 */
const lightingOf = (world, { known = false } = {}) => app('lighting', () => {
  const lamp = entity('lamp', fields({ id: id('照明ID'), name: z.string().meta({ title: '名前' }) }))
  const power = entity(lamp, fields({ id: id('照明ID'), lit: z.boolean().meta({ title: '点いている' }) }))
  const shownLamp = entity(lamp, fields({ id: id('照明ID'), name: z.string().meta({ title: '名前' }), lit: z.boolean().meta({ title: '点いている' }) }))
  const signedIn = derived([caller], ([who]) => who.identity !== null)

  const lamps = state('lamps', z.array(known ? shownLamp : lamp), {
    read: () => ['l1', 'l2'].map((lampId) => ({ id: lampId, name: `照明 ${lampId}`, ...(known ? { lit: world.lit.has(lampId) } : {}) })),
  })
  const rooms = state('rooms', z.array(z.string()), { read: () => world.rooms })
  const lampPower = state('lampPower', power, {
    when: signedIn,
    input: fields({ lamp: ref(lamp, '照明') }),
    read: async ({ lamp: pointed }) => {
      world.calls.push(`lampPower ${pointed.id}`)
      if (world.unreadable) throw new Error('点いているかを、読めません')
      return { id: pointed.id, lit: world.lit.has(pointed.id) }
    },
  })
  const turnOn = operation('turnOn', {
    input: fields({ lamp: ref(power, '照明', z.object({ lit: z.literal(false) })) }),
    when: signedIn,
    changes: [lampPower],
    ensures: { lamp: z.object({ lit: z.literal(true) }) },
    run: (input) => {
      world.calls.push(`turnOn ${lampIdOf(input)}`)
      if (world.broken) throw refuse(refusalKind.unavailable, BROKEN)
      world.lit.add(lampIdOf(input))
    },
  })
  const turnOff = operation('turnOff', {
    input: fields({ lamp: ref(power, '照明', z.object({ lit: z.literal(true) })) }),
    when: signedIn,
    changes: [lampPower],
    ensures: { lamp: z.object({ lit: z.literal(false) }) },
    run: (input) => {
      world.calls.push(`turnOff ${lampIdOf(input)}`)
      world.lit.delete(lampIdOf(input))
    },
  })
  const rename = operation('rename', { input: fields({ lamp: ref(lamp, '照明'), name: z.string().meta({ title: '名前' }) }), changes: [lamps], run: () => {} })

  present(lamps, { name: '照明' })
  present(rooms, { name: '部屋' })
  present(lampPower, { name: '点いているか' })
  present(turnOn, { name: '点ける' })
  present(turnOff, { name: '消す', weight: weight.danger })
  present(rename, { name: '名前を変える' })
})(undefined)

const SETTINGS = Object.freeze({
  page: { path: '/lamps', state: 'lamps', icon: 'ti ti-bulb' },
  noteMenu: { turnOn: { icon: 'ti ti-bulb', achievement: 'firstLight' }, turnOff: { icon: 'ti ti-bulb-off' } },
})
const ALPHA = Object.freeze({ id: 'alpha', username: 'alpha' })

/**
 * 照明の定義を、偽のホストに mount する。
 * @param {object} [options]
 * @param {World} [options.world]
 * @param {boolean} [options.known] ホストが見せている照明が、点いているかを持つか
 * @param {typeof ALPHA | null} [options.user] いまの利用者。null なら、ログインしていない
 * @param {import('./misskey.js').MisskeyPluginSettings} [options.settings]
 */
function mounted({ world = worldOf(), known = false, user = ALPHA, settings = SETTINGS } = {}) {
  const fake = createFakeHost({ origin: 'http://127.0.0.1:1', user })
  misskeyPlugin(fake.host, { follow: fake.follow }).mount(lightingOf(world, { known }), settings)
  /** @param {string} lampId ホストが、その照明のメニューを組み立てる（照明の定義は、ホストの notes/state の答えを使わない） */
  const openMenu = (lampId) => fake.openNoteMenu({ id: lampId }, Promise.resolve(null))
  return { fake, world, openMenu }
}

/** @param {import('./misskey.contract.js').MenuEntry} entry @returns 項目の記述のうち、データの部分 */
const dataOf = ({ action, ...data }) => ({ ...data, action: typeof action })

/** テストのための、レンダラーの語彙（アダプターは、印の中身を読まずに、描くポートへ渡す） */
const lantern = vocabulary('lantern', {
  id: 'https://honiplug.invalid/vocabulary/lantern/test',
  keywords: { glow: keyword(['boolean'], z.enum(['warm', 'cold'])) },
})

/**
 * 当番の、外の世界。
 * @typedef {object} Roster
 * @property {string[]} calls 読むたびに、記録する
 * @property {Set<string>} here 居る人の id
 * @property {(id: string, on: boolean) => void} set 居る・居ないを変えて、見ている相手へ知らせる
 * @property {Set<() => void>} watchers
 */

/** @param {readonly string[]} [here] @returns {Roster} */
function rosterOf(here = ['u2']) {
  /** @type {Roster} */
  const roster = {
    calls: [],
    here: new Set(here),
    watchers: new Set(),
    set: (userId, on) => {
      if (on) roster.here.add(userId)
      else roster.here.delete(userId)
      for (const watcher of [...roster.watchers]) watcher()
    },
  }
  return roster
}

/**
 * 当番。人の一覧（外から読む。変化は、受ける口で届く）。人は、居るか（語彙の印つきの真偽）と、休みか（印の無い真偽）を持つ。
 * @param {Roster} roster
 * @param {{ name?: string, glow?: 'warm' | 'cold' }} [options] name は、定義の名前。glow は、居るかに付ける印の値
 */
const dutyOf = (roster, { name = 'duty', glow = 'warm' } = {}) => app(name, () => {
  const member = entity(
    'member',
    fields({ id: id('利用者ID'), here: z.boolean().meta({ title: '居る', ...lantern.glow(glow) }), off: z.boolean().meta({ title: '休み' }) }),
  )
  const signedIn = derived([caller], ([who]) => who.identity !== null)
  const read = () => ['u1', 'u2', 'u3'].map((userId) => ({ id: userId, here: roster.here.has(userId), off: false }))
  const members = state('members', z.array(member), {
    when: signedIn,
    read: async () => {
      roster.calls.push(`${name} members`)
      return read()
    },
    watch: (_input, tell) => {
      const watcher = () => { tell({ value: read() }) }
      roster.watchers.add(watcher)
      return () => { roster.watchers.delete(watcher) }
    },
  })
  present(members, { name: '当番' })
})(undefined)

/**
 * 当番の定義を、偽のホストに mount する。印を描くポートは、呼ばれたことを控えるだけの偽物。
 * @param {object} [options]
 * @param {Roster} [options.roster]
 * @param {typeof ALPHA | null} [options.user]
 * @param {import('./misskey.js').MisskeyPluginSettings} [options.settings]
 * @param {boolean} [options.port] 印を描くポートを、渡すか
 */
function onDuty({ roster = rosterOf(), user = ALPHA, settings = { avatarMark: { members: 'here' } }, port = true } = {}) {
  const fake = createFakeHost({ origin: 'http://127.0.0.1:1', user })
  /** @type {string[]} 印を描くポートが、呼ばれたこと（置く先の要素の名前と、印）。外されたら「外す 名前」 */
  const drawn = []
  const adapter = misskeyPlugin(fake.host, {
    follow: fake.follow,
    ...(port ? { avatarMark: (container, marked) => {
      drawn.push(`${container.id} ${JSON.stringify(marked)}`)
      return () => { drawn.push(`外す ${container.id}`) }
    } } : {}),
  })
  adapter.mount(dutyOf(roster), settings)
  /** @param {string} userId @param {string} name 本家が、その利用者のアバターを描く（置く先の要素は、名前だけを持つ、代わりのもの） */
  const drawAvatar = (userId, name) => fake.openPlace('avatar', { id: userId }).map((place) => place(/** @type {Element} */ ({ id: name })))
  return { fake, roster, drawn, adapter, drawAvatar }
}

describe('Misskey プラグインのアダプター（偽のホスト）', () => {
  describe('基本', () => {
    test('mount すると、設定に書いたページを、経路と、状態の表示名の題と、絵で、ホストの page へ登録し、ノートのメニューへ、項目を出す関数を登録する', () => {
      const { fake, world } = mounted()

      assert.deepEqual(fake.calls, [['page', '/lamps'], ['noteMenu']])
      assert.deepEqual(
        fake.pages.map(({ mount, ...data }) => ({ ...data, mount: typeof mount })),
        [{ path: '/lamps', title: '照明', icon: 'ti ti-bulb', mount: 'function' }],
      )
      assert.deepEqual(world.calls, [], '登録しただけでは、何も読まない')
    })

    test('ホストがメニューを組み立てると、点いているかが、まだ分からない照明には、Promise を 1 つ返し、確かめるための状態を 1 度だけ読んで、いまの側（点ける）の項目の記述にする。文言は、操作の表示名、絵は、設定のもの', async () => {
      const { world, openMenu } = mounted()

      const entries = openMenu('l1')

      assert.equal(entries.length, 1)
      assert.equal(entries[0] instanceof Promise, true)
      assert.deepEqual(dataOf(await entries[0]), { text: '点ける', icon: 'ti ti-bulb', action: 'function' })
      assert.deepEqual(world.calls, ['lampPower l1'])
    })

    test('項目を押すと、設定に書いた実績を、ホストに付けさせてから、始められた操作を、成り行きを描くポートに渡す。操作は、1 度だけ実行され、済むと、成り行きは成功になる', async () => {
      const { fake, world, openMenu } = mounted()
      const entry = await openMenu('l1')[0]

      entry.action()

      assert.deepEqual(fake.calls.slice(2), [['claimAchievement', 'firstLight'], ['follow', 'turnOn']], '実績は、操作の成功を待たずに、先に呼ぶ')
      assert.deepEqual(await fake.outcomes(), [{ ok: true }])
      assert.deepEqual(world.calls, ['lampPower l1', 'turnOn l1'])
      assert.equal(world.lit.has('l1'), true)
    })
  })

  describe('通常', () => {
    test('ホストが見せているものが、点いているかを、もう持っているときは、読まずに、いまの側の項目の記述を、そのまま（Promise でなく）返す', () => {
      const { world, openMenu } = mounted({ known: true })

      const entries = openMenu('l1')

      assert.deepEqual(
        entries.map((entry) => (entry instanceof Promise ? 'Promise' : dataOf(entry))),
        [{ text: '点ける', icon: 'ti ti-bulb', action: 'function' }],
      )
      assert.deepEqual(world.calls, [])
    })

    test('点いている照明には、反対の側（消す）を出す。危険な重みの操作の項目は、danger が真になる。実績を書いていない操作を押しても、実績は呼ばない', async () => {
      const { fake, world, openMenu } = mounted()
      const entry = await openMenu('l2')[0]

      entry.action()

      assert.deepEqual(dataOf(entry), { text: '消す', icon: 'ti ti-bulb-off', danger: true, action: 'function' })
      assert.deepEqual(fake.calls.slice(2), [['follow', 'turnOff']])
      assert.deepEqual(await fake.outcomes(), [{ ok: true }])
      assert.equal(world.lit.has('l2'), false)
    })

    test('メニューを組み立てるたびに、読み直す（前に開いたときの覚えを使わない）。点けたあとに開くと、消すが出る', async () => {
      const { fake, world, openMenu } = mounted()
      const first = await openMenu('l1')[0]
      first.action()
      await fake.outcomes()

      const second = await openMenu('l1')[0]

      assert.deepEqual([first.text, second.text], ['点ける', '消す'])
      assert.deepEqual(world.calls, ['lampPower l1', 'turnOn l1', 'lampPower l1'])
    })

    test('設定に絵を書いていない操作の項目は、icon を持たない', async () => {
      const { openMenu } = mounted({ settings: { noteMenu: { turnOn: {} } } })

      assert.deepEqual(dataOf(await openMenu('l1')[0]), { text: '点ける', action: 'function' })
    })
  })

  describe('通常（どのページにも残る面）', () => {
    /** 待ちの無い読みでも、読みと通知は、マイクロタスクを挟む */
    const settled = () => new Promise((resolve) => { setTimeout(resolve, 0) })
    const PERSISTENT = Object.freeze({ persistent: { title: '照明', states: ['rooms'] } })

    test('設定に persistent を書くと、ホストに、面を 1 つ足させる。初めは、消えていて、指した状態が、見せる値を持つと、出させる', async () => {
      const { fake } = mounted({ settings: PERSISTENT })

      assert.deepEqual(fake.calls, [['persistent']])
      assert.deepEqual(fake.persistents.map((placed) => placed.shown), [false], '読める前は、消えている')
      await settled()
      assert.deepEqual(fake.persistents.map((placed) => placed.shown), [true])
    })

    test('指した状態が、どれも、見せる値を持たない（0 件）あいだは、出させない', async () => {
      const { fake } = mounted({ world: { ...worldOf(), rooms: [] }, settings: PERSISTENT })

      await settled()

      assert.deepEqual(fake.persistents.map((placed) => placed.shown), [false])
    })

    test('ログインしていないホストでは、面を足さない', () => {
      const { fake } = mounted({ user: null, settings: PERSISTENT })

      assert.deepEqual(fake.calls, [])
    })
  })

  describe('通常（名前つきの置き場所: アバターの印）', () => {
    const settled = () => new Promise((resolve) => { setTimeout(resolve, 0) })
    const WARM = { extensions: { lantern: { glow: 'warm' } } }

    test('設定に avatarMark を書くと、ホストの置き場所 avatar に、1 つ登録する。指した状態の、指した真偽の項目が真の「もの」と、同じ id の利用者にだけ、描くものが在ると答える', async () => {
      const { fake, drawAvatar } = onDuty()

      assert.deepEqual(fake.calls, [['place', 'avatar']])
      assert.deepEqual(drawAvatar('u2', 'a'), [], '読める前は、だれにも、描かない')
      await settled()

      assert.deepEqual([drawAvatar('u1', 'a').length, drawAvatar('u2', 'b').length, drawAvatar('nobody', 'c').length], [0, 1, 0])
    })

    test('置く先の要素には、印を描くポートが、その項目に付いた、語彙の印を受けて描く。ホストが、要素を捨てると、外す', async () => {
      const { drawn, drawAvatar } = onDuty()
      await settled()

      const [remove] = drawAvatar('u2', 'timeline')
      assert.deepEqual(drawn, [`timeline ${JSON.stringify([WARM])}`])
      remove()

      assert.deepEqual(drawn.slice(1), ['外す timeline'])
    })

    test('外から届く変化で、答えが変わると、ホストへ知らせる（読み直さない）。印の要らなくなった利用者の要素からは、印を外す', async () => {
      const { fake, roster, drawn, drawAvatar } = onDuty()
      await settled()
      let changed = 0
      fake.watchPlace('avatar', () => { changed += 1 })
      drawAvatar('u2', 'timeline')

      roster.set('u1', true)
      await settled()
      assert.deepEqual([changed, drawAvatar('u1', 'profile').length], [1, 1], '居るようになった人に、印が付く')
      roster.set('u2', false)
      await settled()

      assert.deepEqual([changed, drawAvatar('u2', 'again').length], [2, 0])
      assert.deepEqual(drawn.filter((line) => line.startsWith('外す')), ['外す timeline'], 'ホストが、要素を捨てる前に、印は、外れている')
      assert.deepEqual(roster.calls, ['duty members'], '読むのは、初めの 1 度だけ')
    })

    test('印の一覧の状態が、呼び出し元に許されていないあいだは、同じ印を、自分の 1 件の状態からも、出さない。一覧に許されていれば、出る。別の印の 1 件は、そのまま出る', async () => {
      for (const [listed, expected] of /** @type {const} */ ([[true, [1, 1]], [false, [0, 1]]])) {
        const fake = createFakeHost({ origin: 'http://127.0.0.1:1', user: ALPHA })
        const definition = app('desk', () => {
          const member = entity('member', fields({ id: id('利用者ID'), here: z.boolean().meta({ title: '居る', ...lantern.glow('warm') }) }))
          const guest = entity('guest', fields({ id: id('客ID'), here: z.boolean().meta({ title: '居る', ...lantern.glow('cold') }) }))
          const signedIn = derived([caller], ([who]) => who.identity !== null)
          const mayList = derived([caller], ([who]) => who.identity !== null && listed)
          present(state('members', z.array(member), { when: mayList, read: () => [] }), { name: '当番' })
          present(state('own', member, { when: signedIn, read: () => ({ id: 'me', here: true }) }), { name: '自分' })
          present(state('visitor', guest, { when: signedIn, read: () => ({ id: 'g1', here: true }) }), { name: '客' })
        })(undefined)
        misskeyPlugin(fake.host, { follow: fake.follow, avatarMark: () => () => {} }).mount(definition, {
          avatarMark: { members: 'here', own: 'here', visitor: 'here' },
        })
        await settled()

        assert.deepEqual(['me', 'g1'].map((userId) => fake.openPlace('avatar', { id: userId }).length), expected, `一覧に許されている: ${listed}`)
      }
    })

    test('定義が 2 つ在っても、ホストへの登録は 1 つ。同じ利用者の印は、まとめて、描くポートへ渡す。片方の印が消えたら、描き直す', async () => {
      const { fake, roster, drawn, adapter, drawAvatar } = onDuty()
      const other = rosterOf(['u2', 'u3'])
      adapter.mount(dutyOf(other, { name: 'night', glow: 'cold' }), { avatarMark: { members: 'here' } })
      await settled()
      const COLD = { extensions: { lantern: { glow: 'cold' } } }

      assert.deepEqual(fake.calls, [['place', 'avatar']])
      assert.deepEqual([drawAvatar('u1', 'a').length, drawAvatar('u3', 'c').length], [0, 1])
      drawAvatar('u2', 'b')
      assert.deepEqual(drawn.slice(1), [`b ${JSON.stringify([WARM, COLD])}`])
      roster.set('u2', false)
      await settled()

      assert.deepEqual(drawn.slice(2), ['外す b', `b ${JSON.stringify([COLD])}`])
    })

    test('印の状態の読める条件が、登録の後で成り立つ（利用者の決まりが届く）と、読み直して、印を出す。偽のあいだは、読みに行かない', async () => {
      const policy = { mayList: false }
      /** @type {string[]} */
      const reads = []
      /** @type {() => void} 決まりが変わったことが、届く */
      let announce = () => {}
      const fake = createFakeHost({ origin: 'http://127.0.0.1:1', user: ALPHA })
      const definition = app('desk', () => {
        const member = entity('member', fields({ id: id('利用者ID'), here: z.boolean().meta({ title: '居る', ...lantern.glow('warm') }) }))
        const mayList = state('mayList', z.boolean(), { read: () => policy.mayList })
        const members = state('members', z.array(member), {
          when: derived([caller, mayList], ([who, allowed]) => who.identity !== null && allowed === true),
          read: async () => {
            reads.push('members')
            return [{ id: 'u2', here: true }]
          },
        })
        const sync = operation('sync', { changes: [mayList], run: () => {} })
        announce = () => { void sync.invoke() }
        present(members, { name: '当番' })
      })(undefined)
      misskeyPlugin(fake.host, { follow: fake.follow, avatarMark: () => () => {} }).mount(definition, { avatarMark: { members: 'here' } })
      await settled()
      assert.deepEqual([fake.openPlace('avatar', { id: 'u2' }).length, reads], [0, []])

      policy.mayList = true
      announce()
      await settled()
      announce()
      await settled()

      assert.deepEqual([fake.openPlace('avatar', { id: 'u2' }).length, reads], [1, ['members']], '読むのは、条件が成り立った時の 1 度だけ')
    })

    test('ナビゲーションの項目の印と、同じ状態を指しても、その状態を読むのは、1 度だけ', async () => {
      const { roster } = onDuty({
        settings: { page: { path: '/duty', state: 'members' }, navigation: { indicated: { members: 'here' } }, avatarMark: { members: 'here' } },
      })
      await settled()

      assert.deepEqual(roster.calls, ['duty members'])
    })

    test('印を描くポートを渡されていない組み立てでは、置き場所へ登録せず、状態も読まない（描くものが無い）', async () => {
      const { fake, roster } = onDuty({ port: false })
      await settled()

      assert.deepEqual([fake.calls, roster.calls], [[], []])
    })

    test('ログインしていないホストでは、登録しない（状態を、読めない）', async () => {
      const { fake, roster } = onDuty({ user: null })
      await settled()

      assert.deepEqual([fake.calls, roster.calls], [[], []])
    })
  })

  describe('通常（名前つきの置き場所: 利用者の頭と小窓）', () => {
    const settled = () => new Promise((resolve) => { setTimeout(resolve, 0) })
    const ACTIONS = Object.freeze({ userActions: { operations: ['turnOn', 'turnOff'] } })
    const LINKED = Object.freeze({ page: { path: '/lamps', state: 'lamps', icon: 'ti ti-bulb' }, userActions: { operations: [], page: 'lamps' } })
    /**
     * 照明の定義（ホストが見せている照明が、点いているかを持つ）を、偽のホストに mount する。ホストの「利用者」の id を、照明の id として指す（アダプターは、ホストのものの中身を、読まない）
     * @param {import('./misskey.js').MisskeyPluginSettings} settings @param {{ user?: typeof ALPHA | null, link?: boolean }} [options] link が真なら、リンクを描くポートを渡す
     */
    const placedOn = (settings, { user = ALPHA, link = false } = {}) => {
      const fake = createFakeHost({ origin: 'http://127.0.0.1:1', user })
      const world = worldOf()
      misskeyPlugin(fake.host, { follow: fake.follow, ...(link ? { pageLink: () => () => {} } : {}) }).mount(lightingOf(world, { known: true }), settings)
      /** @param {string} lampId @returns {number[]} 頭と、小窓に、置く先の要素が、いくつ作られるか */
      const wanted = (lampId) => [fake.openPlace('user.header', { id: lampId }).length, fake.openPlace('user.popup', { id: lampId }).length]
      return { fake, world, wanted }
    }

    test('設定に userActions を書くと、ホストの置き場所 user.header と user.popup に、1 つずつ登録する。指した操作の、どれかで指せる「もの」と、同じ id の利用者の所にだけ、描くものが在ると答える。そのための読みは、ものを持つ状態の 1 度だけ',
      async () => {
      const { fake, world, wanted } = placedOn(ACTIONS)

      assert.deepEqual(fake.calls, [['place', 'user.header'], ['place', 'user.popup']])
      await settled()

      assert.deepEqual([wanted('l1'), wanted('l2'), wanted('nobody')], [[1, 1], [1, 1], [0, 0]], 'l1 は、点ける。l2 は、消す。居ない照明は、指せない')
      assert.deepEqual(world.calls, [], '点いているかは、照明の一覧が持つ。確かめるための読み（lampPower）は、しない')
    })

    test('指した操作のうち、いま指せるものが無い「もの」の所には、何も置かない（置く先の要素は、作られない）', async () => {
      const { wanted } = placedOn({ userActions: { operations: ['turnOff'] } })
      await settled()

      assert.deepEqual([wanted('l1'), wanted('l2')], [[0, 0], [1, 1]], '消せるのは、点いている l2 だけ')
    })

    test('page を書くと、その状態の「もの」と、同じ id の利用者の、頭にだけ、描くものが在ると答える（小窓には、出さない）。リンクを描くポートを渡されていない組み立てでは、答えない', async () => {
      const linked = placedOn(LINKED, { link: true })
      const unported = placedOn(LINKED)
      await settled()

      assert.deepEqual([linked.wanted('l1'), linked.wanted('nobody'), unported.wanted('l1')], [[1, 0], [0, 0], [0, 0]])
    })

    test('ホストが経路と題を読み替えるなら、ページの題は選ばれた題になり、画面の中のリンクは開く経路を指す。ホストへの登録は、宣言の経路のまま', async () => {
      const fake = createFakeHost({ origin: 'http://127.0.0.1:1', user: ALPHA })
      const host = { ...fake.host, pathOf: (path) => (path === '/lamps' ? '/lamps-b' : path), titleOf: (path) => (path === '/lamps' ? '照明（B）' : null) }
      /** @type {{ path: string, title: string }[]} */
      const links = []
      misskeyPlugin(host, {
        follow: fake.follow,
        pageLink: (_container, link) => {
          links.push({ path: link.path, title: link.title })
          return () => {}
        },
      }).mount(lightingOf(worldOf(), { known: true }), LINKED)
      await settled()
      // 置く先の要素を作る所だけ、文書の代わりを置く（操作の口の無い設定なので、中には何も描かない）
      const globals = /** @type {Record<string, unknown>} */ (globalThis)
      globals.document = { createElement: () => ({ remove() {} }) }
      try {
        for (const place of fake.openPlace('user.header', { id: 'l1' })) {
          place(/** @type {never} */ ({ addEventListener() {}, removeEventListener() {}, append() {} }))
        }
      } finally {
        delete globals.document
      }

      assert.deepEqual(
        [fake.pages.map((page) => [page.path, page.title]), fake.calls.filter(([name]) => name === 'page'), links],
        [[['/lamps', '照明（B）']], [['page', '/lamps']], [{ path: '/lamps-b', title: '照明（B）' }]],
      )
    })

    test('ログインしていないホストでは、登録しない', async () => {
      const { fake, wanted } = placedOn(ACTIONS, { user: null })
      await settled()

      assert.deepEqual([fake.calls, wanted('l1')], [[], [0, 0]])
    })
  })

  describe('通常（名前つきの置き場所: 管理の、利用者のページ）', () => {
    const settled = () => new Promise((resolve) => { setTimeout(resolve, 0) })

    test('設定に adminUserActions を書くと、ホストの置き場所 admin.user に、1 つ登録する（頭と小窓には、登録しない）。指した操作で、いま指せる「もの」と、同じ id の利用者の所にだけ、描くものが在ると答える', async () => {
      const fake = createFakeHost({ origin: 'http://127.0.0.1:1', user: ALPHA })
      const world = worldOf()
      misskeyPlugin(fake.host, { follow: fake.follow }).mount(lightingOf(world, { known: true }), { adminUserActions: { operations: ['turnOff'] } })
      assert.deepEqual(fake.calls, [['place', 'admin.user']])
      await settled()

      assert.deepEqual(['l1', 'l2', 'nobody'].map((lampId) => fake.openPlace('admin.user', { id: lampId }).length), [0, 1, 0], '消せるのは、点いている l2 だけ')
      assert.deepEqual(world.calls, [])
    })

    test('userActions と、いっしょに書ける（置き場所ごとに、別の操作）。設定の操作が、定義に無ければ、鍵の名前を挙げて投げる。ログインしていないホストでは、登録しない', async () => {
      const fake = createFakeHost({ origin: 'http://127.0.0.1:1', user: ALPHA })
      misskeyPlugin(fake.host, { follow: fake.follow }).mount(lightingOf(worldOf(), { known: true }), {
        userActions: { operations: ['turnOn'] },
        adminUserActions: { operations: ['turnOff'] },
      })
      assert.deepEqual(fake.calls, [['place', 'user.header'], ['place', 'user.popup'], ['place', 'admin.user']])
      await settled()
      assert.deepEqual(
        ['user.header', 'admin.user'].map((site) =>
          ['l1', 'l2'].map((lampId) => fake.openPlace(/** @type {'user.header' | 'admin.user'} */ (site), { id: lampId }).length),
        ),
        [
          [1, 0],
          [0, 1],
        ],
      )

      const other = createFakeHost({ origin: 'http://127.0.0.1:1', user: ALPHA })
      assert.throws(
        () =>
          misskeyPlugin(other.host, { follow: other.follow }).mount(lightingOf(worldOf(), { known: true }), { adminUserActions: { operations: ['nothing'] } }),
        /設定 adminUserActions\.operations の nothing は/,
      )
      const anonymous = createFakeHost({ origin: 'http://127.0.0.1:1', user: null })
      misskeyPlugin(anonymous.host, { follow: anonymous.follow }).mount(lightingOf(worldOf(), { known: true }), {
        adminUserActions: { operations: ['turnOff'] },
      })
      assert.deepEqual(anonymous.calls, [])
    })
  })

  describe('通常（ウィジェット）', () => {
    test('設定に widget を書くと、ホストの widget に、1 つ足す。名前は、状態の名前（定義の名前は入らない）、題は、状態の表示名、絵は、設定のもの。page の設定が在れば、ページへのリンク（名前は、ページの題）が付く', () => {
      const { fake } = mounted({ settings: { page: { path: '/lamps', state: 'lamps', icon: 'ti ti-bulb' }, widget: { state: 'lamps', icon: 'ti ti-bulb' } } })
      assert.deepEqual(fake.calls, [['page', '/lamps'], ['widget', 'lamps']])
      const [{ mount, ...data }] = fake.widgets
      assert.deepEqual(
        [data, typeof mount],
        [{ name: 'lamps', title: fake.pages[0].title, icon: 'ti ti-bulb', link: { path: '/lamps', title: fake.pages[0].title } }, 'function'],
      )
    })

    test('絵も、page の設定も無ければ、絵とリンクは、鍵ごと無い（ホストの既定の絵。リンクは、出ない）', () => {
      const { fake } = mounted({ settings: { widget: { state: 'lamps' } } })
      assert.deepEqual(fake.calls, [['widget', 'lamps']])
      assert.deepEqual(Object.keys(fake.widgets[0]).sort(), ['mount', 'name', 'title'])
    })

    test('設定の widget.state が、定義に無い状態を指すと、mount が、その名前を挙げて投げる（ホストへは、足さない）', () => {
      const fake = createFakeHost({ origin: 'http://127.0.0.1:1', user: ALPHA })
      assert.throws(
        () => misskeyPlugin(fake.host, { follow: fake.follow }).mount(lightingOf(worldOf()), { widget: { state: 'lanterns' } }),
        /設定 widget\.state の lanterns という状態が、定義 lighting にありません/,
      )
      assert.deepEqual(fake.widgets, [])
    })
  })

  describe('特殊', () => {
    test('ログインしていないホストでは、どちらの側も実行できないので、項目を出さず（空の並び）、何も読まない', () => {
      const { world, openMenu } = mounted({ user: null })

      assert.deepEqual(openMenu('l1'), [])
      assert.deepEqual(world.calls, [])
    })

    test('ホストが見せていないものを指されたときは、項目を出さない', () => {
      const { world, openMenu } = mounted()

      assert.deepEqual(openMenu('l9'), [])
      assert.deepEqual(world.calls, [])
    })

    test('設定に書いていない差し込み口へは、登録しない', () => {
      const pageOnly = mounted({ settings: { page: SETTINGS.page } })
      const menuOnly = mounted({ settings: { noteMenu: SETTINGS.noteMenu } })
      const nothing = mounted({ settings: {} })

      assert.deepEqual([pageOnly.fake.calls, menuOnly.fake.calls, nothing.fake.calls], [[['page', '/lamps']], [['noteMenu']], []])
    })
  })

  describe('異常', () => {
    test('設定の page.state が、定義に無い状態の名前だと、mount が、その名前を挙げて投げる', () => {
      assert.throws(() => mounted({ settings: { page: { path: '/lamps', state: 'lanterns' } } }), /設定 page\.state の lanterns という状態が、定義 lighting にありません/)
    })

    test('設定の persistent に、定義に無い状態か操作の名前があると、mount が、その名前を挙げて投げる', () => {
      assert.throws(
        () => mounted({ settings: { persistent: { title: '照明', states: ['rooms', 'lanterns'], operations: ['turnOn', 'dim'] } } }),
        /設定 persistent の lanterns、dim という状態（か操作）が、定義 lighting にありません/,
      )
    })

    test('設定の avatarMark が、定義に無い状態か、語彙の印を持つ真偽の項目でない項目を指すと、mount が、その名前を挙げて投げる', () => {
      assert.throws(() => onDuty({ settings: { avatarMark: { guests: 'here' } } }), /設定 avatarMark の guests という状態が、定義 duty にありません/)
      assert.throws(() => onDuty({ settings: { avatarMark: { members: 'off' } } }), /設定 avatarMark の、状態 members の「もの」に、off という、レンダラーの語彙の印を持つ真偽の項目がありません/)
      assert.throws(() => onDuty({ settings: { avatarMark: { members: 'id' } } }), /members の「もの」に、id という/)
    })

    test('設定の userActions が、ものを 1 つ指す操作でない名前・定義に無い状態・「もの」でない値の状態を指すか、page の設定なしに page を書くと、mount が、その名前を挙げて投げる', () => {
      const page = { path: '/lamps', state: 'lamps' }
      assert.throws(
        () => mounted({ settings: { userActions: { operations: ['dim'] } } }),
        /設定 userActions\.operations の dim は、定義 lighting の、ものを 1 つ指す操作ではありません/,
      )
      assert.throws(() => mounted({ settings: { page, userActions: { page: 'lanterns' } } }), /設定 userActions\.page の lanterns という状態が、定義 lighting にありません/)
      assert.throws(() => mounted({ settings: { page, userActions: { page: 'rooms' } } }), /設定 userActions\.page の状態 rooms の値は、「もの」ではありません/)
      assert.throws(() => mounted({ settings: { userActions: { page: 'lamps' } } }), /設定 userActions\.page には、page の設定が要ります/)
    })

    test('設定の noteMenu に、排他な操作の組に入っていない操作の名前があると、mount が、その名前を挙げて投げる', () => {
      assert.throws(() => mounted({ settings: { noteMenu: { turnOn: {}, rename: {}, dim: {} } } }), /設定 noteMenu の rename、dim は、定義 lighting の、排他な操作の組に入っていません/)
    })

    test('確かめるための読みが失敗すると、項目の Promise は、失敗の値（コアの断りの種類・id は null・文言）で拒否される', async () => {
      const world = { ...worldOf(), unreadable: true }
      const { openMenu } = mounted({ world })

      const settled = await Promise.allSettled(openMenu('l1'))

      assert.deepEqual(settled, [{ status: 'rejected', reason: { code: 'failed', id: null, message: '点いているかを、読めません' } }])
    })

    test('操作が、作者の断りで断られると、成り行きは、出どころの code・id と、その文言の失敗になる', async () => {
      const world = { ...worldOf(), broken: true }
      const { fake, openMenu } = mounted({ world })

      ;(await openMenu('l1')[0]).action()

      assert.deepEqual(await fake.outcomes(), [{ ok: false, failure: { code: 'BROKEN_LAMP', id: BROKEN.id, message: 'The lamp is broken.' } }])
    })

    test('項目を 2 度押すと、2 度目は、コアが、もう済んでいると断り、成り行きは、コアの断りの種類を code に、id を null にした失敗になる', async () => {
      const { fake, world, openMenu } = mounted()
      const entry = await openMenu('l1')[0]
      entry.action()
      await fake.outcomes()

      entry.action()

      assert.deepEqual((await fake.outcomes())[1], { ok: false, failure: { code: 'already_done', id: null, message: '指したものは、もう「点いている が true」です' } })
      assert.deepEqual(world.calls, ['lampPower l1', 'turnOn l1'], '2 度目は、実行しない')
    })
  })
})

describe('ナビゲーションの項目を出す条件（設定 navigation.operations）', () => {
  /**
   * 受付。札（外から読む一覧）と、札を出す・呼ぶ操作。出せるか・呼べるかは、利用者ごとの決まり（手元で分かる値）で、別々に決まる。
   * @param {{ issue: boolean, call: boolean, closed?: boolean, view?: boolean }} grant いまの利用者の決まり（書き換えて、changed を呼ぶと、変わったことが届く）。
   *   closed が真なら、札の読みを、作者が「いまは通らない」と断る（受付が、閉まっている）。
   *   view が偽なら、札を、読むことが、許されていない（読める条件が、偽。省くと、許されている）
   * @param {string[]} calls 読みの控え
   */
  const deskOf = (grant, calls) => {
    /** @type {{ changed: () => void }} */
    const world = { changed: () => {} }
    const definition = app('desk', () => {
      const ticket = entity('ticket', fields({ id: id('札の番号') }))
      const grants = state('grants', z.object({ issue: z.boolean(), call: z.boolean(), view: z.boolean().optional() }), { read: () => ({ ...grant }) })
      const tickets = state('tickets', z.array(ticket), {
        when: derived([caller, grants], ([who, held]) => who.identity !== null && held.view !== false),
        read: async () => {
          calls.push('tickets')
          if (grant.closed === true) throw refuse(refusalKind.unavailable, { message: '受付は、閉まっています', code: 'DESK_CLOSED' })
          return []
        },
      })
      const issue = operation('issue', {
        when: derived([caller, grants], ([who, held]) => who.identity !== null && held.issue),
        changes: [tickets],
        run: () => {},
      })
      const call = operation('call', {
        when: derived([caller, grants], ([who, held]) => who.identity !== null && held.call),
        changes: [tickets],
        run: () => {},
      })
      const sync = operation('sync', { changes: [grants], run: () => {} })
      world.changed = () => { void sync.invoke() }
      present(tickets, { name: '札' })
      present(issue, { name: '札を出す' })
      present(call, { name: '札を呼ぶ' })
    })(undefined)
    return { definition, world }
  }
  /**
   * @param {{ issue: boolean, call: boolean, closed?: boolean, view?: boolean }} grant @param {import('./misskey.js').NavigationSettings} navigation @param
   *   {typeof ALPHA | null} [user] @param {boolean} [widget] ウィジェットも、足すか
   */
  const desk = (grant, navigation, user = ALPHA, widget = false) => {
    /** @type {string[]} */
    const calls = []
    const fake = createFakeHost({ origin: 'http://127.0.0.1:1', user })
    const { definition, world } = deskOf(grant, calls)
    misskeyPlugin(fake.host, { follow: fake.follow }).mount(definition, {
      page: { path: '/desk', state: 'tickets' },
      navigation,
      ...(widget ? { widget: { state: 'tickets' } } : {}),
    })
    return { fake, world, calls }
  }
  const settled = () => new Promise((resolve) => { setTimeout(resolve, 0) })

  test('書いた操作のどれかが、いまの利用者に許されているあいだだけ、項目を出す。どれも許されていなければ、隠す。確かめるために、状態は読まない', async () => {
    const shown = async (/** @type {{ issue: boolean, call: boolean }} */ grant) => {
      const { fake, calls } = desk(grant, { operations: ['issue', 'call'] })
      await settled()
      return [fake.navigationShown('/desk'), calls.length]
    }
    assert.deepEqual(await shown({ issue: true, call: true }), [true, 0])
    assert.deepEqual(await shown({ issue: true, call: false }), [true, 0])
    assert.deepEqual(await shown({ issue: false, call: true }), [true, 0])
    assert.deepEqual(await shown({ issue: false, call: false }), [false, 0])
  })

  test('決まりが変わったことが届くと、出し直す（読み込み直さない）', async () => {
    const grant = { issue: true, call: false }
    const { fake, world } = desk(grant, { operations: ['issue', 'call'] })
    await settled()
    assert.equal(fake.navigationShown('/desk'), true)
    grant.issue = false
    world.changed()
    await settled()
    assert.equal(fake.navigationShown('/desk'), false)
    grant.call = true
    world.changed()
    await settled()
    assert.equal(fake.navigationShown('/desk'), true)
  })

  test('書かなければ、この条件は無い（どの操作も許されていなくても、出たまま）。定義に無い操作を書くと、投げる', async () => {
    const { fake } = desk({ issue: false, call: false }, {})
    await settled()
    assert.equal(fake.navigationShown('/desk'), true)
    assert.throws(() => desk({ issue: true, call: true }, { operations: ['close'] }), /navigation\.operations の close という操作が、定義 desk にありません/)
  })

  test('ウィジェットは、その状態が、作者の「いまは通らない」の断りで読めないと分かっているあいだ、隠す（一覧にも、置いた先にも、出ない）。読めれば、出たまま。分かるために、登録のときに 1 度読む', async () => {
    const open = desk({ issue: true, call: true }, {}, ALPHA, true)
    await settled()
    assert.deepEqual([open.fake.widgetShown('tickets'), open.calls], [true, ['tickets']])
    const closed = desk({ issue: true, call: true, closed: true }, {}, ALPHA, true)
    assert.equal(closed.fake.widgetShown('tickets'), true, '初めは、出ている（読めるまで、分からない）')
    await settled()
    assert.deepEqual([closed.fake.widgetShown('tickets'), closed.calls], [false, ['tickets']])
  })

  test('ウィジェットは、その状態を、いまの利用者が、読むことを許されていないあいだも、隠す（読める条件が、呼び出し元のせいで偽）。読みには、行かない。決まりが変わったことが届くと、出し直す', async () => {
    const grant = { issue: true, call: true, view: false }
    const { fake, world, calls } = desk(grant, {}, ALPHA, true)
    await settled()
    assert.deepEqual([fake.widgetShown('tickets'), calls], [false, []])
    grant.view = true
    world.changed()
    await settled()
    assert.equal(fake.widgetShown('tickets'), true)
    grant.view = false
    world.changed()
    await settled()
    assert.equal(fake.widgetShown('tickets'), false)
  })

  test('ログインしていなければ、ウィジェットのための読みは、しない（隠しもしない）', async () => {
    const { fake, calls } = desk({ issue: true, call: true, closed: true }, {}, null, true)
    await settled()
    assert.deepEqual([fake.widgetShown('tickets'), calls], [true, []])
  })
})
