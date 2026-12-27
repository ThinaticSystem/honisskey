/** 比べの道具（roles.report.js）が、わざと入れた違いを見つけること。通信しない */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { differencesOf } from './roles.report.js'

const scene = () => ({
  regions: { page: { found: true, controls: ['button「モゴモゴする」'], text: ['モゴモゴする', 'だれもいません'], marks: [] } },
  requests: ['mogomogo/speak/start {sdp,tracks} → 200 {sessionDescription,sessionId}', 'mogomogo/speak/stop {sessionId} → 204'],
  errors: [], http: [],
})
const planted = (change) => {
  const mine = scene()
  change(mine)
  return differencesOf(scene(), mine)
}

test('同じ場面は、差が無い', () => { assert.deepEqual(differencesOf(scene(), scene()), {}) })
test('文を 1 つ変えると、見つかる', () => {
  assert.deepEqual(planted((mine) => { mine.regions.page.text[1] = 'だれも居ません' })['page:文'], { source: ['だれもいません'], ours: ['だれも居ません'] })
})
test('要求を 1 つ足すと、見つかる', () => {
  assert.deepEqual(planted((mine) => { mine.requests.splice(1, 0, 'i {} → 200 {}') }).requests, { source: [], ours: ['i {} → 200 {}'] })
})
test('応答の欄を 1 つ抜くと、見つかる', () => {
  const found = planted((mine) => { mine.requests[0] = 'mogomogo/speak/start {sdp,tracks} → 200 {sessionId}' })
  assert.equal(found.requests.ours.length, 1)
})
test('API の答えの欄が 1 つ違っても、見つかる', () => {
  assert.deepEqual(Object.keys(differencesOf({ show: { guest: '200' } }, { show: { guest: '403' } })), ['show'])
})
test('要求の順だけが違っても、見つかる', () => {
  assert.equal(planted((mine) => { mine.requests.reverse() }).requests.order, true)
})
