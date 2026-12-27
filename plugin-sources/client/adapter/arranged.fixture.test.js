/**
 * テスト用の定義（arranged.fixture.js の chain・diamond・flow）の配置と、先に済ませる操作の仕様。
 * 仕様（STRUCTURE-SPEC-2.md の「期待する結果」）の 連なり・ひし形・流れ を、状態を進めながら、Session の arrange() で確かめる。
 * どの定義も、関係には、まとまりだけを書く。まとまりどうしの前提は、操作の実行条件（derived）と changes の宣言から読まれる（STRUCTURE-SPEC-3.md）。
 * 規則ごとの確かめは core/arrangement.test.js と core/app.first.test.js が、アダプターの写し方は *.arrangement.test.js と *.first.test.js が持つ。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { chain, diamond, flow } from './arranged.fixture.js'

const person = { kind: 'person', client: null, identity: null }

/**
 * @param {import('../core/app.js').Session} session
 * @returns {{ order: (string | null)[], awaited: (string | null)[], emphasized: (string | null)[] }}
 *   いまの配置の、区画の名前の順と、待たれている区画の名前と、主な操作を強調する区画の名前
 */
const look = (session) => {
  const zones = session.arrange() ?? []
  return {
    order: zones.map((zone) => zone.name),
    awaited: zones.filter((zone) => zone.awaited).map((zone) => zone.name),
    emphasized: zones.filter((zone) => zone.emphasized).map((zone) => zone.name),
  }
}

/**
 * 操作を最後まで実行して、段を済ませる。失敗したら、その内容で落とす。
 * @param {import('../core/app.js').Session} session @param {string} name @param {unknown} [input]
 */
const finish = async (session, name, input = {}) => {
  const elements = await Array.fromAsync(session.invoke(name, input))
  assert.deepEqual(elements.filter((element) => 'error' in element), [], `${name} が失敗した`)
}

const VALID_CSV = 'id,name,quantity,price\n1,apple,2,1.50\n'
const BROKEN_CSV = 'id,name,quantity,price\n1,apple,many,1.50\n'

/** @param {import('../core/app.js').Session} session @param {string} name 断られたときのエラーの、先に済ませる操作 */
const refusedFirst = async (session, name) => {
  const last = (await Array.fromAsync(session.invoke(name))).at(-1)
  assert.equal(last?.error?.code, 'unavailable', `${name} が断られていない`)
  return last.error.first
}

describe('まとまりだけを書いた（前提は宣言から読む）、テスト用の定義の配置（仕様の「期待する結果」）', () => {
  describe('基本', () => {
    test('連なり・ひし形・流れのどれも、表（supports）を書いていないので、ためにある区画も、役目を果たし終えた区画も無く、どの区画にも主な操作がある', () => {
      for (const [title, definition] of /** @type {const} */ ([['連なり', chain(undefined)], ['ひし形', diamond(undefined)], ['流れ', flow(undefined)]])) {
        const zones = definition.connect(person).arrange() ?? []

        assert.ok(zones.length >= 2, title)
        assert.deepEqual(zones.filter((zone) => zone.supporting || zone.fulfilled || zone.primary === null), [], title)
      }
    })
  })

  describe('連なり（公開は審査を、審査は下書きを前提にする。present は 公開・審査・下書き の順）', () => {
    test('何も済んでいないと、区画は、先に済ませる側から 下書き・審査・公開 の順に並び、下書きと審査が待たれていて、強調は、いま使える下書きだけになる', () => {
      const session = chain(undefined).connect(person)

      assert.deepEqual(look(session), { order: ['下書き', '審査', '公開'], awaited: ['下書き', '審査'], emphasized: ['下書き'] })
      assert.deepEqual(session.arrange()?.map((zone) => [zone.primary, zone.emphasized]), [['draft', true], ['review', false], ['publish', false]])
    })

    test('下書きが済むと、待たれているのは審査だけになって先頭へ来て、強調は審査だけになる', async () => {
      const session = chain(undefined).connect(person)

      await finish(session, 'draft')

      assert.deepEqual(look(session), { order: ['審査', '公開', '下書き'], awaited: ['審査'], emphasized: ['審査'] })
    })

    test('下書きと審査が済むと、待たれている区画は無く、区画は present の順に戻り、強調は、前提にされていない公開だけになる', async () => {
      const session = chain(undefined).connect(person)

      await finish(session, 'draft')
      await finish(session, 'review')

      assert.deepEqual(look(session), { order: ['公開', '審査', '下書き'], awaited: [], emphasized: ['公開'] })
    })

    test('公開まですべて済んでも、配置は変わらず、強調は公開だけのままになる', async () => {
      const session = chain(undefined).connect(person)

      await finish(session, 'draft')
      await finish(session, 'review')
      await finish(session, 'publish')

      assert.deepEqual(look(session), { order: ['公開', '審査', '下書き'], awaited: [], emphasized: ['公開'] })
    })
  })

  describe('連なりの、先に済ませる操作', () => {
    test('何も済んでいないときに publish を呼ぶと、先に済ませる操作は review で、review を呼ぶと draft になる', async () => {
      const session = chain(undefined).connect(person)

      assert.deepEqual([await refusedFirst(session, 'publish'), await refusedFirst(session, 'review')], [['review'], ['draft']])
    })

    test('操作の表現の、先に済ませる操作は、1段前の操作だけで、前提の無い draft は、何も持たない', () => {
      const views = chain(undefined).connect(person).describe().filter((view) => view.type === 'operation')

      assert.deepEqual(views.map((view) => [view.name, view.first]), [['publish', ['review']], ['review', ['draft']], ['draft', []]])
    })
  })

  describe('ひし形の、先に済ませる操作', () => {
    test('何も済んでいないときに report を呼ぶと、先に済ませる操作は loadA と loadB になる', async () => {
      const session = diamond(undefined).connect(person)

      assert.deepEqual(await refusedFirst(session, 'report'), ['loadA', 'loadB'])
      assert.deepEqual([await refusedFirst(session, 'loadA'), await refusedFirst(session, 'loadB')], [['connect'], ['connect']])
    })

    test('残る限界: loadA だけが済んでいても、report の先に済ませる操作は、loadA と loadB の両方のまま', async () => {
      const session = diamond(undefined).connect(person)

      await finish(session, 'connect')
      await finish(session, 'loadA')

      assert.deepEqual(await refusedFirst(session, 'report'), ['loadA', 'loadB'])
    })
  })

  describe('ひし形（集計は 取込A と 取込B を、取込A と 取込B は接続を前提にする。present は 集計・取込A・取込B・接続 の順）', () => {
    test('何も済んでいないと、区画は 接続・取込A・取込B・集計 の順に並び、集計のほかは待たれていて、強調は、いま使える接続だけになる', () => {
      const session = diamond(undefined).connect(person)

      assert.deepEqual(look(session), { order: ['接続', '取込A', '取込B', '集計'], awaited: ['接続', '取込A', '取込B'], emphasized: ['接続'] })
    })

    test('接続が済むと、待たれているのは 取込A と 取込B になり、強調は 取込A と 取込B の両方になる', async () => {
      const session = diamond(undefined).connect(person)

      await finish(session, 'connect')

      assert.deepEqual(look(session), { order: ['取込A', '取込B', '集計', '接続'], awaited: ['取込A', '取込B'], emphasized: ['取込A', '取込B'] })
    })

    test('残る限界: 取込A だけが済んでも、集計が使えるようになるまで、済んだ 取込A も待たれたままで、強調は 取込A と 取込B のまま変わらない', async () => {
      const session = diamond(undefined).connect(person)

      await finish(session, 'connect')
      await finish(session, 'loadA')

      assert.deepEqual(look(session), { order: ['取込A', '取込B', '集計', '接続'], awaited: ['取込A', '取込B'], emphasized: ['取込A', '取込B'] })
    })

    test('取込A と 取込B が済むと、待たれている区画は無く、区画は present の順に戻り、強調は、前提にされていない集計だけになる', async () => {
      const session = diamond(undefined).connect(person)

      await finish(session, 'connect')
      await finish(session, 'loadA')
      await finish(session, 'loadB')

      assert.deepEqual(look(session), { order: ['集計', '取込A', '取込B', '接続'], awaited: [], emphasized: ['集計'] })
    })
  })

  describe('流れ（csv の宣言に、取り込みと出力のまとまりだけを書いた。出力は、宣言から、取り込みを前提にする。present は 取り込み・出力 の順）', () => {
    test('取り込みの前は、取り込みが待たれていて、強調は取り込みだけになる', () => {
      const session = flow(undefined).connect(person)

      assert.deepEqual(look(session), { order: ['取り込み', '出力'], awaited: ['取り込み'], emphasized: ['取り込み'] })
      assert.deepEqual(session.arrange()?.map((zone) => [zone.primary, zone.emphasized]), [['import', true], ['export', false]])
    })

    test('取り込みの後は、待たれている区画は無く、区画の順はそのままで、強調は、前提にされていない出力だけになる', async () => {
      const session = flow(undefined).connect(person)

      await finish(session, 'import', { csv: VALID_CSV })

      assert.deepEqual(look(session), { order: ['取り込み', '出力'], awaited: [], emphasized: ['出力'] })
    })

    test('検証エラーのある CSV を取り込んだ後は、出力がまだ使えないので、取り込みは待たれたままで、強調は取り込みのままになる', async () => {
      const session = flow(undefined).connect(person)

      await finish(session, 'import', { csv: BROKEN_CSV })

      assert.equal(session.can('export'), false)
      assert.deepEqual(look(session), { order: ['取り込み', '出力'], awaited: ['取り込み'], emphasized: ['取り込み'] })
    })
  })
})
