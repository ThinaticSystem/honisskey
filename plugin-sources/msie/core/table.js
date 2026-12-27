/**
 * 関係の表（罫線付きの表を、タグ付きテンプレートで書いたもの）を読む。表の形を読むのは、ここだけ。
 * 置かれた値が何か（まとまりか、観点か）は知らない。どこに、テンプレートの何番目の値が置かれたかだけを返す。
 * 値の種類と、関係としての誤り（自分自身との関係、同じ関係、輪）は、app.js の relate が確かめる。
 *
 *   列の行     左上のマスを空けて |、列を : で区切る
 *   行         行の名前、|、マスを : で区切る
 *   続きの行   行の名前が空の行は、上の行の続き
 *   罫線       _ . + は、罫線のために取ってある文字。どこに書かれていても、空白と同じに読む
 *
 * 揃えは意味を持たない。区切りの記号（| :）だけで読む。罫線は、数も、置き場所も、種類も確かめない。
 */

/**
 * @typedef {{ value: number, line: number }} Slot 置かれた値。value はテンプレートの何番目の値か（0 から）、line は書かれた行（1 から）
 * @typedef {{ row: number, column: number, value: number, line: number }} Mark
 *   マスに置かれた値。row は rows の中の位置、column は columns の中の位置。続きの行に書いたものは、line がその行になる
 * @typedef {{ columns: Slot[], rows: Slot[], marks: Mark[] }} Table columns は列の行に、rows は行の名前に置かれた値。書いた順
 */

/** 値を置いた場所の目印を挟む文字。表に書ける文字ではないので、書かれた文字と紛れない */
const MARK = '\u0000'
const PLACED = /\u0000(\d+)\u0000/g
/** 罫線のために取ってある文字 */
const RULING = /[_.+]/g
/** 区切りと空白 */
const SEPARATING = /[\s|:]/g

/**
 * @param {readonly string[]} raw タグ付きテンプレートの、エスケープを解釈する前の文字（strings.raw）
 * @param {string} where 例外の文言の先頭に出す位置（どの app の、何番目の表か）
 * @returns {Table}
 * @throws 表の形が崩れているとき。文言に、何行目か（マスのことなら何列目かも）が入る
 */
export function readTable(raw, where) {
  const source = raw.map((part, index) => `${index === 0 ? '' : `${MARK}${index - 1}${MARK}`}${part.replaceAll(MARK, '\uFFFD')}`).join('')
  /** @type {Slot[] | null} */
  let columns = null
  /** @type {Slot[]} */
  const rows = []
  /** @type {Mark[]} */
  const marks = []

  for (const [index, written] of source.split('\n').entries()) {
    const line = index + 1
    const at = `${where} の ${line}行目`
    const text = written.replace(RULING, ' ')
    if (text.trim() === '') continue
    const stray = text.replace(PLACED, '').replace(SEPARATING, '')
    if (stray !== '') throw new Error(`${at}: 表に書けるのは \${変数} と、区切り（| :）と、罫線（_ . +）だけです（書かれたのは ${stray}）`)

    const sides = text.split('|')
    if (sides.length !== 2) throw new Error(`${at}: 行の名前と中身の間に、| を1つ書きます（マスの間は : です）`)
    const label = placedIn(sides[0])
    const cells = sides[1].split(':').map(placedIn)
    if (label.length > 1 || sides[0].includes(':')) throw new Error(`${at}: | の左には、行の名前を1つだけ書きます`)

    if (columns === null) {
      if (label.length !== 0) throw new Error(`${at}: 列の行は、左上のマスを空けます`)
      columns = cells.map((cell, column) => {
        if (cell.length !== 1) throw new Error(`${at}の${column + 1}列目: 列には、まとまりを1つ書きます`)
        return { value: cell[0], line }
      })
      continue
    }

    if (cells.length !== columns.length) throw new Error(`${at}: マスが ${cells.length} 個です（列は ${columns.length} 個）`)
    if (label.length === 1) rows.push({ value: label[0], line })
    else if (rows.length === 0) throw new Error(`${at}: 行の名前を書きます（名前の無い行は、上の行の続きです）`)
    cells.forEach((cell, column) => {
      if (cell.length > 1) throw new Error(`${at}の${column + 1}列目: 1つのマスには、1行に1つ書きます（2つ目は、次の行に続けます）`)
      if (cell.length === 1) marks.push({ row: rows.length - 1, column, value: cell[0], line })
    })
  }

  if (columns === null) throw new Error(`${where}: 表が空です。列の行と、1つ以上の行を書きます`)
  if (rows.length === 0) throw new Error(`${where} の ${columns[0].line}行目: 列の行の下に、1つ以上の行を書きます`)
  return { columns, rows, marks }
}

/**
 * @param {string} text 区切りで分けた、ひとかたまり
 * @returns {number[]} そこに置かれた値（テンプレートの何番目か）。書いた順
 */
const placedIn = (text) => [...text.matchAll(PLACED)].map((match) => Number(match[1]))
