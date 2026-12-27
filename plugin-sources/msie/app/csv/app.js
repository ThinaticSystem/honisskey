/**
 * CSV の取込・検証・出力の宣言。
 * 扱うのは CSV の文字列だけで、どこから受け取りどこへ渡すかは、contentMediaType を見たターゲット側が決める。
 */
import { z } from 'zod'
import { app, state, operation, present, derived, multiline } from '../../core/index.js'
import { fields, id } from '../../schema/zod.js'

const HEADER = 'id,name,quantity,price'
const MAX_CSV_SIZE_IN_BYTES = 1_000_000
const CSV = Object.freeze({ contentMediaType: 'text/csv' })

/**
 * @typedef {{ id: string, name: string, quantity: number, price: string, total: string }} Row price と total は小数2桁の十進文字列
 * @typedef {{ line: number, message: string }} Problem line は 1 から数えた物理行番号
 * @typedef {{ original: string | null, rows: Row[], problems: Problem[] }} Imported original は取り込んだ原文。未取込は null
 */

const money = z.string().regex(/^\d+\.\d{2}$/)
// 取り込めた行の ID は重ならない（重なった行は検証エラーになる）ので、行を見分ける項目にする
const row = fields({
  id: id('ID'),
  name: z.string().meta({ title: '名前' }),
  quantity: z.int().meta({ title: '数量' }),
  price: money.meta({ title: '単価' }),
  total: money.meta({ title: '合計' }),
})
// 検証エラーには、見分ける項目が無い
const problem = fields({ line: z.int().meta({ title: '行' }), message: z.string().meta({ title: '内容' }) })
// NOTE: バイト数の上限は JSON Schema に現れない（refine は変換で落ちる）。上限を知らせたいターゲットが出たら maxLength も併記する
const csvText = z.string()
  .refine((text) => new TextEncoder().encode(text).length <= MAX_CSV_SIZE_IN_BYTES, { error: `${MAX_CSV_SIZE_IN_BYTES}バイト以下にしてください` })
  .meta({ title: 'CSV本文', ...CSV, ...multiline })

export const csv = app('csv', () => {
  /** @type {Imported} */
  let imported = { original: null, rows: [], problems: [] }

  const rows = state('rows', z.array(row), { read: () => imported.rows })
  const problems = state('problems', z.array(problem), { read: () => imported.problems })

  const importCsv = operation('import', {
    input: fields({ csv: csvText }),
    changes: [rows, problems],
    yields: fields({ rowCount: z.int().meta({ title: '有効な行数' }), problemCount: z.int().meta({ title: '検証エラー数' }) }),
    run: ({ csv: text }) => {
      imported = validateCsv(/** @type {string} */ (text))
      return { rowCount: imported.rows.length, problemCount: imported.problems.length }
    },
  })
  // 取り込み済みで、検証エラーが無いこと。状態に依る実行条件なので derived で書く。
  // 取り込み済みかどうかは、行が1つ以上あることで見分ける（取り込んで検証エラーが無ければ、有効な行が必ず1つ以上ある。validateCsv の「データ行が必要です」）
  const exportable = derived([rows, problems], ([valid, found]) => /** @type {Row[]} */ (valid).length > 0 && /** @type {Problem[]} */ (found).length === 0)

  const exportCsv = operation('export', {
    when: exportable,
    changes: [],
    yields: z.string().meta(CSV),
    run: () => toCsv(imported.rows),
  })

  present(importCsv, { name: 'CSVを検証', purpose: 'CSV本文を取り込み、行番号付きで検証する' })
  present(problems, { name: '検証エラー' })
  present(rows, { name: '変換プレビュー' })
  present(exportCsv, { name: 'CSVを出力', purpose: '検証済みの変換結果をCSV本文として出力する' })
})

/**
 * CSV を行とセルに分ける。引用符、二重引用符によるエスケープ、セル内の改行を扱う。
 * @param {string} text
 * @returns {{ rows: { line: number, cells: string[] }[], problems: Problem[] }}
 *   line はその行が始まった物理行番号。セル内の改行も1行に数える。構文の問題を見つけたら、そこで読むのをやめる
 */
function parseCsv(text) {
  const rows = []
  const problems = []
  let cells = []
  let cell = ''
  let line = 1
  let rowLine = 1
  let quoted = false
  // 引用符を閉じた直後。このあとに続けられるのは、セルか行の終わりだけ
  let closed = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"'
        index += 1
      } else if (char === '"') {
        quoted = false
        closed = true
      } else {
        cell += char
        if (char === '\n') line += 1
      }
    } else if (char === '"' && cell === '' && !closed) {
      quoted = true
    } else if (char === ',') {
      cells.push(cell)
      cell = ''
      closed = false
    } else if (char === '\n' || char === '\r') {
      rows.push({ line: rowLine, cells: [...cells, cell] })
      cells = []
      cell = ''
      closed = false
      if (char === '\r' && text[index + 1] === '\n') index += 1
      line += 1
      rowLine = line
    } else if (char === '"' || closed) {
      problems.push({ line, message: '引用符の位置が不正です' })
      break
    } else {
      cell += char
    }
  }
  if (quoted) problems.push({ line: rowLine, message: '引用符が閉じられていません' })
  if (problems.length === 0 && (cells.length > 0 || cell !== '' || closed)) rows.push({ line: rowLine, cells: [...cells, cell] })
  return { rows, problems }
}

/**
 * CSV を検証し、問題の無い行だけを合計付きの行へ変換する。
 * @param {string} text
 * @returns {Imported}
 */
function validateCsv(text) {
  const { rows: parsed, problems } = parseCsv(text.replace(/^\uFEFF/, ''))
  if (parsed.length === 0 || parsed[0].cells.join(',') !== HEADER) problems.push({ line: 1, message: `見出しは ${HEADER} が必要です` })
  /** @type {Map<string, number>} ID から、最初に現れた行番号へ */
  const firstLineOfId = new Map()
  /** @type {Row[]} */
  const rows = []
  for (const { line, cells } of parsed.slice(1)) {
    /** @param {string} message */
    const report = (message) => { problems.push({ line, message }) }
    if (cells.length !== 4) {
      report('列数は4列です')
      continue
    }
    const [id, name, quantity, price] = cells
    if (!/^[A-Za-z0-9_-]+$/.test(id)) report('IDは英数字・_・-のみです')
    if (firstLineOfId.has(id)) report(`ID「${id}」は${firstLineOfId.get(id)}行目と重複しています`)
    else firstLineOfId.set(id, line)
    if (name.trim() === '') report('名前が空です')
    if (/^[=+\-@\t\r]/.test(name.trimStart())) report('表計算で式として実行される名前は出力できません')
    if (!/^(0|[1-9]\d*)$/.test(quantity) || !Number.isSafeInteger(Number(quantity))) report('数量は安全な非負整数です')
    if (!/^(0|[1-9]\d*)\.\d{2}$/.test(price) || !Number.isSafeInteger(Number(price.replace('.', '')))) report('価格は非負の小数2桁です')
    if (problems.some((found) => found.line === line)) continue
    const totalInCents = Number(quantity) * Number(price.replace('.', ''))
    if (!Number.isSafeInteger(totalInCents)) {
      report('合計が安全な整数の範囲を超えます')
      continue
    }
    rows.push({
      id,
      name: name.trim(),
      quantity: Number(quantity),
      price,
      total: `${Math.floor(totalInCents / 100)}.${String(totalInCents % 100).padStart(2, '0')}`,
    })
  }
  if (parsed.length <= 1) problems.push({ line: 1, message: 'データ行が必要です' })
  return { original: text, rows, problems }
}

/**
 * @param {readonly Row[]} rows
 * @returns {string} 合計列を足した CSV。改行は CRLF
 */
function toCsv(rows) {
  /** @param {string} value */
  const quote = (value) => (/[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value)
  const lines = rows.map((row) => [row.id, row.name, String(row.quantity), row.price, row.total].map(quote).join(','))
  return `${[`${HEADER},total`, ...lines].join('\r\n')}\r\n`
}
