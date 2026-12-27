/** 顔に乗せると出る、利用者の紹介の窓（kit/misskey/user-preview.js と parts.js の avatar）。ホストの口が在るときだけ、顔の根の要素に付ける */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { avatar } from './misskey/parts.js'
import { followUserPreview } from './misskey/user-preview.js'

class FakeElement {}
Reflect.set(globalThis, 'HTMLElement', FakeElement)

const FACE = Object.freeze({ picture: 'https://misskey.invalid/a.png', page: 'https://misskey.invalid/@a', identifier: '@a', marks: [] })

/** 顔を 1 回描いて、根の要素に渡す ref を呼ぶ（Lit は、描くたびに、前の関数へ undefined、新しい関数へ要素を渡す） */
function draw(element, userId) {
  /** @type {((found?: unknown) => void)[]} */
  const refs = []
  const html = (/** @type {TemplateStringsArray} */ _strings, /** @type {unknown[]} */ ...values) => values
  avatar(FACE, 'ア', { html, nothing: null, ref: /** @type {any} */ ((run) => { refs.push(run); return null }) }, userId)
  for (const run of refs) run(element)
  return refs.length
}

function host() {
  /** @type {string[]} */
  const log = []
  followUserPreview((_element, userId) => {
    log.push(`on ${userId}`)
    return () => { log.push(`off ${userId}`) }
  })
  return log
}

describe('利用者の紹介の窓', () => {
  test('描き直しで付け直しは増えず、利用者が替われば付け替える', () => {
    const log = host()
    const element = new FakeElement()
    draw(element, 'u1')
    draw(element, 'u1')
    draw(element, 'u2')
    assert.deepEqual(log, ['on u1', 'off u1', 'on u2'])
    followUserPreview(undefined)
  })

  test('利用者でなくなった顔（同じ要素を使い回した）は、外す', () => {
    const log = host()
    const element = new FakeElement()
    draw(element, 'u1')
    draw(element, null)
    assert.deepEqual(log, ['on u1', 'off u1'])
    followUserPreview(undefined)
  })

  test('利用者でない顔と、口の無いホストでは、何もしない', () => {
    const log = host()
    draw(new FakeElement(), null)
    assert.deepEqual(log, [])
    followUserPreview(undefined)
    draw(new FakeElement(), 'u1')
  })
})
