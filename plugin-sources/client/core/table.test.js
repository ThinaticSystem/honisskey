/**
 * 関係の表の読み取り（readTable）の仕様。表の形だけを確かめる。置く値の種類と、関係としての誤りは app.relations.test.js が確かめる。
 * 値には、見分けやすいよう文字列を置く（readTable は値の中身を見ない）。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readTable } from './table.js'

/**
 * 表を読み、置いた値そのもので結果を書き直す（行の番号を除く）。
 * @param {TemplateStringsArray} strings @param {...string} values
 * @returns {{ columns: string[], rows: string[], marks: string[] }} marks は「行 → 列: 値」
 */
const read = (strings, ...values) => {
  const table = readTable(strings.raw, '表')
  return {
    columns: table.columns.map((slot) => values[slot.value]),
    rows: table.rows.map((slot) => values[slot.value]),
    marks: table.marks.map((mark) => `${values[table.rows[mark.row].value]} → ${values[table.columns[mark.column].value]}: ${values[mark.value]}`),
  }
}
/** @param {() => unknown} reading @param {string} message 例外の文言の全体 */
const throwsExactly = (reading, message) => assert.throws(reading, (error) => {
  assert.equal(error.message, message)
  return true
})

const [timeline, notifications, connection, supports, requires] = ['timeline', 'notifications', 'connection', 'supports', 'requires']

/** STRUCTURE-SPEC-2.md の misskey の表を読んだ結果 */
const MISSKEY = {
  columns: [timeline, notifications, connection],
  rows: [timeline, notifications, connection],
  marks: ['timeline → connection: requires', 'notifications → connection: requires', 'connection → timeline: supports', 'connection → notifications: supports'],
}

describe('関係の表の読み取り（readTable）', () => {
  describe('基本', () => {
    test('列の行・列の下の罫線・行・行の間の罫線を書いた表を読むと、列と、行と、マスに置いた値が、書いた順に返る', () => {
      const table = read`           | ${timeline} : ${notifications} : ${connection}
       ________________ + ___________ + ________________ + _____________
       ${timeline}      |             :                  : ${requires}
       ................ + ........... + ................ + .............
       ${notifications} |             :                  : ${requires}
       ................ + ........... + ................ + .............
       ${connection}    | ${supports} : ${supports}      :
      `

      assert.deepEqual(table, MISSKEY)
    })

    test('罫線の長さが列の幅と揃っていない表（利用者の例）を読んでも、同じ結果になる', () => {
      const table = read`           | ${timeline} : ${notifications} : ${connection}
 ________________ + ___________ + ________________ + _____________________
 ${timeline}      |             :                  : ${requires}
 ................ + ........... + ................ + .....................
 ${notifications} |             :                  : ${requires}
 ................ + ........... + ................ + .....................
 ${connection}    | ${supports} : ${supports}      :
`

      assert.deepEqual(table, MISSKEY)
    })

    test('置かれた値は、テンプレートの何番目の値かと、書かれた行（1から）で返る', () => {
      const strings = Object.assign([], { raw: ['  | ', '\n ', ' | ', '\n'] })

      assert.deepEqual(readTable(strings.raw, '表'), {
        columns: [{ value: 0, line: 1 }],
        rows: [{ value: 1, line: 2 }],
        marks: [{ row: 0, column: 0, value: 2, line: 2 }],
      })
    })

    test('列の行は、改行の後に書いても読める', () => {
      const table = read`
        | ${timeline}
        ${connection} | ${supports}
      `

      assert.deepEqual(table, { columns: [timeline], rows: [connection], marks: ['connection → timeline: supports'] })
    })
  })

  describe('通常', () => {
    test('行の名前が空の行は、上の行の続きになり、同じマスに、値をもう1つ足せる', () => {
      const table = read`           | ${timeline} : ${notifications} : ${connection}
       ________________ + ___________ + ________________ + _____________
       ${timeline}      |             :                  : ${requires}
       ................ + ........... + ................ + .............
       ${notifications} |             :                  : ${requires}
                        |             :                  : ${supports}
       ................ + ........... + ................ + .............
       ${connection}    | ${supports} :                  :
      `

      assert.deepEqual(table.rows, [timeline, notifications, connection])
      assert.deepEqual(table.marks, ['timeline → connection: requires', 'notifications → connection: requires', 'notifications → connection: supports', 'connection → timeline: supports'])
    })

    test('続きの行は、上の行とは別のマスにも値を置ける', () => {
      const table = read` | ${timeline} : ${notifications}
        ${connection}   | ${supports} :
                        |             : ${supports}
      `

      assert.deepEqual(table.marks, ['connection → timeline: supports', 'connection → notifications: supports'])
    })

    test('細部1: 罫線を1本も書かなくても、同じ結果になる', () => {
      const table = read`           | ${timeline} : ${notifications} : ${connection}
       ${timeline}      |             :                  : ${requires}
       ${notifications} |             :                  : ${requires}
       ${connection}    | ${supports} : ${supports}      :
      `

      assert.deepEqual(table, MISSKEY)
    })

    test('細部1: 列の下の罫線だけ、行の間の罫線だけを書いても、同じ結果になる', () => {
      const onlyHeaderRule = read` | ${timeline} : ${notifications} : ${connection}
       ___ + ___ + ___ + ___
       ${timeline}      | : : ${requires}
       ${notifications} | : : ${requires}
       ${connection}    | ${supports} : ${supports} :
      `
      const onlyRowRules = read` | ${timeline} : ${notifications} : ${connection}
       ${timeline}      | : : ${requires}
       ... + ... + ... + ...
       ${notifications} | : : ${requires}
       ${connection}    | ${supports} : ${supports} :
      `

      assert.deepEqual([onlyHeaderRule, onlyRowRules], [MISSKEY, MISSKEY])
    })

    test('細部5: 揃えを崩しても、空行を挟んでも、同じ結果になる（区切りの記号だけで読む）', () => {
      const table = read`|${timeline}:${notifications}:${connection}
_+_+_+_

${timeline}|::${requires}
          . + . + ......................... + .
     ${notifications}          |:        :${requires}
.+.+.+.
${connection}|${supports}:${supports}:`

      assert.deepEqual(table, MISSKEY)
    })
  })

  describe('特殊', () => {
    test('表は正方でなくてよい（1行1列、行より列が多い、列より行が多い）', () => {
      const single = read` | ${timeline}
        ${connection} | ${supports}`
      const wide = read` | ${timeline} : ${notifications}
        ${connection} | ${supports} : ${supports}`
      const tall = read` | ${connection}
        ${timeline} | ${requires}
        ${notifications} | ${requires}`

      assert.deepEqual([single.marks.length, wide.marks.length, tall.marks.length], [1, 2, 2])
      assert.deepEqual([wide.columns, tall.rows], [[timeline, notifications], [timeline, notifications]])
    })

    test('マスがすべて空の行も読めて、置かれた値は無い', () => {
      const table = read` | ${timeline} : ${notifications}
        ${connection} | :`

      assert.deepEqual(table, { columns: [timeline, notifications], rows: [connection], marks: [] })
    })

    test('罫線の _ や . は、間に空白を挟んでも読める', () => {
      const table = read` | ${timeline}
        _ _ _ + _ _ _
        ${connection} | ${supports}`

      assert.deepEqual(table.marks, ['connection → timeline: supports'])
    })

    test('罫線だけの行は、空行と同じに読み飛ばすが、行の番号には数える', () => {
      const strings = Object.assign([], { raw: ['  | ', '\n ___ + ___\n ', ' | ', '\n ... + ...\n'] })

      assert.deepEqual(readTable(strings.raw, '表'), {
        columns: [{ value: 0, line: 1 }],
        rows: [{ value: 1, line: 3 }],
        marks: [{ row: 0, column: 0, value: 2, line: 3 }],
      })
    })

    describe('罫線の文字（_ . +）は、空白と同じに読む。どこに置いても、置かないときと同じ結果になる', () => {
      /** 罫線の文字を1つも置かない表。続きの行を持つ */
      const unruled = () => read` | ${timeline} : ${connection}
        ${notifications} |             : ${requires}
                         |             : ${supports}
        ${connection}    | ${supports} :`

      /** @type {readonly (readonly [string, () => ReturnType<typeof read>])[]} 置く場所と、そこに置いた表 */
      const placements = [
        ['列の行より前の行に置く', () => read`
        ___ + ___ + ...
        | ${timeline} : ${connection}
        ${notifications} |             : ${requires}
                         |             : ${supports}
        ${connection}    | ${supports} :`],
        ['列の行の中（左上のマスと、列の名前の前後）に置く', () => read` ___ | ..${timeline}__ : +${connection}+
        ${notifications} |             : ${requires}
                         |             : ${supports}
        ${connection}    | ${supports} :`],
        ['行の途中（行の名前の前後と、| や : の隣）に置く', () => read` | ${timeline} : ${connection}
        __${notifications}.. +|+           .:. ${requires}
                         |             : ${supports}
        _${connection}_  | ${supports} :`],
        ['マスの中（空のマスと、観点の前後）に置く', () => read` | ${timeline} : ${connection}
        ${notifications} | ___________ : ..${requires}..
                         |      +      : _${supports}
        ${connection}    | ${supports}+++ : .........`],
        ['続きの行の前の行と、続きの行の名前の所に置く', () => read` | ${timeline} : ${connection}
        ${notifications} |             : ${requires}
        ................ + ........... + ...........
        ................ |             : ${supports}
        ${connection}    | ${supports} :`],
        ['表の最後の行に置く', () => read` | ${timeline} : ${connection}
        ${notifications} |             : ${requires}
                         |             : ${supports}
        ${connection}    | ${supports} :
        ________________ + ___________ + ___________
        `],
        ['区切りや値に、空白を挟まずに続けて置く', () => read`_|_${timeline}_:_${connection}_
        .${notifications}.|.:.${requires}.
        +|+:+${supports}+
        _${connection}_|_${supports}_:_`],
      ]

      for (const [place, ruled] of placements) {
        test(place, () => {
          assert.deepEqual(ruled(), unruled())
          assert.deepEqual(unruled().marks, ['notifications → connection: requires', 'notifications → connection: supports', 'connection → timeline: supports'], '比べる中身が空でない')
        })
      }
    })

    describe('罫線は、数も、置き場所も、種類も確かめない（前は例外にしていた書き方が、読める）', () => {
      test('細部1: 罫線の + の数が列の数と合わなくても、読める', () => {
        const table = read` | ${timeline} : ${notifications}
          ___ + ___
          ${connection} | ${supports} :`

        assert.deepEqual(table, { columns: [timeline, notifications], rows: [connection], marks: ['connection → timeline: supports'] })
      })

      test('細部1: 罫線の + の片側に何も引かれていなくても、読める', () => {
        const table = read` | ${timeline}
          ___ +
          ${connection} | ${supports}`

        assert.deepEqual(table, { columns: [timeline], rows: [connection], marks: ['connection → timeline: supports'] })
      })

      test('細部1: _ の罫線を行と行の間に引いても、読める', () => {
        const table = read` | ${timeline}
          ${connection} | ${supports}
          ___ + ___
          ${notifications} | ${supports}`

        assert.deepEqual(table, { columns: [timeline], rows: [connection, notifications], marks: ['connection → timeline: supports', 'notifications → timeline: supports'] })
      })

      test('細部1: . の罫線を列の行のすぐ下に引いても、読める', () => {
        const table = read` | ${timeline}
          ... + ...
          ${connection} | ${supports}`

        assert.deepEqual(table, { columns: [timeline], rows: [connection], marks: ['connection → timeline: supports'] })
      })

      test('細部1: 罫線を2本続けて引いても、読める', () => {
        const table = read` | ${timeline}
          ${connection} | ${supports}
          ... + ...
          ... + ...
          ${notifications} | ${supports}`

        assert.deepEqual(table, { columns: [timeline], rows: [connection, notifications], marks: ['connection → timeline: supports', 'notifications → timeline: supports'] })
      })

      test('細部1: 1本の罫線に _ と . を混ぜても、読める', () => {
        const table = read` | ${timeline}
          ___ + ...
          ${connection} | ${supports}`

        assert.deepEqual(table, { columns: [timeline], rows: [connection], marks: ['connection → timeline: supports'] })
      })

      test('細部1: 罫線を列の行より前に引いても、読める', () => {
        const table = read`
          ___ + ___
          | ${timeline}
          ${connection} | ${supports}`

        assert.deepEqual(table, { columns: [timeline], rows: [connection], marks: ['connection → timeline: supports'] })
      })

      test('細部1: 行の中に罫線の記号を書いても、読める（罫線の記号だけのマスは、空のマス）', () => {
        const table = read` | ${timeline}
          ${connection} | ___`

        assert.deepEqual(table, { columns: [timeline], rows: [connection], marks: [] })
      })

      test('細部1: 表を罫線で終えても、読める', () => {
        const table = read` | ${timeline}
          ${connection} | ${supports}
          ... + ...
        `

        assert.deepEqual(table, { columns: [timeline], rows: [connection], marks: ['connection → timeline: supports'] })
      })

      test('細部4: 罫線のすぐ下の行に、行の名前が無ければ、罫線の上の行の続きとして読める', () => {
        const table = read` | ${timeline}
          ${connection} | ${supports}
          ... + ...
                        | ${requires}`

        assert.deepEqual(table, { columns: [timeline], rows: [connection], marks: ['connection → timeline: supports', 'connection → timeline: requires'] })
      })
    })
  })

  describe('異常（例外は、渡した位置と、何行目か・何列目かを言う）', () => {
    test('細部2: マスの数が列の数より少ない（最後の : を落とした）と、例外になる', () => {
      throwsExactly(() => read` | ${timeline} : ${notifications} : ${connection}
        ___ + ___ + ___ + ___
        ${connection} | ${supports} : ${supports}`, '表 の 3行目: マスが 2 個です（列は 3 個）')
    })

    test('細部2: マスの数が列の数より多いと、例外になる', () => {
      throwsExactly(() => read` | ${timeline}
        ${connection} | ${supports} :`, '表 の 2行目: マスが 2 個です（列は 1 個）')
    })

    test('細部2: マスの間の : を罫線の + で書いても、区切りにはならず、マスの数が合わない例外になる', () => {
      throwsExactly(() => read` | ${timeline} : ${notifications}
        ${connection} | ${supports} +`, '表 の 2行目: マスが 1 個です（列は 2 個）')
    })

    test('細部3: 1つのマスに、1行で2つ書くと、何列目かを言う例外になる', () => {
      throwsExactly(() => read` | ${timeline} : ${notifications}
        ${connection} | : ${supports} ${requires}`, '表 の 2行目の2列目: 1つのマスには、1行に1つ書きます（2つ目は、次の行に続けます）')
    })

    test('細部3: 1つのマスの2つを、罫線の記号でつないで書いても、例外になる', () => {
      throwsExactly(() => read` | ${timeline}
        ${connection} | ${supports} + ${requires}`, '表 の 2行目の1列目: 1つのマスには、1行に1つ書きます（2つ目は、次の行に続けます）')
    })

    test('細部4: 列の行のすぐ下の行に、行の名前が無いと、例外になる', () => {
      throwsExactly(() => read` | ${timeline}
                      | ${requires}`, '表 の 2行目: 行の名前を書きます（名前の無い行は、上の行の続きです）')
    })

    test('細部4: 列の行と最初の行の間に罫線を引いても、最初の行に、行の名前が無いと、例外になる', () => {
      throwsExactly(() => read` | ${timeline}
        ___ + ___
        ___           | ${requires}`, '表 の 3行目: 行の名前を書きます（名前の無い行は、上の行の続きです）')
    })

    test('細部6: 区切りと罫線と空白のほかの文字を書くと、書かれた文字を言う例外になる', () => {
      throwsExactly(() => read` | ${timeline}
        ${connection} | yes`, '表 の 2行目: 表に書けるのは ${変数} と、区切り（| :）と、罫線（_ . +）だけです（書かれたのは yes）')
      throwsExactly(() => read` | ${timeline}
        --- + ---
        ${connection} | ${supports}`, '表 の 2行目: 表に書けるのは ${変数} と、区切り（| :）と、罫線（_ . +）だけです（書かれたのは ------）')
    })

    test('マスの間を | で区切ると、例外になる', () => {
      throwsExactly(() => read` | ${timeline} : ${notifications}
        ${connection} | ${supports} | ${supports}`, '表 の 2行目: 行の名前と中身の間に、| を1つ書きます（マスの間は : です）')
    })

    test('| の無い行を書くと、例外になる', () => {
      throwsExactly(() => read` | ${timeline}
        ${connection} : ${supports}`, '表 の 2行目: 行の名前と中身の間に、| を1つ書きます（マスの間は : です）')
    })

    test('| の左に2つ書くと、例外になる', () => {
      throwsExactly(() => read` | ${timeline}
        ${connection} ${notifications} | ${supports}`, '表 の 2行目: | の左には、行の名前を1つだけ書きます')
    })

    test('列の行の左上のマスに値を書くと、例外になる', () => {
      throwsExactly(() => read`${connection} | ${timeline}
        ${connection} | ${supports}`, '表 の 1行目: 列の行は、左上のマスを空けます')
    })

    test('列の行に、空の列や、罫線の記号だけの列や、2つ書いた列があると、何列目かを言う例外になる', () => {
      throwsExactly(() => read` | ${timeline} :
        ${connection} | ${supports} :`, '表 の 1行目の2列目: 列には、まとまりを1つ書きます')
      throwsExactly(() => read` | ${timeline} : ___
        ${connection} | ${supports} :`, '表 の 1行目の2列目: 列には、まとまりを1つ書きます')
      throwsExactly(() => read` | ${timeline} ${notifications}
        ${connection} | ${supports}`, '表 の 1行目の1列目: 列には、まとまりを1つ書きます')
    })

    test('行が1つも無い表は、列の行の下に罫線を引いてあっても、列の行の位置を言う例外になる', () => {
      throwsExactly(() => read` | ${timeline}`, '表 の 1行目: 列の行の下に、1つ以上の行を書きます')
      throwsExactly(() => read`
         | ${timeline}
        ___ + ___
        ... + ...`, '表 の 2行目: 列の行の下に、1つ以上の行を書きます')
    })

    test('何も書いていない表と、罫線だけの表は、例外になる', () => {
      throwsExactly(() => read`
      `, '表: 表が空です。列の行と、1つ以上の行を書きます')
      throwsExactly(() => read`
        ___ + ___
        ... + ...
      `, '表: 表が空です。列の行と、1つ以上の行を書きます')
    })
  })
})
