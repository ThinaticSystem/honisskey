/**
 * 関係の宣言（relations / group / relate と、観点の値 supports）の仕様。
 * 表の形の読み取りは table.test.js が、関係から決まる配置の規則（宣言から読む、まとまりどうしの前提を含む）は arrangement.test.js が、
 * 4題の関係は app/<題>/relations.test.js が確かめる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as core from './index.js'
import { actor, app, derived, group, itemKey, operation, present, relate, relations, state, supports, target } from './index.js'

const person = { kind: 'person', client: null, identity: null }

/** 状態2つ（list・note）、操作2つ（add・clear）、present しない操作（sweep）、対象（outside）を持つアプリ */
const shelf = app('shelf', () => {
  const list = state('list', z.array(z.object({ id: z.string().meta({ ...itemKey }) })), { read: () => [] })
  const note = state('note', z.string(), { read: () => 'ja' })
  const outside = target('outside')
  const add = operation('add', { changes: [list], run: () => {} })
  const clear = operation('clear', { changes: [list, outside], run: () => {} })
  operation('sweep', { changes: [list], run: () => {} })
  present(list, { name: '棚' })
  present(note, { name: 'メモ' })
  present(add, { name: '足す' })
  present(clear, { to: [actor.agent], name: '空にする' })
})

/** shelf に build の関係を付けて組み立て、person の配置を読む */
const arrangedBy = (build) => relations(shelf, build)(undefined).connect(person).arrange()

/**
 * 部屋（enter・inside）と、入口（unlock・door）と、掲示（sign）を持つアプリ。enter は、unlock するまで実行できない
 * （enter の実行条件が、unlock の変える door に依るので、enter のまとまりは、unlock のまとまりを前提にする。表には書かない）。
 * 関係が読めたことを、配置に現れる区画の種類で確かめるために使う
 */
const gate = app('gate', () => {
  let unlocked = false
  const inside = state('inside', z.string(), { read: () => '' })
  const door = state('door', z.boolean(), { read: () => unlocked })
  const sign = state('sign', z.string(), { read: () => '' })
  const enter = operation('enter', { when: derived([door], ([open]) => open), changes: [inside], run: () => {} })
  const unlock = operation('unlock', { changes: [door], run: () => { unlocked = true } })
  present(enter, { name: '入る' })
  present(inside, { name: '部屋の中' })
  present(unlock, { name: '鍵を開ける' })
  present(door, { name: '扉' })
  present(sign, { name: '掲示' })
})

/** @param {{ name: string | null, supporting: boolean, awaited: boolean, fulfilled: boolean }[]} zones 区画の名前から、その種類へ。並びは配置の順 */
const kindsOf = (zones) => zones.map((zone) => [zone.name, ['supporting', 'awaited', 'fulfilled'].filter((kind) => zone[kind]).join('+')])

/**
 * gate に build の関係を付けて組み立て、鍵を開ける前と後の、区画の種類を読む。
 * @param {(a: Record<string, unknown>) => void} build
 */
const gateKinds = async (build) => {
  const session = relations(gate, build)(undefined).connect(person)
  const before = kindsOf(session.arrange())
  await Array.fromAsync(session.invoke('unlock'))
  return { before, after: kindsOf(session.arrange()) }
}

describe('relations（定義に関係を付ける）', () => {
  describe('基本', () => {
    test('app の組み立て関数と build を渡すと、同じ形の組み立て関数が返り、呼ぶと protocol と名前が同じ定義になる', () => {
      const definition = relations(shelf, () => {})(undefined)

      assert.deepEqual([definition.protocol, definition.name, typeof definition.connect], [1, 'shelf', 'function'])
    })

    test('関係を付けない定義の arrange は null（配置なし）を返し、関係を付けた定義は区画の並びを返す', () => {
      assert.equal(shelf(undefined).connect(person).arrange(), null)
      assert.deepEqual(arrangedBy((a) => { group([a.list, a.add], { name: '棚の出し入れ' }) }).map((zone) => zone.name), ['棚の出し入れ', null])
    })

    test('build の引数から、present した状態と操作を、宣言した名前で引ける', () => {
      /** @type {unknown[]} */
      const drawn = []
      relations(shelf, (a) => { drawn.push(a.list, a.add) })(undefined)

      assert.deepEqual(drawn.map((handle) => [handle.type, handle.name]), [['state', 'list'], ['operation', 'add']])
    })

    test('関係を付けても、describe・read・can・invoke は、付けない定義と同じ結果を返す', async () => {
      const plain = shelf(undefined).connect(person)
      const related = relations(shelf, (a) => { group([a.list], { name: '棚' }) })(undefined).connect(person)

      assert.deepEqual(related.describe(), plain.describe())
      assert.deepEqual(related.read('list'), plain.read('list'))
      assert.equal(related.can('add'), plain.can('add'))
      assert.deepEqual(await Array.fromAsync(related.invoke('add')), await Array.fromAsync(plain.invoke('add')))
    })
  })

  describe('通常', () => {
    test('組み立て関数を呼ぶたびに build が一度呼ばれ、定義ごとに別々の関係が付く', () => {
      let calls = 0
      const assemble = relations(shelf, (a) => {
        calls += 1
        group([a.list], { name: `棚${calls}` })
      })

      const first = assemble(undefined).connect(person).arrange()
      const second = assemble(undefined).connect(person).arrange()

      assert.deepEqual([calls, first[0].name, second[0].name], [2, '棚1', '棚2'])
    })

    test('まとまりの名前に derived を書くと、読むたびに、その時点の状態から決まる', async () => {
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

      const before = session.arrange()[0].name
      await Array.fromAsync(session.invoke('flip'))

      assert.deepEqual([before, session.arrange()[0].name], ['設定', 'Settings'])
    })

    test('group の name を省くと、名前を省いたまとまりになり、どこにも付いていない中身が1つだけなら、その原子の名前が区画の名前になる', () => {
      const zones = arrangedBy((a) => {
        group([a.list])
        group([a.note, a.add])
      })

      assert.deepEqual(zones.map((zone) => [zone.name, zone.nameFrom]), [['棚', 'list'], [null, null]])
    })

    test('group の name に null を渡しても、省いたのと同じになる', () => {
      assert.deepEqual(arrangedBy((a) => { group([a.note], { name: null }) }).map((zone) => zone.name), [null, 'メモ'])
    })
  })

  describe('relate（関係の表）', () => {
    test('表の supports は「行は、列のためにある」として読まれ、宣言から読む前提（部屋は、入口が済むまで使えない）と合わせて、配置に現れる', async () => {
      const kinds = await gateKinds((a) => {
        const room = group([a.enter, a.inside], { name: '部屋' })
        const entrance = group([a.unlock, a.door], { name: '入口' })

        relate`        | ${room}
         _____________ + ___________
         ${entrance}   | ${supports}
        `
      })

      assert.deepEqual(kinds, {
        before: [['入口', 'supporting+awaited'], ['部屋', ''], [null, '']],
        after: [['部屋', ''], [null, ''], ['入口', 'supporting+fulfilled']],
      })
    })

    test('続きの行を含む表を読めて、続きの行のマスも、上の行のまとまりの関係になる', async () => {
      // NOTE: 同じマスに観点を2つ置くことは、観点が supports の1つになったので、ここでは書けない。表の形として読めることは table.test.js が確かめる
      const kinds = await gateKinds((a) => {
        const room = group([a.enter, a.inside], { name: '部屋' })
        const board = group([a.sign], { name: '掲示板' })
        const entrance = group([a.unlock, a.door], { name: '入口' })

        relate`           | ${room}     : ${board} : ${entrance}
         ________________ + ___________ + ________ + _____________
         ${board}         | ${supports} :          :
                          |             :          : ${supports}
         ................ + ........... + ........ + .............
         ${entrance}      | ${supports} :          :
        `
      })

      assert.deepEqual(kinds, {
        before: [['入口', 'supporting+awaited'], ['部屋', ''], ['掲示板', 'supporting']],
        after: [['部屋', ''], ['入口', 'supporting+fulfilled'], ['掲示板', 'supporting']],
      })
    })

    test('罫線を外しても、揃えを崩しても、同じ関係になる', async () => {
      /** @param {(room: unknown, entrance: unknown) => void} write */
      const written = (write) => gateKinds((a) => {
        write(group([a.enter, a.inside], { name: '部屋' }), group([a.unlock, a.door], { name: '入口' }))
      })

      const ruled = await written((room, entrance) => {
        relate`        | ${room}     : ${entrance}
         _____________ + ___________ + ____________
         ${room}       |             :
         ............. + ........... + ............
         ${entrance}   | ${supports} :
        `
      })
      const bare = await written((room, entrance) => {
        relate`        | ${room}     : ${entrance}
         ${room}       |             :
         ${entrance}   | ${supports} :
        `
      })
      const ragged = await written((room, entrance) => {
        relate`|${room}:${entrance}
_+_+_
    ${room}|:
${entrance}      |${supports}     :`
      })

      assert.deepEqual(ruled.before, [['入口', 'supporting+awaited'], ['部屋', ''], [null, '']])
      assert.deepEqual([bare, ragged], [ruled, ruled])
    })

    test('1つの build に表をいくつ書いても、関係は足し合わされる', async () => {
      const kinds = await gateKinds((a) => {
        const room = group([a.enter, a.inside], { name: '部屋' })
        const board = group([a.sign], { name: '掲示板' })
        const entrance = group([a.unlock, a.door], { name: '入口' })

        relate` | ${room}
         ${board} | ${supports}`
        relate` | ${room}
         ${entrance} | ${supports}`
      })

      assert.deepEqual(kinds.after, [['部屋', ''], ['入口', 'supporting+fulfilled'], ['掲示板', 'supporting']])
    })

    test('空のマスは関係なしで、ためにある区画にも、役目を果たし終えた区画にもならない（待たれているかは、宣言から読む前提だけで決まる）', async () => {
      const kinds = await gateKinds((a) => {
        const room = group([a.enter, a.inside], { name: '部屋' })
        const entrance = group([a.unlock, a.door], { name: '入口' })

        relate`        | ${room} : ${entrance}
         ${room}       |         :
         ${entrance}   |         :
        `
      })

      assert.deepEqual(kinds, { before: [['入口', 'awaited'], ['部屋', ''], [null, '']], after: [['部屋', ''], ['入口', ''], [null, '']] })
    })

    test('supports は、関数ではなく、凍結された値で、どの build でも同じものを使う。観点の値 requires は、公開面に無い', () => {
      assert.deepEqual([typeof supports, Object.isFrozen(supports)], ['object', true])
      assert.equal('requires' in core, false)
    })
  })

  describe('特殊', () => {
    test('build に何も書かなくても関係を付けた定義になり、すべての原子が、名前の無い区画に集まる', () => {
      const zones = arrangedBy(() => {})

      assert.deepEqual(zones.map((zone) => [zone.name, zone.items.map((item) => item.name)]), [[null, ['list', 'note', 'add']]])
    })

    test('members が空のまとまりは、区画にならない', () => {
      assert.deepEqual(arrangedBy(() => { group([], { name: '空' }) }).map((zone) => zone.name), [null])
    })

    test('関係の build の中で、別の app を組み立てても、関係の書き込み先は変わらない', () => {
      const zones = arrangedBy((a) => {
        shelf(undefined)
        group([a.list], { name: '棚' })
      })

      assert.deepEqual(zones.map((zone) => zone.name), ['棚', null])
    })
  })

  describe('異常（例外は、app の名前と、まとまりの名前か何番目かを言う）', () => {
    /** @param {(a: Record<string, unknown>) => void} build @param {RegExp} message */
    const throwsWith = (build, message) => assert.throws(() => relations(shelf, build)(undefined), (error) => {
      assert.match(error.message, message)
      return true
    })

    test('app の組み立て関数でない関数を渡すと、組み立てのときに例外になる', () => {
      assert.throws(() => relations(() => ({ protocol: 1, name: 'fake', connect: () => {} }), () => {})(undefined), /relations の1つ目には、app\(\.\.\.\) が返した組み立て関数を渡します/)
    })

    test('関数でないものを渡すと、その場で例外になる', () => {
      assert.throws(() => relations(shelf, null), /relations には、app\(\.\.\.\) が返した組み立て関数と、関係を書く関数を渡します/)
    })

    test('関係を付けた組み立て関数に、もう一度関係を付けると、例外になる', () => {
      assert.throws(() => relations(relations(shelf, () => {}), () => {})(undefined), /relations\(shelf\): この定義には、すでに関係が付いています/)
    })

    test('宣言していない名前を引くと、その名前を言う例外になる', () => {
      throwsWith((a) => { group([a.missing], { name: '棚' }) }, /^relations\(shelf\): missing という名前の状態も操作も、この app にはありません$/)
    })

    test('present していない操作や、対象（target）の名前を引くと、その名前を言う例外になる', () => {
      throwsWith((a) => a.sweep, /^relations\(shelf\): sweep は present されていません。関係に書けるのは、present した状態と操作です$/)
      throwsWith((a) => a.outside, /^relations\(shelf\): outside は present されていません/)
    })

    test('relations の build の外で group や relate を呼ぶと、例外になる', () => {
      assert.throws(() => group([], { name: '棚' }), /group \/ relate は relations の build の中でだけ呼べます/)
      assert.throws(() => relate` | `, /group \/ relate は relations の build の中でだけ呼べます/)
    })

    test('app の build の中で group を呼ぶと、例外になる', () => {
      assert.throws(() => app('inside', () => { group([], { name: '棚' }) })(undefined), /relations の build の中でだけ呼べます/)
    })

    test('relations の build の中で state を宣言すると、例外になる', () => {
      throwsWith(() => { state('late', z.string(), { read: () => '' }) }, /app の build の中でだけ呼べます/)
    })

    test('group の name が文字列でも derived でもないと、何番目の group かを言う例外になる', () => {
      throwsWith((a) => {
        group([a.list], { name: '棚' })
        group([a.note], { name: 42 })
      }, /^relations\(shelf\) の 2番目の group の name は、文字列か derived です（省くこともできます）$/)
    })

    test('名前を省いたまとまりの例外は、何番目の group かを言う', () => {
      throwsWith((a) => {
        group([a.list], { name: '棚' })
        group([a.list])
      }, /^relations\(shelf\) の 2番目の group（名前なし） の members\[0\] の list は、group「棚」 にも入っています/)
    })

    test('group の members が配列でないと、まとまりの名前を言う例外になる', () => {
      throwsWith((a) => { group(a.list, { name: '棚' }) }, /^relations\(shelf\) の group「棚」 の members は配列で渡します（1つでも配列）$/)
    })

    test('group の members にまとまりを書くと、入れ子は書けないという例外になる', () => {
      throwsWith((a) => {
        const inner = group([a.list], { name: '内' })
        group([a.note, inner], { name: '外' })
      }, /^relations\(shelf\) の group「外」 の members\[1\] は、まとまりです。まとまりの入れ子は、まだ書けません$/)
    })

    test('group の members に、この app の原子でないものを書くと、何番目かを言う例外になる', () => {
      throwsWith((a) => { group([a.list, 'note'], { name: '棚' }) }, /^relations\(shelf\) の group「棚」 の members\[1\] には、relations の build の引数から引いた、状態か操作を書きます$/)
    })

    test('1つの原子を2つのまとまりに入れると、両方のまとまりの名前を言う例外になる', () => {
      throwsWith((a) => {
        group([a.list, a.add], { name: '一' })
        group([a.note, a.add], { name: '二' })
      }, /^relations\(shelf\) の group「二」 の members\[1\] の add は、group「一」 にも入っています。1つの原子は、1つのまとまりにだけ入れます$/)
    })

    test('1つのまとまりに同じ原子を2回書くと、何番目と重なるかを言う例外になる', () => {
      throwsWith((a) => { group([a.list, a.note, a.list], { name: '棚' }) }, /^relations\(shelf\) の group「棚」 の members\[2\] の list は、members\[0\] にも書かれています$/)
    })

    test('名前が derived のまとまりの例外は、何番目の group かを言う', () => {
      throwsWith((a) => {
        group([a.list], { name: '棚' })
        group([a.list], { name: derived([a.note], ([note]) => String(note)) })
      }, /^relations\(shelf\) の 2番目の group（名前は derived） の members\[0\] の list は、group「棚」 にも入っています/)
    })

    test('例外になった組み立てのあとも、次の組み立ては関係を書ける（書き込み先が残らない）', () => {
      throwsWith((a) => { group([a.missing], { name: '棚' }) }, /missing/)

      assert.deepEqual(arrangedBy((a) => { group([a.list], { name: '棚' }) }).map((zone) => zone.name), ['棚', null])
      assert.throws(() => group([], { name: '棚' }), /relations の build の中でだけ呼べます/)
    })
  })

  describe('relate の異常（例外は、app の名前と、何番目の表の、何行目・何列目かを言う）', () => {
    /** @param {(a: Record<string, unknown>) => void} build @param {string} message 例外の文言の全体 */
    const throwsExactly = (build, message) => assert.throws(() => relations(shelf, build)(undefined), (error) => {
      assert.equal(error.message, message)
      return true
    })
    /** shelf の原子を1つずつ入れた、まとまり3つ @param {Record<string, unknown>} a */
    const three = (a) => [group([a.list], { name: '一' }), group([a.note], { name: '二' }), group([a.add], { name: '三' })]

    test('タグ付きテンプレートとしてでなく、関数として呼ぶと、例外になる', () => {
      throwsExactly(() => { relate('| x') }, 'relations(shelf) の 1番目の relate は、タグ付きテンプレート（relate`…`）として書きます')
    })

    test('表の形が崩れていると、app の名前と、何番目の表の何行目かを言う例外になる', () => {
      throwsExactly((a) => {
        const [first, second, third] = three(a)
        relate` | ${first}
         ${second} | ${supports}`
        relate` | ${first} : ${second}
         ${third} | ${supports}`
      }, 'relations(shelf) の 2番目の relate の 2行目: マスが 1 個です（列は 2 個）')
    })

    test('細部7: 列に観点を置くと、何行目の何列目かと、置かれたものを言う例外になる', () => {
      throwsExactly((a) => {
        const [first, second] = three(a)
        relate` | ${first} : ${supports}
         ${second} | :`
      }, 'relations(shelf) の 1番目の relate の 1行目の2列目: 行と列には、まとまりを書きます（書かれたのは、観点 supports）')
    })

    test('細部7: 行の名前に原子を置くと、何行目かと、その原子の名前を言う例外になる', () => {
      throwsExactly((a) => {
        const [first] = three(a)
        relate` | ${first}
         ${a.add} | ${supports}`
      }, 'relations(shelf) の 1番目の relate の 2行目の行の名前: 行と列には、まとまりを書きます（書かれたのは、原子 add（状態か操作））')
    })

    test('細部7: マスにまとまりを置くと、何行目の何列目かと、そのまとまりの名前を言う例外になる', () => {
      throwsExactly((a) => {
        const [first, second] = three(a)
        relate` | ${first}
         ${second} | ${first}`
      }, 'relations(shelf) の 1番目の relate の 2行目の1列目: マスには、観点（supports）を書きます（書かれたのは、まとまり group「一」）')
    })

    test('細部7: マスに文字列を置くと、その文字列を言う例外になる', () => {
      throwsExactly((a) => {
        const [first, second] = three(a)
        relate` | ${first}
         ${second} | ${'supports'}`
      }, 'relations(shelf) の 1番目の relate の 2行目の1列目: マスには、観点（supports）を書きます（書かれたのは、文字列 "supports"）')
    })

    test('細部7: 列に文字列を、マスに別の種類の値を置くと、例外になる', () => {
      throwsExactly((a) => {
        const [first] = three(a)
        relate` | ${'一'}
         ${first} | ${supports}`
      }, 'relations(shelf) の 1番目の relate の 1行目の1列目: 行と列には、まとまりを書きます（書かれたのは、文字列 "一"）')
      throwsExactly((a) => {
        const [first, second] = three(a)
        relate` | ${first}
         ${second} | ${{ type: 'viewpoint', name: 'supports' }}`
      }, 'relations(shelf) の 1番目の relate の 2行目の1列目: マスには、観点（supports）を書きます（書かれたのは、まとまりでも観点でもない値）')
    })

    test('自分自身との関係（対角）を書くと、そのまとまりの名前を言う例外になる', () => {
      throwsExactly((a) => {
        const [first, second] = three(a)
        relate`     | ${first}    : ${second}
         __________ + ___________ + _________
         ${first}   | ${supports} :
        `
      }, 'relations(shelf) の 1番目の relate の 3行目の1列目: group「一」 自身との関係は、書けません')
    })

    test('同じ関係を、続きの行で2回書くと、2回目の場所を言う例外になる', () => {
      throwsExactly((a) => {
        const [first, second] = three(a)
        relate` | ${first}
         ${second} | ${supports}
                   | ${supports}`
      }, 'relations(shelf) の 1番目の relate の 3行目の1列目: group「二」 が group「一」 を supports する関係は、すでに書かれています')
    })

    test('同じ関係を、別の表にまたがって2回書くと、2つ目の表の場所を言う例外になる', () => {
      throwsExactly((a) => {
        const [first, second] = three(a)
        relate` | ${first}
         ${second} | ${supports}`
        relate` | ${first}
         ${second} | ${supports}`
      }, 'relations(shelf) の 2番目の relate の 2行目の1列目: group「二」 が group「一」 を supports する関係は、すでに書かれています')
    })

    test('supports を両向きに書くと、2つ目の向きの場所と、両方のまとまりの名前を言う例外になる', () => {
      throwsExactly((a) => {
        const [first, second] = three(a)
        relate`     | ${first}    : ${second}
         ${first}   |             : ${supports}
         ${second}  | ${supports} :
        `
      }, 'relations(shelf) の 1番目の relate の 3行目の1列目: supports は、両向きには書けません（group「二」 と group「一」）')
    })

    test('supports をたどって元のまとまりへ戻るとき、たどった順のまとまりの名前を言う例外になる', () => {
      throwsExactly((a) => {
        const [first, second, third] = three(a)
        relate`     | ${first}    : ${second}   : ${third}
         ${first}   |             : ${supports} :
         ${second}  |             :             : ${supports}
         ${third}   | ${supports} :             :
        `
      }, 'relations(shelf) の 1番目の relate の 4行目の1列目: supports が、group「三」 → group「一」 → group「二」 → group「三」 と、輪になります')
    })

    test('マスに、公開面から外した観点 requires の形をした値を置くと、観点でない値として例外になる', () => {
      throwsExactly((a) => {
        const [first, second] = three(a)
        relate` | ${first}
         ${second} | ${Object.freeze({ type: 'viewpoint', name: 'requires' })}`
      }, 'relations(shelf) の 1番目の relate の 2行目の1列目: マスには、観点（supports）を書きます（書かれたのは、まとまりでも観点でもない値）')
    })

    test('この build で作っていないまとまりを、行か列に置くと、例外になる', () => {
      /** @type {unknown} */
      let foreign = null
      relations(shelf, (a) => { foreign = group([a.list], { name: '外' }) })(undefined)

      throwsExactly((a) => {
        const [first] = three(a)
        relate` | ${foreign}
         ${first} | ${supports}`
      }, 'relations(shelf) の 1番目の relate の 1行目の1列目: この relations の build で作っていないまとまりは、置けません')
      throwsExactly((a) => {
        const [first] = three(a)
        relate` | ${first}
         ${foreign} | ${supports}`
      }, 'relations(shelf) の 1番目の relate の 2行目の行の名前: この relations の build で作っていないまとまりは、置けません')
    })

    test('名前を省いたまとまりと、名前が derived のまとまりは、例外の文言で、何番目の group かで呼ばれる', () => {
      throwsExactly((a) => {
        const first = group([a.list])
        const second = group([a.note], { name: derived([a.note], ([note]) => String(note)) })
        relate` | ${first}
         ${second} | ${supports}
                   | ${supports}`
      }, 'relations(shelf) の 1番目の relate の 3行目の1列目: 2番目の group（名前は derived） が 1番目の group（名前なし） を supports する関係は、すでに書かれています')
    })

    test('例外になった表のあとも、次の組み立ては関係を書ける（書き込み先も、表の数も残らない）', () => {
      throwsExactly(() => { relate` | ` }, 'relations(shelf) の 1番目の relate の 1行目の1列目: 列には、まとまりを1つ書きます')

      throwsExactly(() => { relate`` }, 'relations(shelf) の 1番目の relate: 表が空です。列の行と、1つ以上の行を書きます')
    })
  })
})