/**
 * 語の一式（段 2）の、済むと成り立つこと（ensures）を、3つのスキーマの道具（zod・valibot・arktype）で書いた、同じ宣言が、コアに、同じに読まれることの仕様。
 * 確かめるのは、条件の読み（1つの値に決まる・いくつかの値のどれか）、排他な操作の組、済んだあとの覚え、もう成り立っているときの断り、関数の形（入力による）。
 * NOTE: ものの名前は、プロセスに1つの表で持つので、道具ごとの宣言は、1つずつ順に組み立てて、使い終えてから、次を組み立てる
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as v from 'valibot'
import { type } from 'arktype'
import { app, exclusiveSetsOf, narrowingsOf, operation, present, state } from '../core/index.js'
import * as zod from './zod.js'
import * as valibot from './valibot.js'
import * as arktype from './arktype.js'

const alpha = { kind: /** @type {const} */ ('person'), client: null, identity: 'alpha' }

/**
 * 道具ごとの、書き方の違う所。outer は、state / operation に渡せる形にする。list・text・flag は、一覧・文字・真偽。
 * lit は、「点いている が その値」と狭めた形。modes は、「明るさ が そのどれか」と狭めた形
 */
const LIBRARIES = [
  {
    library: 'zod',
    parts: zod,
    outer: (schema) => schema,
    list: (item) => z.array(item),
    text: (title) => z.string().meta({ title }),
    flag: (title) => z.boolean().meta({ title }),
    lit: (value) => z.object({ lit: z.literal(value) }),
    modes: (values) => z.object({ mode: z.enum(values) }),
  },
  {
    library: 'valibot',
    parts: valibot,
    outer: valibot.outermost,
    list: (item) => v.array(item),
    text: (title) => v.pipe(v.string(), v.title(title)),
    flag: (title) => v.pipe(v.boolean(), v.title(title)),
    lit: (value) => v.object({ lit: v.literal(value) }),
    modes: (values) => v.object({ mode: v.picklist(values) }),
  },
  {
    library: 'arktype',
    parts: arktype,
    outer: (schema) => schema,
    list: (item) => item.array(),
    text: (title) => type('string').configure({ title }),
    flag: (title) => type('boolean').configure({ title }),
    lit: (value) => type({ lit: value ? 'true' : 'false' }),
    modes: (values) => type({ mode: type.enumerated(...values) }),
  },
]

/** 部屋。明かりの一覧と、明かりの様子（明かりごとに、あとから読む）と、点ける・消す・明るさを替える操作 */
const roomOf = ({ parts, outer, list, text, flag, lit, modes }, world) => app('room', () => {
  const lamp = parts.entity('roomLamp', parts.fields({ id: parts.id('明かりID'), label: text('名前') }), { name: (found) => found.label })
  const lampState = parts.entity(lamp, parts.fields({ id: parts.id('明かりID'), lit: flag('点いている'), mode: parts.choice('明るさ', { low: '弱い', high: '強い', full: '最も強い' }) }))
  const lamps = state('lamps', outer(list(lamp)), { read: () => [{ id: 'l1', label: '机' }, { id: 'l2', label: '棚' }] })
  const glow = state('glow', outer(lampState), {
    input: outer(parts.fields({ lamp: parts.ref(lamp, '明かり') })),
    read: async ({ lamp: pointed }) => { world.reads += 1; return { id: pointed.id, ...world.lamps[pointed.id] } },
  })
  const pointing = (...conditions) => outer(parts.fields({ lamp: parts.ref(lampState, '明かり', ...conditions) }))
  const light = operation('light', {
    input: pointing(lit(false)), changes: [glow], ensures: { lamp: lit(true) },
    run: (input) => { world.lamps[input.lamp.id].lit = true },
  })
  const dark = operation('dark', {
    // 関数の形（入力による）。指した明かりに依らず、消える
    input: pointing(lit(true)), changes: [glow], ensures: { lamp: () => lit(false) },
    run: (input) => { world.lamps[input.lamp.id].lit = false },
  })
  const shift = operation('shift', {
    // どの明るさになるかは、外が決める。弱いか、強いかの、どちらか、としか言えない
    input: pointing(), changes: [glow], ensures: { lamp: modes(['low', 'high']) },
    run: (input) => { world.lamps[input.lamp.id].mode = 'high' },
  })
  present(lamps, { name: '明かり' })
  present(glow, { name: '明かりの様子' })
  present(light, { name: '点ける' })
  present(dark, { name: '消す' })
  present(shift, { name: '明るさを替える' })
})

const worldOf = () => ({ reads: 0, lamps: { l1: { lit: false, mode: 'low' }, l2: { lit: true, mode: 'full' } } })
const finish = async (elements) => {
  let last = null
  for await (const element of elements) last = element
  return last
}

/** 1つの道具で書いた宣言を動かして、コアの読みと、ふるまいを集める */
async function factsOf(library) {
  const world = worldOf()
  const session = roomOf(library, world)(undefined).connect(alpha)
  const views = session.describe()
  const ensuresOf = (name) => views.find((view) => view.name === name).ensures.lamp
  await session.load('glow', { lamp: 'l1' })
  const lit = await finish(session.invoke('light', { lamp: 'l1' }))
  const afterLight = session.loaded('glow', { lamp: 'l1' })
  const readsAfterLight = world.reads
  const again = await finish(session.invoke('light', { lamp: 'l1' }))
  const shifted = await finish(session.invoke('shift', { lamp: 'l1' }))
  const afterShift = session.loaded('glow', { lamp: 'l1' })
  return {
    light: narrowingsOf(ensuresOf('light').condition),
    dark: ensuresOf('dark'),
    // NOTE: どれか、の値の並びは、道具によって違う（arktype は、並べ替えて出す）。集まりとして同じことを確かめるので、並びを揃える
    shift: narrowingsOf(ensuresOf('shift').condition).map((narrowing) => (narrowing.kind === 'oneOf' ? { ...narrowing, values: narrowing.values.toSorted() } : narrowing)),
    exclusive: exclusiveSetsOf(views),
    lit: 'error' in lit ? lit.error.code : null,
    // 点けたあとの覚え: 点いているは、決まった値に書き換わる（明るさは、決まらないので、覚えは古くなる）
    afterLight: [afterLight.value.lit, afterLight.stale, readsAfterLight],
    again: [again.error.code, again.error.message],
    shifted: 'error' in shifted ? shifted.error.code : null,
    afterShift: afterShift.stale,
  }
}

describe('済むと成り立つこと（ensures）の、3つのスキーマの道具での読み', () => {
  describe('基本', () => {
    test('zod で書いた条件: 1つの値に決まる条件は equals、いくつかのどれかは oneOf、関数の形は「入力による」と読まれる', async () => {
      const facts = await factsOf(LIBRARIES[0])

      assert.deepEqual(facts.light, [{ kind: 'equals', key: 'lit', value: true }])
      assert.deepEqual(facts.shift, [{ kind: 'oneOf', key: 'mode', values: ['high', 'low'] }])
      assert.deepEqual(facts.dark, { byInput: true })
      assert.deepEqual(facts.exclusive, [{ entity: 'roomLamp', key: 'lit', members: [{ operation: 'light', field: 'lamp' }, { operation: 'dark', field: 'lamp' }] }])
    })

    test('zod で書いた宣言のふるまい: 点けると、覚えの「点いている」が真になる。もう一度点けると、もう済んでいる、で断る。明るさを替えると、覚えは、まだ分からない、に戻る', async () => {
      const facts = await factsOf(LIBRARIES[0])

      assert.deepEqual([facts.lit, facts.afterLight, facts.shifted, facts.afterShift], [null, [true, true, 1], null, true])
      assert.equal(facts.again[0], 'already_done')
    })
  })

  describe('通常: 道具が違っても、同じ読み', () => {
    for (const library of LIBRARIES.slice(1)) {
      test(`${library.library} で書いた同じ宣言は、条件の読み・排他な操作の組・済んだあとの覚え・断りの種類と文言が、zod のときと同じ`, async () => {
        const expected = await factsOf(LIBRARIES[0])

        assert.deepEqual(await factsOf(library), expected)
      })
    }
  })
})
