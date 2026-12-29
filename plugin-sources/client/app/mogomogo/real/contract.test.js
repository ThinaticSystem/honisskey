// 約束: port.js の口が全部ある・余分が無い・通信は transport.js だけ
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createRealInfra } from './session.js'
import { fakePorts } from './host.fixture.js'

/** @param {string} source @param {string} typedef @returns {string[]} その typedef の @property の名前 */
function membersOf(source, typedef) {
  const block = source.split('/**').map((part) => part.split('*/')[0]).find((part) => new RegExp(`@typedef \\{object\\} ${typedef}\\b`).test(part))
  if (block === undefined) throw new Error(`typedef が無い: ${typedef}`)
  return block.split('@property ').slice(1).map((property) => {
    // 型の {…} は入れ子になるので、対応する閉じ括弧の後を名前にする
    let depth = 0
    for (let at = 0; at < property.length; at += 1) {
      if (property[at] === '{') depth += 1
      if (property[at] === '}' && (depth -= 1) === 0) return /^\s*\[?([A-Za-z_$][\w$]*)/.exec(property.slice(at + 1))[1]
    }
    throw new Error(`型が読めない: ${property.slice(0, 80)}`)
  })
}

const port = readFileSync(join(import.meta.dirname, '..', 'port.js'), 'utf8')

test('MogomogoInfra・MogomogoSession の口が全部あり、余分が無い', async () => {
  const infra = await createRealInfra(
    {
      origin: 'https://example.invalid',
      token: () => null,
      user: () => null,
      ...fakePorts({ origin: 'https://example.invalid', token: null, realtime: false }).ports,
    },
    { language: () => 'ja' },
  )
  // close は、口の外の、片付け（入口は持たないが、試験が使う）
  assert.deepEqual(Object.keys(infra).filter((name) => name !== 'close').sort(), membersOf(port, 'MogomogoInfra').sort())
  assert.deepEqual(Object.keys(infra.session).sort(), membersOf(port, 'MogomogoSession').sort())
  infra.close()
})

test('自前の fetch と WebSocket は、製品の file に無い。端末の口が出るのは、この directory の製品の file のうち transport.js だけ', () => {
  const files = readdirSync(import.meta.dirname).filter((name) => name.endsWith('.js') && !name.endsWith('.test.js') && !name.endsWith('.fixture.js'))
  assert.deepEqual(files.sort(), ['ears.js', 'errors.js', 'muttering.js', 'session.js', 'settings.js', 'transport.js'])
  const using = (/** @type {RegExp} */ pattern) => files.filter((name) => pattern.test(readFileSync(join(import.meta.dirname, name), 'utf8')))
  assert.deepEqual(using(/\bfetch\s*\(|new\s+\w*WebSocket|XMLHttpRequest|EventSource/), [])
  assert.deepEqual(using(/sendBeacon|localStorage|\bnavigator\./), ['transport.js'])
})
