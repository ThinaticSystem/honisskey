/**
 * テスト用のページ: 複数のものを指す入力（いくつでも選べる選択）を持つ、小さな定義。題材を持たない。
 * 札（もの）が3つ。束ねる（bundle）は、札をいくつでも指す（省けない）。添える（attach）は、同じ入力を省ける。
 * どちらも、ものを1つ指す入力を持たないので、ものの操作にならず、ふつうのフォームとして描かれる。
 * 届いた入力は、testControl.received に残る（指した札の、見分ける値の並び。項目ごと省かれたら omitted）。
 */
import { z } from 'zod'
import { app, operation, present, state } from '../../core/index.js'
import { entity, fields, id, ref } from '../../schema/zod.js'
import { start } from './observe.js'

/** @type {(string[] | 'omitted')[]} */
const received = []

/** @param {Record<string, unknown>} input 実行に届いた入力。ものを指す入力は、指したものの実体になっている */
const record = (input) => {
  received.push(Object.hasOwn(input, 'tags') ? /** @type {{ id: string }[]} */ (input.tags).map((found) => found.id) : 'omitted')
}

const tag = entity('severalTag', fields({ id: id('札ID') }))

const several = app('several', () => {
  const tags = [{ id: 'red' }, { id: 'green' }, { id: 'blue' }]
  present(state('tags', z.array(tag), { read: () => tags }), { name: '札' })
  present(operation('bundle', { input: fields({ tags: z.array(ref(tag, '札')).meta({ title: '束ねる札' }) }), changes: [], run: record }), { name: '束ねる' })
  present(operation('attach', { input: fields({ tags: z.array(ref(tag, '札')).meta({ title: '添える札' }).optional() }), changes: [], run: record }), { name: '添える' })
})

globalThis.testControl = { received: () => received }
globalThis.started = start(several(undefined))
