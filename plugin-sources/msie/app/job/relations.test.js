/**
 * job の関係（relations.js）から決まる配置の仕様。3つの検証ライブラリのスキーマで、同じ配置になる。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { job } from './app.js'
import { jobArranged } from './relations.js'
import * as zod from './schema.zod.js'
import * as valibot from './schema.valibot.js'
import * as arktype from './schema.arktype.js'

const person = { kind: 'person', client: null, identity: null }
/** @param {import('./app.js').JobSchemas} schemas */
const infra = (schemas) => ({ worker: { step: async () => /** @type {const} */ ('advanced') }, nextId: () => 'job-1', schemas })

describe('job の関係と配置', () => {
  test('区画は ジョブの作業・言語の設定 の順で、言語の設定は、ためにある区画になるが、待たれても、役目を果たし終えてもいない', () => {
    const zones = jobArranged(infra(zod)).connect(person).arrange()

    assert.deepEqual(zones.map((zone) => [zone.name, zone.supporting, zone.awaited, zone.fulfilled]), [['ジョブの作業', false, false, false], ['言語の設定', true, false, false]])
  })

  test('強調は開始だけで、言語の設定の主な操作（言語を変更）は強調されない', () => {
    const zones = jobArranged(infra(zod)).connect(person).arrange()

    assert.deepEqual(zones.map((zone) => [zone.primary, zone.emphasized]), [['start', true], ['setLanguage', false]])
  })

  test('実行中の件数はジョブ一覧に付き、中断の要求と再試行は一覧の各項目に付き、ジョブの作業の主な操作は開始になる', () => {
    const [work, language] = jobArranged(infra(zod)).connect(person).arrange()

    assert.deepEqual(work.items, [
      { name: 'start', attached: [] },
      { name: 'jobs', attached: [{ name: 'runningCount', at: 'whole' }, { name: 'requestCancellation', at: 'each' }, { name: 'retry', at: 'each' }] },
    ])
    assert.equal(work.primary, 'start')
    assert.deepEqual(language.items, [{ name: 'language', attached: [] }, { name: 'setLanguage', attached: [] }])
    assert.equal(language.primary, 'setLanguage')
  })

  test('言語を English に切り替えると、区画の名前も切り替わり、置き方は変わらない', async () => {
    const session = jobArranged(infra(zod)).connect(person)
    const before = session.arrange()

    await Array.fromAsync(session.invoke('setLanguage', { language: 'en' }))

    const after = session.arrange()
    assert.deepEqual(after.map((zone) => zone.name), ['Job work', 'Language settings'])
    assert.deepEqual(after.map(({ name: _name, ...zone }) => zone), before.map(({ name: _name, ...zone }) => zone))
  })

  test('zod・valibot・arktype のどのスキーマで組み立てても、同じ配置になる', () => {
    const [byZod, byValibot, byArktype] = [zod, valibot, arktype].map((schemas) => jobArranged(infra(schemas)).connect(person).arrange())

    assert.equal(byZod.length, 2)
    assert.deepEqual(byValibot, byZod)
    assert.deepEqual(byArktype, byZod)
  })

  test('関係を付けない組み立て（app.js の関数）は、配置を持たない', () => {
    assert.equal(job(infra(zod)).connect(person).arrange(), null)
  })
})
