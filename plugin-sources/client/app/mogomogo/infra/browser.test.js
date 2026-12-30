// browser.js: ブラウザーの外への口（閉じる時の送信と、端末ごとの保存）。API と知らせは、ホストの口で、ここには無い
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createBrowserEdges } from './browser.js'
import { ORIGIN, fakeScope } from './server.fixture.js'

test('閉じる時の送信は、token を本文の i にして sendBeacon で送る。token が無ければ、名乗らない', async () => {
  const scope = fakeScope()
  createBrowserEdges({ origin: ORIGIN, token: 'test-token', scope }).beacon('mogomogo/speak/stop', { sessionId: 's' })
  createBrowserEdges({ origin: ORIGIN, token: null, scope }).beacon('mogomogo/listen/stop', { sessionId: 't' })
  assert.deepEqual(scope.beacons.map((beacon) => beacon.url), [`${ORIGIN}/api/mogomogo/speak/stop`, `${ORIGIN}/api/mogomogo/listen/stop`])

  assert.deepEqual(await Promise.all(scope.beacons.map(async (beacon) => JSON.parse(await beacon.body.text()))), [
    { sessionId: 's', i: 'test-token' },
    { sessionId: 't' },
  ])
})

test('端末の保存は、プラグインの名前を頭にする。使えない端末では、覚えないだけ', (t) => {
  t.mock.method(console, 'error', () => {})
  const scope = fakeScope()
  const { device } = createBrowserEdges({ origin: ORIGIN, token: null, scope })
  device.set('inputDevice', { id: 'a' })

  assert.equal(scope.stored.get('mogomogo:inputDevice'), '{"id":"a"}')
  assert.deepEqual(device.get('inputDevice'), { id: 'a' })

  scope.localStorage.getItem = scope.localStorage.setItem = () => { throw new Error('denied') }
  assert.equal(device.get('inputDevice'), null)

  device.set('inputDevice', null)
})

test('自前の fetch と WebSocket は、製品の file に無い。端末の口が出るのは、この directory の製品の file のうち browser.js だけ', () => {
  const files = readdirSync(import.meta.dirname).filter((name) => name.endsWith('.js') && !/\.(test|fixture)\.js$/.test(name))
  const using = (/** @type {RegExp} */ pattern) => files.filter((name) => pattern.test(readFileSync(join(import.meta.dirname, name), 'utf8')))
  assert.deepEqual(using(/\bfetch\s*\(|new\s+\w*WebSocket|XMLHttpRequest|EventSource/), [])
  assert.deepEqual(using(/sendBeacon|localStorage|\bnavigator\./), ['browser.js'])
})
