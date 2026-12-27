/**
 * 配置の規則の仕様。関係（まとまりと、表に書いた「ためにある」）と、宣言から読める関係（付き方と、まとまりどうしの前提）と、いまの状態から、
 * 呼び出し元ごとの区画の並びが決まる。どの規則も、宣言と関係を書いた定義の、Session の arrange() で確かめる。
 * 関係の書き方と例外は app.relations.test.js が、表の形の読み取りは table.test.js が確かめる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { actor, app, caller, derived, group, itemKey, operation, present, relate, relations, reread, state, supports, target } from './index.js'
import { entity, ref } from '../schema/zod.js'

const person = { kind: 'person', client: null, identity: null }
const agent = { kind: 'agent', client: null, identity: null }

const rows = z.array(z.object({ id: z.string().meta({ ...itemKey }) }))
/**
 * 一覧の要素の形を、ものとして宣言する。指すのは、必ず、もの。同じ形の一覧が2つあっても、「この一覧の項目」は、一覧ごとに、別の名前のものとして宣言する
 * @param {string} name ものの名前
 */
const rowOf = (name) => entity(name, z.object({ id: z.string().meta({ ...itemKey }) }))
/** @param {ReturnType<typeof rowOf>} thing ものを1つ指す入力 */
const pointingAt = (thing) => z.object({ row: ref(thing, '行') })

/**
 * 図書の貸し出しを模したアプリ。present の順は、宣言の下に並べたとおり。
 * books（一覧）、lend（books の項目を指す）、swap（books の項目を2つ指す）、refresh（books を読み直すだけ）、
 * count（books から derived）、total（books と members から derived）、members（一覧）、sync（books と members を読み直すだけ）、
 * search（入力があって books を読み直すだけ）、audit（何も変えず、何も読み直さない）、register（members を変える）、
 * secret（agent にだけ見せる状態）、peek（agent にだけ見せる、secret を読み直すだけの操作）
 */
const library = app('library', () => {
  const book = rowOf('book')
  const books = state('books', z.array(book), { read: () => [] })
  const members = state('members', rows, { read: () => [] })
  const secret = state('secret', z.string(), { read: () => '' })
  const count = state('count', z.int(), { read: derived([books], ([items]) => /** @type {unknown[]} */ (items).length) })
  const total = state('total', z.int(), { read: derived([books, members], ([left, right]) => /** @type {unknown[]} */ (left).length + /** @type {unknown[]} */ (right).length) })
  const outside = target('outside')
  const lend = operation('lend', { input: pointingAt(book), changes: [books], run: () => {} })
  const swap = operation('swap', { input: z.object({ from: ref(book, '元'), to: ref(book, '先') }), changes: [books], run: () => {} })
  const refresh = operation('refresh', { changes: [reread(books)], run: () => {} })
  const sync = operation('sync', { changes: [reread(books), reread(members)], run: () => {} })
  const search = operation('search', { input: z.object({ word: z.string() }), changes: [reread(books)], run: () => {} })
  const audit = operation('audit', { changes: [], run: () => {} })
  const register = operation('register', { changes: [members, outside, reread(books)], run: () => {} })
  const peek = operation('peek', { changes: [reread(secret)], run: () => {} })

  present(lend, { name: '貸す' })
  present(books, { name: '本' })
  present(swap, { name: '入れ替える' })
  present(refresh, { name: '読み直す' })
  present(count, { name: '冊数' })
  present(total, { name: '合計' })
  present(members, { name: '会員' })
  present(sync, { name: '同期' })
  present(search, { name: '探す' })
  present(audit, { name: '監査' })
  present(register, { name: '登録' })
  present(secret, { to: [actor.agent], name: '内緒' })
  present(peek, { to: [actor.agent], name: '覗く' })
})

/** library に build の関係を付けて組み立て、caller の配置を読む */
const arrangedBy = (build, caller = person) => relations(library, build)(undefined).connect(caller).arrange()
/** @param {{ name: string | null }[]} zones @param {string | null} name */
const zoneOf = (zones, name) => zones.find((zone) => zone.name === name)
/** @param {{ name: string | null }[]} zones 名前のある最初の区画 */
const named = (zones) => zones.find((zone) => zone.name !== null)
/** 区画の中の置き方を、「原子（付いた原子@付き方, …）」の並びにする */
const layoutOf = (zone) => zone.items.map((item) => (item.attached.length === 0
  ? item.name
  : `${item.name}(${item.attached.map((attachment) => `${attachment.name}@${attachment.at}`).join(', ')})`))

describe('配置（Session の arrange）', () => {
  describe('基本', () => {
    test('区画は、名前・名前を借りた原子・ためにあるか・待たれているか・役目を果たし終えたか・主な操作・それを強調するか・置く原子の並びを持つ、ただのデータで返る', () => {
      const zones = arrangedBy((a) => {
        const lending = group([a.lend, a.books, a.refresh], { name: '貸し出し' })
        const people = group([a.members, a.register], { name: '会員の管理' })
        relate`      | ${lending}
         ${people}   | ${supports}`
      })

      assert.deepEqual(zones.slice(0, 1), [{
        name: '貸し出し',
        nameFrom: null,
        supporting: false,
        awaited: false,
        fulfilled: false,
        primary: null,
        emphasized: false,
        // 第6版: ものの操作（lend・swap）は、まとまりに書いたかに依らず、そのものを含む状態に、ほかの付いた原子のあとに付く。2つ指す操作（swap）は、1つ目の入力のものに付く
        items: [{ name: 'books', attached: [{ name: 'refresh', at: 'whole' }, { name: 'lend', at: 'each' }, { name: 'swap', at: 'each' }] }],
      }])
      assert.deepEqual(zones.at(-1), {
        name: '会員の管理',
        nameFrom: null,
        supporting: true,
        awaited: false,
        fulfilled: false,
        primary: 'register',
        emphasized: false,
        items: [{ name: 'members', attached: [] }, { name: 'register', attached: [] }],
      })
      assert.deepEqual(JSON.parse(JSON.stringify(zones)), zones, 'JSON にして戻しても同じ（関数や独自の型を含まない）')
    })

    test('読むたびに新しい配列を返し、返した値を書き換えても、次に読む配置は変わらない', () => {
      const session = relations(library, (a) => { group([a.books], { name: '本棚' }) })(undefined).connect(person)

      const first = session.arrange()
      named(first).name = '書き換えた'
      named(first).items.length = 0

      assert.deepEqual([named(session.arrange()).name, layoutOf(named(session.arrange()))], ['本棚', ['books(lend@each, swap@each)']])
    })
  })

  describe('規則1 区画: まとまり1つが区画1つ', () => {
    test('まとまりごとに区画ができ、どのまとまりにも入っていない原子は、名前の無い区画に集まる', () => {
      const zones = arrangedBy((a) => {
        group([a.books, a.lend], { name: '貸し出し' })
        group([a.members], { name: '会員の管理' })
      })

      assert.deepEqual(zones.map((zone) => zone.name), ['貸し出し', null, '会員の管理'])
      // 第6版: swap（本を2つ指す）は、ものの操作として、books の各項目に付くので、名前の無い区画には出ない
      assert.deepEqual(zoneOf(zones, null).items.map((item) => item.name), ['refresh', 'count', 'total', 'sync', 'search', 'audit', 'register'])
    })

    test('すべての原子がまとまりに入っていれば、名前の無い区画はできない', () => {
      const zones = arrangedBy((a) => {
        group([a.lend, a.books, a.swap, a.refresh, a.count, a.total, a.members, a.sync, a.search, a.audit, a.register], { name: 'すべて' })
      })

      assert.deepEqual(zones.map((zone) => zone.name), ['すべて'])
    })

    test('中身が1つもその呼び出し元に見えないまとまりは、区画にならず、見える呼び出し元には区画になる', () => {
      const build = (a) => {
        group([a.books], { name: '本棚' })
        group([a.secret, a.peek], { name: '内緒の棚' })
      }

      assert.equal(zoneOf(arrangedBy(build, person), '内緒の棚'), undefined)
      assert.deepEqual(layoutOf(zoneOf(arrangedBy(build, agent), '内緒の棚')), ['secret(peek@whole)'])
    })

    test('中身の一部だけが見えるまとまりは、見える原子だけの区画になる', () => {
      const zones = arrangedBy((a) => { group([a.books, a.secret], { name: '本棚' }) })

      assert.deepEqual(layoutOf(zoneOf(zones, '本棚')), ['books(lend@each, swap@each)'])
    })
  })

  describe('名前を省いたまとまり: どこにも付いていない中身が1つだけなら、その原子の名前を借りる', () => {
    test('見えている中身が状態1つなら、その状態の present の名前が区画の名前になり、借りた原子の名前が分かる', () => {
      const zones = arrangedBy((a) => { group([a.members]) })

      assert.deepEqual(zones.map((zone) => [zone.name, zone.nameFrom]).at(-1), ['会員', 'members'])
    })

    test('中身に操作があっても、すべて状態に付いて、付いていない中身が状態1つになれば、その状態の名前を借りる', () => {
      const zones = arrangedBy((a) => { group([a.lend, a.books, a.refresh, a.count]) })

      assert.deepEqual([zones[0].name, zones[0].nameFrom, layoutOf(zones[0])], ['本', 'books', ['books(refresh@whole, count@whole, lend@each, swap@each)']])
    })

    test('付いていない中身が操作1つなら、その操作の present の名前を借りる', () => {
      const zones = arrangedBy((a) => { group([a.audit]) })

      assert.deepEqual(zones.map((zone) => [zone.name, zone.nameFrom]).at(-1), ['監査', 'audit'])
    })

    test('付いていない中身が2つ以上あると、名前の無い区画になり、どのまとまりにも入っていない原子の区画とは別の区画になる', () => {
      const zones = arrangedBy((a) => { group([a.members, a.register]) })

      assert.deepEqual(zones.map((zone) => [zone.name, zone.nameFrom, zone.items.length]), [[null, null, 5], [null, null, 2]])
    })

    test('その呼び出し元に見えている中身で数えるので、見える中身が1つの呼び出し元だけが名前を借りる', () => {
      const build = (a) => { group([a.members, a.secret]) }

      assert.deepEqual(arrangedBy(build, person).at(-1).name, '会員')
      assert.deepEqual(arrangedBy(build, agent).map((zone) => zone.name).includes('会員'), false)
    })

    test('名前を書いたまとまりは、中身が1つでも、書いた名前のままで、借りた原子は無い', () => {
      const zones = arrangedBy((a) => { group([a.members], { name: '名簿' }) })

      assert.deepEqual(zones.map((zone) => [zone.name, zone.nameFrom]).at(-1), ['名簿', null])
    })

    test('どのまとまりにも入っていない原子が1つだけでも、その区画は名前を借りない', () => {
      const zones = arrangedBy((a) => {
        group([a.lend, a.books, a.swap, a.refresh, a.count, a.total, a.sync, a.search, a.audit, a.register], { name: 'ほか' })
      })

      assert.deepEqual(zones.map((zone) => [zone.name, zone.nameFrom, layoutOf(zone)]).at(-1), [null, null, ['members']])
    })
  })

  describe('絞り込み', () => {
    /**
     * 窓口を模したアプリ。present の順は、宣言の下に並べたとおり。
     * 操作の実行条件は、needs に並べた状態が、どれも済んでいること（derived）。済んでいる = 文字列や一覧なら空でない、真偽なら真。
     * 既定では、submit・stamp（forms の項目を指す）・recount（forms を読み直すだけ）は account に、print は power に依る。
     * 状態を変える操作: signIn は account を、submit と stamp は forms を、print は pages を、audit は ledger を変える。recount は forms を読み直す。
     * power（電源）を変える操作は無い。power・pages・ledger は present しない。
     * signIn はいつでも実行できる。fragile は、実行条件を確かめると例外になる。staffOnly は、呼び出し元に依る実行条件で、agent だけが実行できる。
     * audit は agent にだけ見せる。signedIn と printing は、account と power の最初の値
     */
    const office = app('office', (/** @type {{ signedIn?: boolean, printing?: boolean, needs?: Record<string, string[]> }} */ options) => {
      const flags = { signedIn: options.signedIn ?? false, printing: options.printing ?? false, submitted: false, printed: false, audited: false }
      /** @type {Record<string, string[]>} */
      const needs = { submit: ['account'], stamp: ['account'], recount: ['account'], print: ['power'], fragile: [], audit: [], ...options.needs }
      const form = rowOf('form')
      const states = {
        forms: state('forms', z.array(form), { read: () => (flags.submitted ? [{ id: 'form-1' }] : []) }),
        account: state('account', z.string(), { read: () => (flags.signedIn ? 'someone' : '') }),
        guide: state('guide', z.string(), { read: () => '' }),
        power: state('power', z.boolean(), { read: () => flags.printing }),
        pages: state('pages', z.boolean(), { read: () => flags.printed }),
        ledger: state('ledger', z.boolean(), { read: () => flags.audited }),
      }
      /** @param {string} name 操作の名前 @param {(values: unknown[]) => boolean} [compute] */
      const met = (name, compute = (values) => values.every((value) => (Array.isArray(value) ? value.length > 0 : Boolean(value)))) => derived(needs[name].map((key) => states[key]), compute)
      const submit = operation('submit', { input: z.object({ text: z.string() }), when: met('submit'), changes: [states.forms], run: () => { flags.submitted = true } })
      const stamp = operation('stamp', { input: pointingAt(form), when: met('stamp'), changes: [states.forms], run: () => {} })
      const recount = operation('recount', { when: met('recount'), changes: [reread(states.forms)], run: () => {} })
      const signIn = operation('signIn', { changes: [states.account], run: () => { flags.signedIn = true } })
      const print = operation('print', { when: met('print'), changes: [states.pages], run: () => { flags.printed = true } })
      const fragile = operation('fragile', { when: met('fragile', () => { throw new Error('確かめられない') }), changes: [], run: () => {} })
      const staffOnly = operation('staffOnly', { when: derived([caller], ([who]) => who.kind === 'agent'), changes: [], run: () => {} })
      const audit = operation('audit', { when: met('audit'), changes: [states.ledger], run: () => { flags.audited = true } })
      present(submit, { name: '出す' })
      present(states.forms, { name: '書類' })
      present(stamp, { name: '押印' })
      present(recount, { name: '数え直す' })
      present(signIn, { name: '受付' })
      present(states.account, { name: '利用者' })
      present(print, { name: '印刷' })
      present(states.guide, { name: '案内' })
      present(fragile, { name: '壊れ物' })
      present(staffOnly, { name: '係員用' })
      present(audit, { to: [actor.agent], name: '監査' })
    })

    /**
     * office に build の関係を付けて組み立て、caller として接続する。
     * @param {(a: Record<string, unknown>) => void} build
     * @param {{ signedIn?: boolean, printing?: boolean, needs?: Record<string, string[]> }} [options] needs は、操作ごとの、依る状態の名前（既定を上書きする）
     */
    const officeBy = (build, options = {}, caller = person) => relations(office, build)(options).connect(caller)
    /** @param {{ name: string | null }[]} zones 名前のある区画の、名前から種類へ */
    const kindsOf = (zones) => Object.fromEntries(zones.filter((zone) => zone.name !== null)
      .map((zone) => [zone.name, ['supporting', 'awaited', 'fulfilled'].filter((kind) => zone[kind]).join('+')]))
    /** @param {{ name: string | null }[]} zones 名前のある区画の名前。配置の順 */
    const orderOf = (zones) => zones.map((zone) => zone.name).filter((name) => name !== null)
    /** @param {{ primary: string | null, emphasized: boolean }[]} zones 強調する主な操作 */
    const emphasizedOf = (zones) => zones.filter((zone) => zone.emphasized).map((zone) => zone.primary)

    /** 手続きと受付。手続きの操作は、受付の signIn が変える account に依るので、手続きは、受付を前提にする（表には書かない） */
    const pair = (a) => {
      group([a.submit, a.forms], { name: '手続き' })
      group([a.signIn, a.account], { name: '受付' })
    }
    /** 手続き（work）は受付（desk）が済むまで使えず（宣言から読む）、受付は手続きのためにある（表）。misskey のタイムラインと接続と同じ形 */
    const gated = (a) => {
      const work = group([a.submit, a.forms, a.stamp, a.recount], { name: '手続き' })
      const desk = group([a.signIn, a.account], { name: '受付' })
      relate`      | ${work}
       ___________ + ___________
       ${desk}     | ${supports}
      `
    }

    describe('まとまりどうしの前提: 宣言から読む。まとまりの見えている操作が依る状態を、別のまとまりの見えている操作が変える', () => {
      test('表を書かなくても、操作の実行条件（derived）が依る状態を、別のまとまりの操作が変えると、そのまとまりを前提にする', () => {
        assert.deepEqual(kindsOf(officeBy(pair).arrange()), { 受付: 'awaited', 手続き: '' })
      })

      test('実行条件が依る状態を変える操作が、どのまとまりにも無ければ、前提は無い', () => {
        assert.deepEqual(kindsOf(officeBy(pair, { needs: { submit: ['power'] } }).arrange()), { 手続き: '', 受付: '' })
      })

      test('実行条件が関数の操作と、実行条件の無い操作は、状態に依らないので、前提を作らない', () => {
        const zones = officeBy((a) => {
          group([a.staffOnly], { name: '係員の窓口' })
          group([a.signIn, a.account], { name: '受付' })
        }).arrange()

        assert.deepEqual(kindsOf(zones), { 受付: '', 係員の窓口: '' })
      })

      test('そのまま変える操作も、読み直すだけ（reread）の操作も、状態を変える操作として数える', () => {
        const build = (a) => {
          group([a.fragile], { name: '壊れ物' })
          group([a.recount], { name: '数え直し' })
          group([a.submit], { name: '提出' })
        }

        assert.deepEqual(kindsOf(officeBy(build, { needs: { fragile: ['forms'], recount: [], submit: [] } }).arrange()), { 数え直し: 'awaited', 提出: 'awaited', 壊れ物: '' })
      })

      test('実行条件が依る状態が、ほかの状態から derived で決まるなら、元の状態を変える操作のまとまりも、前提になる', async () => {
        const relay = app('relay', () => {
          let loaded = false
          const source = state('source', z.boolean(), { read: () => loaded })
          const ready = state('ready', z.boolean(), { read: derived([source], ([value]) => value) })
          const settled = state('settled', z.boolean(), { read: derived([ready], ([value]) => value) })
          const use = operation('use', { when: derived([settled], ([value]) => value), changes: [], run: () => {} })
          const load = operation('load', { changes: [reread(source)], run: () => { loaded = true } })
          present(use, { name: '使う' })
          present(load, { name: '読み込む' })
        })
        const session = relations(relay, (a) => {
          group([a.use], { name: '利用' })
          group([a.load], { name: '読み込み' })
        })(undefined).connect(person)

        const before = [kindsOf(session.arrange()), emphasizedOf(session.arrange())]
        await Array.fromAsync(session.invoke('load'))

        assert.deepEqual(before, [{ 読み込み: 'awaited', 利用: '' }, ['load']])
        assert.deepEqual([kindsOf(session.arrange()), emphasizedOf(session.arrange())], [{ 利用: '', 読み込み: '' }, ['use']])
      })

      test('同じまとまりの中の操作どうしは数えない（自分自身を前提にしない）ので、前提にされた区画として強調を外されることも無い', () => {
        const zones = officeBy((a) => { group([a.stamp, a.forms, a.signIn, a.account], { name: '窓口' }) }).arrange()

        assert.deepEqual([kindsOf(zones), emphasizedOf(zones)], [{ 窓口: '' }, ['signIn']])
      })

      test('どのまとまりにも入っていない原子の区画は、前提を持たず、前提にもされない', () => {
        const onlyWork = officeBy((a) => { group([a.submit, a.forms], { name: '手続き' }) }).arrange()
        const onlyDesk = officeBy((a) => { group([a.signIn, a.account], { name: '受付' }) }).arrange()

        assert.deepEqual(onlyWork.map((zone) => [zone.name, zone.awaited]), [['手続き', false], [null, false]])
        assert.deepEqual(onlyDesk.map((zone) => [zone.name, zone.awaited]), [[null, false], ['受付', false]])
      })

      test('その呼び出し元に見えていない操作は、区画が見えていても数えないので、見える呼び出し元にだけ、前提になる', () => {
        const build = (a) => {
          group([a.submit, a.forms], { name: '手続き' })
          group([a.audit, a.guide], { name: '案内と監査' })
        }
        const options = { needs: { submit: ['ledger'] } }

        assert.deepEqual(kindsOf(officeBy(build, options, person).arrange()), { 手続き: '', 案内と監査: '' })
        assert.deepEqual(kindsOf(officeBy(build, options, agent).arrange()), { 案内と監査: 'awaited', 手続き: '' })
      })

      test('ためにある相手を、前提にもしている（同じ向き）と書いても、例外にならず、どちらも読まれる', () => {
        const zones = officeBy((a) => {
          const work = group([a.submit, a.forms], { name: '手続き' })
          const desk = group([a.signIn, a.account], { name: '受付' })
          relate` | ${desk}
           ${work} | ${supports}`
        }).arrange()

        assert.deepEqual(kindsOf(zones), { 受付: 'awaited', 手続き: 'supporting' })
      })

      describe('前提が輪になるとき（宣言から読む前提は、輪になりうる）', () => {
        /** 手続きは印刷機を（submit が pages に依る）、印刷機は手続きを（print が forms に依る）前提にする */
        const circular = { submit: ['pages'], print: ['forms'] }

        test('2つのまとまりが互いを前提にしても、例外にならず、たどり終わって、どちらも待たれ、順は present の順のままになる', () => {
          const zones = officeBy((a) => {
            group([a.print], { name: '印刷機' })
            group([a.submit, a.forms], { name: '手続き' })
          }, { needs: circular }).arrange()

          assert.deepEqual(kindsOf(zones), { 手続き: 'awaited', 印刷機: 'awaited' })
          assert.deepEqual(orderOf(zones), ['手続き', '印刷機'])
          assert.deepEqual(emphasizedOf(zones), [], 'どちらも、いま使えないので、強調するものは無い')
        })

        test('3つのまとまりを一巡りする前提でも、たどり終わって、順は present の順のままになる', () => {
          const zones = officeBy((a) => {
            group([a.audit], { name: '監査室' })
            group([a.print], { name: '印刷機' })
            group([a.submit, a.forms], { name: '手続き' })
          }, { needs: { submit: ['pages'], print: ['ledger'], audit: ['forms'] } }, agent).arrange()

          assert.deepEqual(kindsOf(zones), { 手続き: 'awaited', 印刷機: 'awaited', 監査室: 'awaited' })
          assert.deepEqual(orderOf(zones), ['手続き', '印刷機', '監査室'])
        })

        test('輪に入っている前提は、順には使わず、輪の外への前提だけで深さが決まる。待たれているかと強調は、輪でも同じ規則で決まる', () => {
          const zones = officeBy((a) => {
            group([a.submit, a.forms], { name: '手続き' })
            group([a.signIn, a.account], { name: '受付' })
            group([a.print], { name: '印刷機' })
            group([a.fragile], { name: '壊れ物' })
          }, { needs: { ...circular, submit: ['pages', 'account'], fragile: ['forms'] } }).arrange()

          // 手続きは、輪の相手（印刷機）と、輪の外の受付を前提にする。輪の前提は数えないので、深さは 1（受付の次）。
          // 印刷機は、輪の相手（手続き）しか前提にしないので、深さ 0。手続きは、present が先でも、受付と印刷機の後ろになる
          assert.deepEqual(kindsOf(zones), { 受付: 'awaited', 印刷機: 'awaited', 手続き: 'awaited', 壊れ物: '' })
          assert.deepEqual(orderOf(zones), ['受付', '印刷機', '手続き', '壊れ物'])
          assert.deepEqual(emphasizedOf(zones), ['signIn'], '待たれていて、いま使えるのは、受付だけ')
        })

        test('輪になっていても、片方がいま使えれば進められ、済んだ後は、輪のどちらも前提にされているので、どの主な操作も強調されない', async () => {
          // 窓口は印刷機を（recount が pages に依る）、印刷機は窓口を（print が account に依る）前提にする。
          // 第6版: 前は、stamp（書類を指す操作）で書いていた。ものの操作は、区画の原子に入らず、その実行条件は、まとまりの前提に数えないので、recount に替えた
          const session = officeBy((a) => {
            group([a.signIn, a.account, a.recount, a.forms], { name: '窓口' })
            group([a.print], { name: '印刷機' })
          }, { printing: true, needs: { recount: ['pages'], print: ['account'] } })

          const before = [kindsOf(session.arrange()), emphasizedOf(session.arrange())]
          await Array.fromAsync(session.invoke('signIn'))

          assert.deepEqual(before, [{ 窓口: 'awaited', 印刷機: '' }, ['signIn']])
          assert.deepEqual([kindsOf(session.arrange()), emphasizedOf(session.arrange())], [{ 窓口: '', 印刷機: '' }, []])
        })
      })
    })

    describe('待たれている区画: ある見えている区画がこの区画を前提にしていて、その区画がいま使えない', () => {
      test('前提にしている区画がいま使えないと、前提にされた区画は待たれている', () => {
        assert.deepEqual(kindsOf(officeBy(gated).arrange()), { 受付: 'supporting+awaited', 手続き: '' })
      })

      test('前提にしている区画がいま使えると、前提にされた区画は待たれていない', () => {
        assert.equal(officeBy(gated, { signedIn: true }).arrange().some((zone) => zone.awaited), false)
      })

      test('ためにある関係を書いていない区画も、前提にされていれば、待たれる', () => {
        assert.deepEqual(kindsOf(officeBy(pair).arrange()), { 受付: 'awaited', 手続き: '' })
      })
    })

    describe('ためにある区画: ある見えている区画のためにある', () => {
      for (const signedIn of [false, true]) {
        test(`supports を書いた行の区画は、相手がいま使え${signedIn ? 'ても' : 'なくても'}、ためにある区画になる`, () => {
          const zones = officeBy((a) => {
            const work = group([a.submit, a.forms], { name: '手続き' })
            const printer = group([a.print], { name: '印刷機' })
            relate` | ${work}
             ${printer} | ${supports}`
          }, { signedIn }).arrange()

          assert.deepEqual(kindsOf(zones), { 手続き: '', 印刷機: 'supporting' })
        })
      }
    })

    describe('役目を果たし終えた区画: 「相手のためにある」「相手がこの区画を前提にしている」「相手はいま使える」が揃い、かつ、待たれていない', () => {
      /** 受付と手続きの間に、ためにある関係を書くかを選んで組み立てる @param {boolean} supporting */
      const between = (supporting) => (a) => {
        const work = group([a.submit, a.forms], { name: '手続き' })
        const desk = group([a.signIn, a.account], { name: '受付' })
        if (supporting) {
          relate` | ${work}
           ${desk} | ${supports}`
        }
      }
      for (const [supporting, required, usable, expected] of [
        [true, true, true, 'supporting+fulfilled'],
        [true, true, false, 'supporting+awaited'],
        [true, false, true, 'supporting'],
        [true, false, false, 'supporting'],
        [false, true, true, ''],
        [false, true, false, 'awaited'],
        [false, false, true, ''],
      ]) {
        test(`ためにある=${supporting}・前提にされている=${required}・相手がいま使える=${usable} のとき、受付は「${expected}」になる`, () => {
          // 前提にされている: 手続きの submit が、受付の変える account に依る。されていない: 変える操作の無い power に依る
          const options = { signedIn: usable, printing: usable, needs: { submit: [required ? 'account' : 'power'] } }

          assert.equal(kindsOf(officeBy(between(supporting), options).arrange())['受付'], expected)
        })
      }

      test('ためにある相手と、前提にしている相手が別の区画だと、3つが揃わないので、役目を果たし終えた区画にならない', () => {
        const zones = officeBy((a) => {
          const work = group([a.submit, a.forms], { name: '手続き' })
          group([a.print], { name: '印刷機' })
          const desk = group([a.signIn, a.account], { name: '受付' })
          relate`      | ${work}
           ${desk}     | ${supports}
          `
        }, { signedIn: true, printing: true, needs: { submit: [], print: ['account'] } }).arrange()

        assert.deepEqual(kindsOf(zones), { 手続き: '', 印刷機: '', 受付: 'supporting' })
      })

      test('ある相手について3つが揃っていても、別の区画から待たれていれば、役目を果たし終えた区画にならない', () => {
        const zones = officeBy((a) => {
          const work = group([a.submit, a.forms], { name: '手続き' })
          group([a.print], { name: '印刷機' })
          const desk = group([a.signIn, a.account], { name: '受付' })
          relate`      | ${work}
           ${desk}     | ${supports}
          `
        }, { signedIn: true, printing: false, needs: { print: ['account', 'power'] } }).arrange()

        assert.deepEqual(kindsOf(zones), { 受付: 'supporting+awaited', 手続き: '', 印刷機: '' })
      })
    })

    describe('相手の区画が見えていない関係（表の supports も、宣言から読む前提も）は、無いものとして扱う', () => {
      /** 監査室（agent にだけ見える）は受付を前提にし（audit が account に依る）、受付は監査室のためにある */
      const build = (a) => {
        const desk = group([a.signIn, a.account], { name: '受付' })
        const hidden = group([a.audit], { name: '監査室' })
        group([a.guide], { name: '案内板' })
        relate`      | ${hidden}
         ${desk}     | ${supports}
        `
      }
      const options = { signedIn: true, needs: { audit: ['account'] } }

      test('相手が見えない呼び出し元では、ためにある区画にも、役目を果たし終えた区画にもならない', () => {
        assert.deepEqual(kindsOf(officeBy(build, options, person).arrange()), { 受付: '', 案内板: '' })
      })

      test('相手が見える呼び出し元では、同じ関係が効く', () => {
        assert.deepEqual(kindsOf(officeBy(build, options, agent).arrange()), { 受付: 'supporting+fulfilled', 案内板: '', 監査室: '' })
      })

      test('相手が見えていない前提は、前提の深さに数えず、相手が見える呼び出し元でだけ、前提を持つ区画が深くなって後ろへ回る', () => {
        /** 壊れ物は、手続きと受付を前提にする。手続きは、監査室を前提にする */
        const chained = (a) => {
          group([a.submit, a.forms], { name: '手続き' })
          group([a.signIn, a.account], { name: '受付' })
          group([a.audit], { name: '監査室' })
          group([a.fragile], { name: '壊れ物' })
        }
        const needs = { fragile: ['forms', 'account'], submit: ['ledger'] }

        assert.deepEqual(orderOf(officeBy(chained, { needs }, person).arrange()), ['手続き', '受付', '壊れ物'])
        assert.deepEqual(orderOf(officeBy(chained, { needs }, agent).arrange()), ['受付', '監査室', '手続き', '壊れ物'])
      })

      test('相手が見えていない前提は、「前提にされている」に数えず、相手が見える呼び出し元でだけ、前提にされた区画の主な操作が強調されなくなる', () => {
        const required = (a) => {
          group([a.signIn, a.account], { name: '受付' })
          group([a.audit], { name: '監査室' })
        }

        assert.deepEqual(emphasizedOf(officeBy(required, options, person).arrange()), ['signIn'])
        assert.deepEqual(emphasizedOf(officeBy(required, options, agent).arrange()), ['audit'])
      })
    })

    // 第6版: 項目を指す操作は、ものの操作になった。ものの操作は、ものの所に付き、区画の原子に入らないので、使えるかにも、まとまりの前提にも数えない
    describe('まとまりがいま使えるか: 区画の操作（ものの操作を除く）が、1つでも実行できる', () => {
      /**
       * members のまとまり（手続き）が、受付を前提にする。まとまりが使えなければ、受付が待たれる。
       * 前提は、members の操作のうち、account に依るもの（submit・stamp・recount）から読まれる
       */
      const requiredBy = (...members) => (a) => {
        group(members.map((name) => a[name]), { name: '手続き' })
        group([a.signIn, a.account], { name: '受付' })
      }
      /** @param {ReturnType<typeof officeBy>} session 手続きのまとまりが、いま使えるか */
      const usable = (session) => !session.arrange().find((zone) => zone.name === '受付').awaited

      test('項目を指さない操作が、どれも実行できないと、使えない', () => {
        assert.equal(usable(officeBy(requiredBy('submit', 'print', 'forms'))), false)
      })

      test('項目を指さない操作が、1つでも実行できれば、使える', () => {
        assert.equal(usable(officeBy(requiredBy('submit', 'print', 'forms'), { printing: true })), true)
      })

      test('状態に付く、読み直すだけの操作も、項目を指さない操作として数える', () => {
        assert.deepEqual([usable(officeBy(requiredBy('forms', 'recount'))), usable(officeBy(requiredBy('forms', 'recount'), { signedIn: true }))], [false, true])
      })

      test('ものの操作しか無いまとまりは、その操作が実行できなくても、使えるものとして扱う。ものの操作の実行条件は、まとまりの前提にも数えない', () => {
        const session = officeBy(requiredBy('forms', 'stamp'))

        // 第6版で変わった所: 前は、stamp の実行条件（account に依る）から、受付が前提にされ、受付の主な操作は強調されなかった（偽）
        assert.deepEqual([usable(session), session.arrange().find((zone) => zone.name === '受付').emphasized], [true, true], '受付は、前提にされなくなった')
      })

      test('ものの操作が実行できなくても、区画の操作の判定だけで決まる', () => {
        // 手続きは、print（account と power に依る）から、受付を前提にする。stamp は、pages に依るので、どちらの場合も実行できない
        const needs = { stamp: ['pages'], print: ['account', 'power'] }

        assert.deepEqual([
          usable(officeBy(requiredBy('forms', 'stamp', 'print'), { needs })),
          usable(officeBy(requiredBy('forms', 'stamp', 'print'), { needs, signedIn: true, printing: true })),
        ], [false, true])
      })

      test('操作が1つも無い（状態だけの）まとまりは、前提を持たず、ほかの区画を待たせない', () => {
        assert.equal(usable(officeBy(requiredBy('forms', 'guide'))), true)
      })

      test('その呼び出し元に見えていない操作は数えないので、見える操作が実行できない呼び出し元にだけ、使えない', () => {
        // 前提は、print（account にも依らせる）から読まれる
        const options = { needs: { print: ['account', 'power'] } }

        assert.deepEqual([usable(officeBy(requiredBy('print', 'audit'), options, person)), usable(officeBy(requiredBy('print', 'audit'), options, agent))], [false, true])
      })

      test('実行条件が呼び出し元を見る操作は、呼び出し元ごとに決まる', () => {
        // 前提は、recount（account に依る）から読まれる。recount は、どちらの呼び出し元にも、実行できない
        assert.deepEqual([usable(officeBy(requiredBy('recount', 'staffOnly'), {}, person)), usable(officeBy(requiredBy('recount', 'staffOnly'), {}, agent))], [false, true])
      })

      test('実行条件を確かめると例外になる操作は、実行できないものとして数える（Session の can と同じ判定）', () => {
        const session = officeBy(requiredBy('recount', 'fragile'))

        assert.deepEqual([usable(session), session.can('fragile'), session.can('recount')], [false, false, false])
      })

      test('どの操作でも、いま実行できるかは、Session の can が返す値と一致する', () => {
        for (const flags of [{}, { signedIn: true }, { printing: true }, { signedIn: true, printing: true }]) {
          for (const name of ['submit', 'recount', 'print']) {
            // 第6版: 前は、stamp（項目を指すので、使えるかに数えない）を、受付を前提にするためだけに入れていた。ものの操作は、前提にも数えないので、
            // 確かめる操作そのものを、account にも依らせる（print）。前提を作れない操作（fragile・staffOnly）は、上の2つのテストが確かめる
            const session = officeBy(requiredBy(name), { ...flags, needs: { print: ['account', 'power'] } })
            assert.equal(usable(session), session.can(name), `${name} ${JSON.stringify(flags)}`)
          }
        }
      })
    })

    describe('規則1 順: 待たれている区画が先、どちらでもない区画が次、ためにある区画が最後。待たれている区画どうしは、前提の深さの浅い順', () => {
      test('待たれている区画は、ためにある区画でもあっても、最初の原子の present が後でも、先頭になる', () => {
        assert.deepEqual(orderOf(officeBy(gated).arrange()), ['受付', '手続き'])
      })

      test('待たれなくなると、ためにある区画として、最後になる', () => {
        assert.deepEqual(orderOf(officeBy(gated, { signedIn: true }).arrange()), ['手続き', '受付'])
      })

      test('ためにある区画は、最初の原子が先に present されていても、どちらでもない区画の後ろになる', () => {
        const zones = officeBy((a) => {
          const work = group([a.submit, a.forms], { name: '手続き' })
          const notice = group([a.guide], { name: '案内板' })
          relate` | ${notice}
           ${work} | ${supports}`
        }).arrange()

        assert.deepEqual(zones.map((zone) => zone.name), [null, '案内板', '手続き'])
      })

      test('3つの組それぞれの中は（待たれている区画は、前提の深さが同じなので）、書いた順ではなく、区画の最初の原子の present の順に並ぶ', () => {
        const zones = officeBy((a) => {
          const notice = group([a.guide], { name: '案内板' })
          group([a.print], { name: '印刷機' })
          group([a.signIn, a.account], { name: '受付' })
          // 第6版: 前は、stamp（書類を指す操作）だけのまとまりだった。ものの操作だけのまとまりは、区画にならないので、recount（何にも依らせない）に替えた
          const stamps = group([a.recount], { name: '押印台' })
          const work = group([a.submit, a.forms], { name: '手続き' })
          relate`      | ${work}
           ${notice}   | ${supports}
           ${stamps}   | ${supports}
          `
        }, { needs: { submit: ['account', 'pages'], recount: [] } }).arrange()

        // 手続きは、受付と印刷機を前提にする
        assert.deepEqual(kindsOf(zones), { 受付: 'awaited', 印刷機: 'awaited', 手続き: '', 押印台: 'supporting', 案内板: 'supporting' })
        assert.deepEqual(orderOf(zones), ['受付', '印刷機', '手続き', '押印台', '案内板'])
      })

      test('待たれている区画どうしは、最初の原子の present が先でも、前提を持つ（深い）区画が、その前提（浅い区画）の後ろになる', () => {
        // 壊れ物は手続きを、手続きは受付を前提にする
        const zones = officeBy((a) => {
          group([a.submit, a.forms], { name: '手続き' })
          group([a.signIn, a.account], { name: '受付' })
          group([a.fragile], { name: '壊れ物' })
        }, { needs: { fragile: ['forms'] } }).arrange()

        assert.deepEqual(kindsOf(zones), { 受付: 'awaited', 手続き: 'awaited', 壊れ物: '' })
        assert.deepEqual(orderOf(zones), ['受付', '手続き', '壊れ物'])
      })

      test('前提の深さは、前提のうち最も深いものの次になり、浅い前提と深い前提の両方を持つ区画は、深い前提の後ろになる', () => {
        // 壊れ物は手続きを、手続きは受付と印刷機を、印刷機は受付を前提にする
        const zones = officeBy((a) => {
          group([a.submit, a.forms], { name: '手続き' })
          group([a.signIn, a.account], { name: '受付' })
          group([a.print], { name: '印刷機' })
          group([a.fragile], { name: '壊れ物' })
        }, { needs: { fragile: ['forms'], submit: ['account', 'pages'], print: ['account'] } }).arrange()

        assert.deepEqual(kindsOf(zones), { 受付: 'awaited', 印刷機: 'awaited', 手続き: 'awaited', 壊れ物: '' })
        assert.deepEqual(orderOf(zones), ['受付', '印刷機', '手続き', '壊れ物'])
      })

      test('待たれている区画どうしで、前提の深さが同じなら、書いた順ではなく、区画の最初の原子の present の順に並ぶ', () => {
        // 壊れ物は印刷機と手続きを、印刷機と手続きは、それぞれ受付を前提にする
        const zones = officeBy((a) => {
          group([a.print], { name: '印刷機' })
          group([a.submit, a.forms], { name: '手続き' })
          group([a.signIn, a.account], { name: '受付' })
          group([a.fragile], { name: '壊れ物' })
        }, { needs: { fragile: ['forms', 'pages'], print: ['account'] } }).arrange()

        assert.deepEqual(kindsOf(zones), { 受付: 'awaited', 手続き: 'awaited', 印刷機: 'awaited', 壊れ物: '' })
        assert.deepEqual(orderOf(zones), ['受付', '手続き', '印刷機', '壊れ物'])
      })

      test('待たれていない区画どうしは、前提の深さが違っても、区画の最初の原子の present の順に並ぶ', () => {
        const zones = officeBy(pair, { signedIn: true }).arrange()

        assert.deepEqual(kindsOf(zones), { 手続き: '', 受付: '' })
        assert.deepEqual(orderOf(zones), ['手続き', '受付'])
      })

      test('名前の無い区画（どのまとまりにも入っていない原子）は、どちらでもない区画として、最初の原子の present の順の位置に入る', () => {
        const zones = officeBy((a) => {
          group([a.submit], { name: '先頭' })
          group([a.staffOnly], { name: '末尾' })
        }).arrange()

        assert.deepEqual(zones.map((zone) => [zone.name, zone.supporting, zone.awaited]), [['先頭', false, false], [null, false, false], ['末尾', false, false]])
      })

      test('区画の最初の原子は、その呼び出し元に見えている原子のうちの最初になる', () => {
        const build = (a) => {
          group([a.audit, a.submit], { name: '監査と提出' })
          group([a.guide], { name: '案内板' })
        }

        assert.deepEqual(orderOf(officeBy(build, {}, person).arrange()), ['監査と提出', '案内板'])
        assert.deepEqual(orderOf(officeBy(build, {}, agent).arrange()), ['監査と提出', '案内板'])
        assert.deepEqual(officeBy(build, {}, agent).arrange()[0].items.map((item) => item.name), ['submit', 'audit'])
      })
    })

    describe('規則3 強調: 待たれている区画があれば、待たれていて、いま使える区画の主な操作だけ。無ければ、ためにある区画でも、前提にされている区画でもない区画の主な操作だけ', () => {
      /** 手続き・受付・印刷機。どれも主な操作を持つ。手続きは受付を前提にし、受付は手続きのためにある。印刷機は、どの関係にも出てこない */
      const three = (a) => {
        const work = group([a.submit, a.forms], { name: '手続き' })
        const desk = group([a.signIn, a.account], { name: '受付' })
        group([a.print], { name: '印刷機' })
        relate`      | ${work}
         ${desk}     | ${supports}
        `
      }

      test('待たれていて、いま使える区画があると、その区画の主な操作だけが強調され、関係の無い区画の主な操作も強調されない', () => {
        const zones = officeBy(three).arrange()

        assert.deepEqual(zones.filter((zone) => zone.name !== null).map((zone) => [zone.name, zone.primary, zone.emphasized]), [['受付', 'signIn', true], ['手続き', 'submit', false], ['印刷機', 'print', false]])
      })

      test('待たれている区画が無いと、ためにある区画でも、前提にされている区画でもない区画の主な操作だけが強調される', () => {
        const zones = officeBy(three, { signedIn: true }).arrange()

        assert.deepEqual(zones.filter((zone) => zone.name !== null).map((zone) => [zone.name, zone.primary, zone.emphasized]), [['手続き', 'submit', true], ['印刷機', 'print', true], ['受付', 'signIn', false]])
      })

      /** 手続きは、受付と印刷機の両方を前提にする（submit が account と pages に依る）。手続きが使えないあいだ、受付と印刷機は、どちらも待たれている */
      const twoAwaited = (a) => {
        group([a.submit, a.forms], { name: '手続き' })
        group([a.signIn, a.account], { name: '受付' })
        group([a.print], { name: '印刷機' })
      }
      const needsBoth = { submit: ['account', 'pages'] }

      test('待たれている区画が2つあって、どちらもいま使えると、どちらの主な操作も強調される', () => {
        const zones = officeBy(twoAwaited, { printing: true, needs: needsBoth }).arrange()

        assert.deepEqual(kindsOf(zones), { 受付: 'awaited', 印刷機: 'awaited', 手続き: '' })
        assert.deepEqual(emphasizedOf(zones), ['signIn', 'print'])
      })

      test('待たれている区画が2つあって、片方がいま使えないと、いま使える側の主な操作だけが強調される', () => {
        const zones = officeBy(twoAwaited, { needs: needsBoth }).arrange()

        assert.deepEqual(kindsOf(zones), { 受付: 'awaited', 印刷機: 'awaited', 手続き: '' })
        assert.deepEqual(emphasizedOf(zones), ['signIn'])
      })

      test('待たれている区画が無いと、前提にされている区画は、ためにある区画でなくても、主な操作が強調されない', () => {
        const zones = officeBy(pair, { signedIn: true }).arrange()

        assert.deepEqual(zones.filter((zone) => zone.name !== null).map((zone) => [zone.name, zone.supporting, zone.primary, zone.emphasized]), [['手続き', false, 'submit', true], ['受付', false, 'signIn', false]])
      })

      test('主な操作の無い区画は、待たれていても、強調するものが無い', () => {
        const zones = officeBy((a) => {
          group([a.submit, a.forms], { name: '手続き' })
          group([a.signIn, a.account, a.staffOnly], { name: '受付' })
        }).arrange()

        assert.deepEqual(zones.map((zone) => [zone.name, zone.awaited, zone.primary, zone.emphasized]).slice(0, 2), [['受付', true, null, false], ['手続き', false, 'submit', false]])
      })

      test('待たれている区画が、いま使えない区画だけだと、待たれている区画の主な操作も、ほかの区画の主な操作も、強調されない', () => {
        // 手続きは、印刷機だけを前提にする（submit が pages に依る）。受付は、どの前提にも出てこない
        const zones = officeBy((a) => {
          group([a.submit, a.forms], { name: '手続き' })
          group([a.print], { name: '印刷機' })
          group([a.signIn, a.account], { name: '受付' })
        }, { needs: { submit: ['pages'] } }).arrange()

        assert.deepEqual(zones.filter((zone) => zone.name !== null).map((zone) => [zone.name, zone.awaited, zone.primary, zone.emphasized]), [['印刷機', true, 'print', false], ['手続き', false, 'submit', false], ['受付', false, 'signIn', false]])
      })
    })

    describe('情報が揃わないとき', () => {
      test('表を書かず、宣言から読める前提も無ければ、区画は present の順に並び、どの区画も ためにある・待たれている・役目を果たし終えた にならず、主な操作はどれも強調される', () => {
        const zones = officeBy((a) => {
          group([a.signIn, a.account], { name: '受付' })
          group([a.submit, a.forms], { name: '手続き' })
          group([a.print], { name: '印刷機' })
        }, { needs: { submit: [] } }).arrange()

        assert.deepEqual(kindsOf(zones), { 手続き: '', 受付: '', 印刷機: '' })
        assert.deepEqual(orderOf(zones), ['手続き', '受付', '印刷機'])
        assert.deepEqual(emphasizedOf(zones), ['submit', 'signIn', 'print'])
      })

      test('supports だけ（宣言から読める前提が無い）、前提だけ（supports を書かない）では、いま使える区画の相手は、役目を果たし終えた区画にならない', () => {
        const onlySupports = officeBy((a) => {
          const work = group([a.submit, a.forms], { name: '手続き' })
          const desk = group([a.signIn, a.account], { name: '受付' })
          relate` | ${work}
           ${desk} | ${supports}`
        }, { signedIn: true, needs: { submit: [] } }).arrange()
        const onlyPrerequisite = officeBy(pair, { signedIn: true }).arrange()

        assert.deepEqual(kindsOf(onlySupports), { 手続き: '', 受付: 'supporting' })
        assert.deepEqual(kindsOf(onlyPrerequisite), { 手続き: '', 受付: '' })
      })
    })

    describe('状態が変わったとき', () => {
      test('前提の操作を実行すると、変更の通知のあとに読み直した配置で、順が入れ替わり、待たれていた区画が役目を果たし終えた区画になり、強調が移る', async () => {
        const session = officeBy(gated)
        /** @type {unknown[]} */
        const seen = []
        const look = () => {
          const zones = session.arrange()
          seen.push([orderOf(zones), kindsOf(zones)['受付'], emphasizedOf(zones)])
        }
        look()
        session.subscribe(look)

        await Array.fromAsync(session.invoke('signIn'))

        assert.deepEqual(seen, [
          [['受付', '手続き'], 'supporting+awaited', ['signIn']],
          [['手続き', '受付'], 'supporting+fulfilled', ['submit']],
        ])
      })
    })
  })

  describe('規則4 付き方: 付く先が同じ区画に見えているときだけ付く', () => {
    // 第6版: 一覧の項目を指す書き方（ref(状態)）が無くなり、項目を指す操作は、すべて、ものの操作になった。
    // ものの操作は、「同じ区画に見えているときだけ」の決まりの外で、そのものを含む、見えている状態すべてに付く（まとまりに書いたかにも、依らない）
    describe('ものを指す操作（ものの操作）は、そのものを含む一覧の各項目に付く', () => {
      test('同じ区画に一覧があれば、各項目に付く（まとまりに書いていない、ものの操作も付く）', () => {
        const zones = arrangedBy((a) => { group([a.lend, a.books], { name: '貸し出し' }) })

        assert.deepEqual(layoutOf(named(zones)), ['books(lend@each, swap@each)'])
      })

      test('一覧が別の区画にあっても、その一覧の各項目に付く。ものの操作だけのまとまりは、区画にならない（前は、付かずに、自分の区画に置かれた）', () => {
        const zones = arrangedBy((a) => {
          group([a.lend], { name: '貸す' })
          group([a.books], { name: '本棚' })
        })

        assert.deepEqual([zoneOf(zones, '貸す'), layoutOf(zoneOf(zones, '本棚'))], [undefined, ['books(lend@each, swap@each)']])
      })

      test('ものを2つ指す操作は、1つ目の入力のものの所に付く（前は、付かずに、区画に置かれた）', () => {
        const zones = arrangedBy((a) => { group([a.books, a.swap], { name: '本棚' }) })

        assert.deepEqual(layoutOf(named(zones)), ['books(lend@each, swap@each)'])
      })
    })

    describe('入力が無く、読み直すだけで、読み直す先が1つの操作は、その状態に付く', () => {
      test('同じ区画に読み直す先があれば、その状態に付く', () => {
        const zones = arrangedBy((a) => { group([a.books, a.refresh], { name: '本棚' }) })

        assert.deepEqual(layoutOf(named(zones)), ['books(refresh@whole, lend@each, swap@each)'])
      })

      test('読み直す先が別の区画にあれば、付かない', () => {
        const zones = arrangedBy((a) => {
          group([a.books], { name: '本棚' })
          group([a.refresh], { name: '道具' })
        })

        assert.deepEqual(layoutOf(zoneOf(zones, '道具')), ['refresh'])
      })

      for (const [name, why] of [
        ['sync', '読み直す先が2つある'],
        ['search', '入力がある'],
        ['audit', '読み直す先が無い'],
        ['register', '変える対象がある'],
      ]) {
        test(`${why}操作（${name}）は、付かない`, () => {
          const zones = arrangedBy((a) => { group([a.books, a.members, a[name]], { name: '本棚' }) })

          assert.deepEqual(layoutOf(named(zones)), ['books(lend@each, swap@each)', 'members', name])
        })
      }
    })

    describe('1つの状態から derived で決まる状態は、元の状態に付く', () => {
      test('同じ区画に元の状態があれば、元の状態に付く', () => {
        const zones = arrangedBy((a) => { group([a.books, a.count], { name: '本棚' }) })

        assert.deepEqual(layoutOf(named(zones)), ['books(count@whole, lend@each, swap@each)'])
      })

      test('元の状態が別の区画にあれば、付かない', () => {
        const zones = arrangedBy((a) => {
          group([a.books], { name: '本棚' })
          group([a.count], { name: '数' })
        })

        assert.deepEqual(layoutOf(zoneOf(zones, '数')), ['count'])
      })

      test('2つの状態から決まる状態は、付かない', () => {
        const zones = arrangedBy((a) => { group([a.books, a.members, a.total], { name: '本棚' }) })

        assert.deepEqual(layoutOf(named(zones)), ['books(lend@each, swap@each)', 'total', 'members'])
      })
    })

    test('付く先がその呼び出し元に見えていなければ、付かない', () => {
      const hiding = app('hiding', () => {
        const item = rowOf('item')
        const list = state('list', z.array(item), { read: () => [] })
        const pick = operation('pick', { input: pointingAt(item), changes: [list], run: () => {} })
        const size = state('size', z.int(), { read: derived([list], ([items]) => /** @type {unknown[]} */ (items).length) })
        present(list, { to: [actor.agent], name: '一覧' })
        present(pick, { name: '選ぶ' })
        present(size, { name: '数' })
      })
      const assemble = relations(hiding, (a) => { group([a.list, a.pick, a.size], { name: 'まとめ' }) })

      assert.deepEqual(layoutOf(assemble(undefined).connect(person).arrange()[0]), ['pick', 'size'])
      assert.deepEqual(layoutOf(assemble(undefined).connect(agent).arrange()[0]), ['list(size@whole, pick@each)'])
    })

    // 第5版までの期待に戻した（第6版では、pick が、配置のどこにも置かれなかった）。定義は、第6版の形（指すのは、もの）のまま。
    // そのものを含む状態（filtered）が、別の状態（base）に付いているので、ものの操作（pick）は、付く先が無く、区画に、じかに置かれる
    test('付く先が別の原子に付いているときは、付かない（付いたものには付けない）', () => {
      const chained = app('chained', () => {
        const base = state('base', rows, { read: () => [] })
        const kept = rowOf('kept')
        const filtered = state('filtered', z.array(kept), { read: derived([base], ([items]) => items) })
        const size = state('size', z.int(), { read: derived([filtered], ([items]) => /** @type {unknown[]} */ (items).length) })
        const pick = operation('pick', { input: pointingAt(kept), changes: [base], run: () => {} })
        present(base, { name: '元' })
        present(filtered, { name: '絞り込み' })
        present(size, { name: '数' })
        present(pick, { name: '選ぶ' })
      })
      const zones = relations(chained, () => {})(undefined).connect(person).arrange()

      assert.deepEqual(layoutOf(zones[0]), ['base(filtered@whole)', 'size', 'pick'])
    })

    test('名前の無い区画の中でも、同じ規則で付く', () => {
      const zones = arrangedBy(() => {})

      assert.deepEqual(layoutOf(zones[0]), ['books(refresh@whole, count@whole, lend@each, swap@each)', 'total', 'members', 'sync', 'search', 'audit', 'register'])
    })
  })

  describe('規則5 主な操作: どこにも付かない操作が1つだけなら、それが主な操作', () => {
    test('どこにも付かない操作が1つなら、その操作になる', () => {
      const zones = arrangedBy((a) => { group([a.lend, a.books, a.refresh, a.search], { name: '本棚' }) })

      assert.equal(named(zones).primary, 'search')
    })

    test('どこにも付かない操作が無ければ、主な操作は無い', () => {
      const zones = arrangedBy((a) => { group([a.lend, a.books, a.refresh], { name: '本棚' }) })

      assert.equal(named(zones).primary, null)
    })

    test('どこにも付かない操作が2つなら、主な操作は無い', () => {
      const zones = arrangedBy((a) => { group([a.books, a.search, a.audit], { name: '本棚' }) })

      assert.equal(named(zones).primary, null)
    })

    test('付く先が別の区画にあって付かなかった操作は、主な操作の数に入る', () => {
      const zones = arrangedBy((a) => {
        group([a.books], { name: '本棚' })
        group([a.refresh, a.members], { name: '会員' })
      })

      assert.equal(zoneOf(zones, '会員').primary, 'refresh')
    })

    test('その呼び出し元に見えない操作は、数に入らない', () => {
      const build = (a) => { group([a.audit, a.peek, a.members], { name: '道具' }) }

      assert.deepEqual([zoneOf(arrangedBy(build, person), '道具').primary, zoneOf(arrangedBy(build, agent), '道具').primary], ['audit', null])
    })
  })

  describe('規則6 区画の中の順: present の順', () => {
    test('区画に置く原子は、members に書いた順ではなく、present の順に並ぶ', () => {
      const zones = arrangedBy((a) => { group([a.register, a.audit, a.members, a.swap], { name: '逆に書いた' }) })

      // 第6版: swap は、ものの操作として、books（別の区画）の各項目に付くので、この区画には置かれない
      assert.deepEqual(layoutOf(named(zones)), ['members', 'audit', 'register'])
    })

    test('付いた原子は、付く先の所に、present の順に並ぶ', () => {
      const zones = arrangedBy((a) => { group([a.count, a.refresh, a.books, a.lend, a.audit], { name: '本棚' }) })

      // 第6版: ものの操作は、ほかの付いた原子のあとに並ぶ（present の順ではない）
      assert.deepEqual(layoutOf(named(zones)), ['books(refresh@whole, count@whole, lend@each, swap@each)', 'audit'])
    })
  })

  describe('状態が変わったとき', () => {
    test('区画の名前が状態から決まるとき、変更の通知のあとに読み直すと、新しい名前の配置が得られる', async () => {
      const titled = app('titled', () => {
        let current = 'ja'
        const language = state('language', z.string(), { read: () => current })
        const flip = operation('flip', { changes: [language], run: () => { current = 'en' } })
        present(language, { name: '言語' })
        present(flip, { name: '切り替える' })
      })
      const session = relations(titled, (a) => {
        group([a.language, a.flip], { name: derived([a.language], ([language]) => (language === 'ja' ? '設定' : 'Settings')) })
      })(undefined).connect(person)
      /** @type {(string | null)[]} */
      const seen = [session.arrange()[0].name]
      session.subscribe(() => { seen.push(session.arrange()[0].name) })

      await Array.fromAsync(session.invoke('flip'))

      assert.deepEqual(seen, ['設定', 'Settings'])
    })

    test('入力のスキーマが状態で変わって、指す一覧が変わると、付き方も読み直した時点のものになる', async () => {
      const shifting = app('shifting', () => {
        let pointed = 'left'
        const leftRow = rowOf('leftRow')
        const rightRow = rowOf('rightRow')
        const left = state('left', z.array(leftRow), { read: () => [] })
        const right = state('right', z.array(rightRow), { read: () => [] })
        const side = state('side', z.string(), { read: () => pointed })
        const pick = operation('pick', {
          input: derived([side], ([now]) => pointingAt(now === 'left' ? leftRow : rightRow)),
          changes: [left, right],
          run: () => {},
        })
        const turn = operation('turn', { changes: [side], run: () => { pointed = 'right' } })
        present(left, { name: '左' })
        present(right, { name: '右' })
        present(pick, { name: '選ぶ' })
        present(turn, { to: [actor.agent], name: '向きを変える' })
        present(side, { to: [actor.agent], name: '向き' })
      })
      const definition = relations(shifting, () => {})(undefined)
      const session = definition.connect(person)

      const before = layoutOf(session.arrange()[0])
      await Array.fromAsync(definition.connect(agent).invoke('turn'))

      assert.deepEqual([before, layoutOf(session.arrange()[0])], [['left(pick@each)', 'right'], ['left', 'right(pick@each)']])
    })
  })
})
