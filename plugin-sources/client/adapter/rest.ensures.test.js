/**
 * rest アダプターが、語の一式・段 2 の語（済むと成り立つこと・確かめ・重み）と、導いたもの（排他な操作の組）を写すことの仕様。
 * 確かめ済みの印は、要求のヘッダー（x-confirmed: true）。本文の入力には、入れない。印なしで呼ぶと、実行せずに、428 と、問いの文を返す。
 * OpenAPI では、その操作に、説明の文と、独自キー（x-ensures・x-exclusive-with・x-confirm・x-weight）で添える。待ち受けは 127.0.0.1 だけ。
 */
import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { rest } from './rest.js'
import { plain } from './arranged.fixture.js'
import { library, worldOf } from './ensures.fixture.js'

/** @type {import('./rest.js').RestAdapter[]} */
const servers = []
afterEach(async () => { await Promise.all(servers.splice(0).map((server) => server.close())) })

/** @param {import('../core/app.js').Definition} definition @returns {Promise<string>} 待ち受けた URL */
async function serve(definition) {
  const server = rest()
  servers.push(server)
  await server.mount(definition)
  return /** @type {string} */ (server.url())
}
/** @param {string} url */
const openApiOf = async (url) => (await fetch(`${url}/openapi.json`)).json()
/** @param {string} url @param {string} name 操作の名前 @param {unknown} [input] @param {Record<string, string>} [headers] */
const invoke = async (url, name, input = {}, headers = {}) => {
  const response = await fetch(`${url}/operations/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(input) })
  const text = await response.text()
  return { status: response.status, body: text === '' ? null : JSON.parse(text) }
}

const ASKED = { code: 'confirmation_required', message: '実行の前に、確かめが要ります', question: '本を返しますか？' }

describe('rest アダプターと、済むと成り立つこと・確かめ・重み', () => {
  describe('基本', () => {
    test('確かめを宣言した操作を、印なしで呼ぶと、実行せずに、428 と、問いの文を返す', async () => {
      const world = worldOf()
      const url = await serve(library(world))
      await fetch(`${url}/states/books`)

      const asked = await invoke(url, 'giveBack', { book: 'b2' })

      assert.deepEqual(asked, { status: 428, body: { error: ASKED } })
      assert.equal(world.lent.has('b2'), true)
    })

    test('ヘッダー x-confirmed: true を付けて呼ぶと、実行する（204）', async () => {
      const world = worldOf()
      const url = await serve(library(world))
      await fetch(`${url}/states/books`)

      const done = await invoke(url, 'giveBack', { book: 'b2' }, { 'x-confirmed': 'true' })

      assert.deepEqual(done, { status: 204, body: null })
      assert.equal(world.lent.has('b2'), false)
    })

    test('OpenAPI: 済むと成り立つことと、どちらか一方だけ実行できる操作を、説明の文と、独自キーで添える', async () => {
      const document = await openApiOf(await serve(library(worldOf())))
      const borrow = document.paths['/operations/borrow'].post

      assert.equal(borrow.description, '済むと、book に指したものは、貸し出し中 が true\nどちらか一方だけ実行できる操作: giveBack（貸し出し中 について）')
      assert.deepEqual(borrow['x-ensures'], { book: { condition: { type: 'object', properties: { lent: { type: 'boolean', const: true } }, required: ['lent'] } } })
      assert.deepEqual(borrow['x-exclusive-with'], ['giveBack'])
      assert.equal(borrow['x-weight'], 'primary')
    })
  })

  describe('通常', () => {
    test('OpenAPI: 確かめを宣言した操作は、ヘッダーの引数と、428 の応答と、問いの文（x-confirm）を持つ。入力による確かめは、byInput', async () => {
      const document = await openApiOf(await serve(library(worldOf())))
      const giveBack = document.paths['/operations/giveBack'].post
      const discard = document.paths['/operations/discard'].post

      assert.deepEqual(giveBack.parameters.map((parameter) => [parameter.name, parameter.in, parameter.required, parameter.schema]), [['x-confirmed', 'header', false, { type: 'string', enum: ['true'] }]])
      assert.equal(typeof giveBack.responses['428'].description, 'string')
      assert.deepEqual([giveBack['x-confirm'], discard['x-confirm'], discard['x-weight']], [{ question: '本を返しますか？' }, { byInput: true }, 'danger'])
      assert.equal(Object.hasOwn(document.paths['/operations/borrow'].post.responses, '428'), false)
      assert.equal(Object.hasOwn(document.paths['/operations/borrow'].post, 'parameters'), false)
    })

    test('OpenAPI: 失敗の形（Failure）が、確かめが要る断りの種類と、問いの文を持つ', async () => {
      const document = await openApiOf(await serve(library(worldOf())))
      const { properties } = document.components.schemas.Failure

      assert.deepEqual(properties.code.enum.slice(-3), ['rate_limited', 'already_done', 'confirmation_required'])
      assert.deepEqual(properties.question, { type: 'string' })
    })

    test('もう済んでいる操作は、409 と already_done。確かめより先に断る（印が無くても、428 にならない）', async () => {
      const url = await serve(library(worldOf()))
      await fetch(`${url}/states/books`)

      const again = await invoke(url, 'giveBack', { book: 'b1' })

      assert.deepEqual(again, { status: 409, body: { error: { code: 'already_done', message: '指したものは、もう「貸し出し中 が false」です' } } })
    })

    test('入力による確かめ: 問いの文が返る入力のときだけ、428', async () => {
      const url = await serve(library(worldOf()))
      await fetch(`${url}/states/books`)

      const plainBook = await invoke(url, 'discard', { book: 'b1' })
      const rare = await invoke(url, 'discard', { book: 'b3' })

      assert.equal(plainBook.status, 204)
      assert.deepEqual([rare.status, rare.body.error.question], [428, '珍しい本本3を捨てますか？'])
    })
  })

  describe('特殊', () => {
    test('印は、ヘッダーの値が true のときだけ。ほかの値と、本文の中の同じ名前は、印にならない', async () => {
      const world = worldOf()
      const url = await serve(library(world))
      await fetch(`${url}/states/books`)

      const other = await invoke(url, 'giveBack', { book: 'b2' }, { 'x-confirmed': 'yes' })
      const inBody = await invoke(url, 'giveBack', { book: 'b2', confirmed: true })

      assert.equal(other.status, 428)
      // 本文の、宣言に無い項目は、入力の検証で断られる
      assert.equal(inBody.status, 400)
      assert.equal(world.lent.has('b2'), true)
    })

    test('途中の要素も返す形（NDJSON）でも、確かめが要る断りは、428 の1行', async () => {
      const url = await serve(library(worldOf()))
      await fetch(`${url}/states/books`)

      const response = await fetch(`${url}/operations/giveBack`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/x-ndjson' }, body: JSON.stringify({ book: 'b2' }) })

      assert.equal(response.status, 428)
      assert.deepEqual(JSON.parse((await response.text()).trim()), { last: true, error: ASKED })
    })

    test('語を書いていない定義の文書は、独自キーも、ヘッダーの引数も、足した種類も持たない', async () => {
      const document = await openApiOf(await serve(plain.csv()))
      const text = JSON.stringify(document)

      for (const word of ['x-ensures', 'x-exclusive-with', 'x-confirm', 'x-weight', 'x-confirmed', 'confirmation_required', '"428"']) assert.equal(text.includes(word), false, word)
    })
  })
})
