/**
 * present に書く、操作の短い名前（shortName）と、済んだことを知らせる文（done）。名前は、どちらも仮
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { app, derived, operation, present, state } from './index.js'
import { entity, fields, id, ref } from '../schema/zod.js'

const member = entity('member', fields({ id: id('ID'), name: z.string().meta({ title: '名前' }) }), { name: (found) => found.name })

/** @param {(atoms: { invite: import('./app.js').OperationHandle, members: import('./app.js').StateHandle, language: import('./app.js').StateHandle }) => void} presenting */
const built = (presenting) => app('presentText', () => {
  const language = state('language', z.enum(['ja', 'en']), { read: () => 'ja' })
  const members = state('members', z.array(member), { read: () => [{ id: 'm1', name: 'ゆず' }] })
  const invite = operation('invite', { input: fields({ user: ref(member, '相手') }), changes: [members], run: () => {} })
  presenting({ invite, members, language })
})({})
/** @param {import('./app.js').Definition} definition */
const viewsOf = (definition) => definition.connect({ kind: 'person', client: null, identity: null }).describe()

describe('操作の短い名前と、済んだことを知らせる文', () => {
  test('書いた操作の表現の text に、shortName と done が入る。name は、正式な名前のまま。文は、derived でも書ける', () => {
    const views = viewsOf(built(({ invite, members, language }) => {
      present(members, { name: 'メンバー' })
      present(invite, { name: '招待する(メンバーに加える)', shortName: '招待', done: derived([language], ([chosen]) => (chosen === 'ja' ? '{user}を招待しました' : 'Invited {user}')) })
    }))
    assert.deepEqual(views.map((view) => view.text), [{ name: 'メンバー', purpose: null }, { name: '招待する(メンバーに加える)', purpose: null, shortName: '招待', done: '{user}を招待しました' }])
  })

  test('書いていない操作と、状態の表現は、前と同じ鍵だけを持つ', () => {
    const views = viewsOf(built(({ invite, members }) => {
      present(members, { name: 'メンバー' })
      present(invite, { name: '招待する' })
    }))
    assert.deepEqual(views.map((view) => Object.keys(view.text)), [['name', 'purpose'], ['name', 'purpose']])
    assert.deepEqual(views.map((view) => Object.hasOwn(view, 'extensions')), [false, false])
  })

  test('操作でないものに書いたとき、文字でも derived でもないとき、done の {…} が、ものを指す入力の名前でないときは、例外', () => {
    assert.throws(() => built(({ members }) => { present(members, { name: 'メンバー', shortName: '人' }) }), /members は操作ではないので shortName を指定できません/)
    assert.throws(() => built(({ members }) => { present(members, { name: 'メンバー', done: '読みました' }) }), /members は操作ではないので done を指定できません/)
    assert.throws(() => built(({ invite }) => { present(invite, { name: '招待する', shortName: /** @type {never} */ (3) }) }), /invite の shortName は文字列か derived です/)
    assert.throws(() => viewsOf(built(({ invite }) => { present(invite, { name: '招待する', done: '{name}を招待しました' }) })), /invite の done の \{name\} は、ものを指す入力の名前ではありません（在るのは user）/)
  })
})
