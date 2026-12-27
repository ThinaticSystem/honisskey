/**
 * どのアプリにも要る、項目の添え書き（項目の役 itemprop・値を埋める文言 valueText と、その短い形 shortValueText・項目の調子 tone・入力の、いまの値の出どころ current）と、
 * 数のきざみ（標準の multipleOf）を、形として読むこと。名前は、どれも仮
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { ITEMPROPS, TONES, current, filledValueText, itemprop, shapeOf, shortValueText, tone, unitText, valueText } from './index.js'

/** @param {import('zod').ZodType} schema @returns {import('./standard.js').JsonSchema} */
const json = (schema) => /** @type {never} */ (z.toJSONSchema(schema))
/** @param {import('zod').ZodType} schema @returns {import('./shape.js').Field[]} 項目の決まった object の、項目 */
const fieldsOf = (schema) => {
  const shape = shapeOf(json(schema))
  return shape.kind === 'object' ? shape.fields : []
}

describe('項目の役（itemprop）', () => {
  test('閉じた集合は 7 つ。書く定数は、鍵 x-itemprop を 1 つ持つ', () => {
    assert.deepEqual(ITEMPROPS, ['author', 'published', 'content', 'summary', 'image', 'url', 'identifier'])
    assert.deepEqual(itemprop.content, { 'x-itemprop': 'content' })
    assert.deepEqual(Object.keys(itemprop), [...ITEMPROPS])
  })

  test('項目のメタデータに展開して書くと、その項目の形の itemprop に入る。書いていない項目は、鍵を持たない', () => {
    const fields = fieldsOf(z.object({
      id: z.string(),
      at: z.iso.datetime().meta({ ...itemprop.published }),
      by: z.string().meta({ ...itemprop.author }),
      text: z.string().meta({ ...itemprop.content }),
      lead: z.string().meta({ ...itemprop.summary }).nullable(),
      picture: z.url().meta({ ...itemprop.image }).nullable(),
      page: z.url().meta({ ...itemprop.url }),
      handle: z.string().meta({ ...itemprop.identifier }),
    }))
    assert.deepEqual(fields.map((field) => [field.key, field.shape.itemprop ?? null]), [['id', null], ['at', 'published'], ['by', 'author'], ['text', 'content'], ['lead', 'summary'], ['picture', 'image'], ['page', 'url'], ['handle', 'identifier']])
    const picture = fields[5].shape
    assert.equal(picture.kind === 'optional' ? picture.inner.itemprop : null, 'image', 'null を許す項目は、内側にも')
    assert.equal(Object.hasOwn(fields[0].shape, 'itemprop'), false)
  })

  test('作った人（author）は、文字でも、もの（object）でもよい', () => {
    assert.equal(fieldsOf(z.object({ by: z.object({ name: z.string() }).meta({ ...itemprop.author }) }))[0].shape.itemprop, 'author')
  })

  test('知らない役、値の種類に合わない役、1 つの object に同じ役 2 つは、位置を言う例外', () => {
    assert.throws(() => shapeOf(json(z.object({ a: z.string().meta({ 'x-itemprop': 'auther' }) }))), /#\/properties\/a の x-itemprop（"auther"）は、知らない役です（在る役は author \/ published \/ content \/ summary \/ image \/ url \/ identifier）/)
    assert.throws(() => shapeOf(json(z.object({ a: z.string().meta({ ...itemprop.image }) }))), /#\/properties\/a の x-itemprop: image は、URI の文字列（format: uri）にだけ書けます/)
    assert.throws(() => shapeOf(json(z.object({ a: z.int().meta({ ...itemprop.url }) }))), /x-itemprop: url は、URI の文字列/)
    assert.throws(() => shapeOf(json(z.object({ a: z.string().meta({ ...itemprop.published }) }))), /x-itemprop: published は、時刻の文字列（format: date-time）にだけ書けます/)
    assert.throws(() => shapeOf(json(z.object({ a: z.int().meta({ ...itemprop.identifier }) }))), /#\/properties\/a の x-itemprop: identifier は、文字列にだけ書けます/)
    assert.throws(() => shapeOf(json(z.object({ a: z.string().meta({ ...itemprop.content }), b: z.string().meta({ ...itemprop.content }) }))), /# の項目のうち、2 つ以上に、同じ役（x-itemprop: content）が書かれています/)
  })

  test('見分ける名（identifier）は、ものの鍵（x-key）とは、別の項目に書ける（鍵は、内部の ID。見分ける名は、人が読む名）', () => {
    const fields = fieldsOf(z.object({ id: z.string().meta({ 'x-key': true }), handle: z.string().meta({ ...itemprop.identifier }) }))
    assert.deepEqual(fields.map((field) => [field.key, field.itemKey, field.shape.itemprop ?? null]), [['id', true, null], ['handle', false, 'identifier']])
  })

  test('絵の読み方は、役（image）だけ。format: uri と contentMediaType: image/* の組は、もう、役としては読まない（contentMediaType は、その文字そのものの中身の種類のまま）', () => {
    const [field] = fieldsOf(z.object({ picture: z.url().meta({ contentMediaType: 'image/*' }) }))
    assert.equal(field.shape.itemprop, undefined)
    assert.equal(field.shape.kind === 'text' ? field.shape.mediaType : null, 'image/*')
  })
})

describe('値を埋める文言（valueText）', () => {
  test('数の項目に書くと、形の valueText に、文言のまま入る。値を埋めるのは、filledValueText', () => {
    const [count, limit] = fieldsOf(z.object({ count: z.int().meta({ title: '人数', ...valueText('{n}人が聞いています') }).nullable(), limit: z.number().meta({ ...valueText('残り {count} 点') }) }))
    assert.equal(count.shape.valueText, '{n}人が聞いています')
    assert.equal(limit.shape.valueText, '残り {count} 点')
    assert.equal(filledValueText('{n}人が聞いています', 3), '3人が聞いています')
    assert.equal(filledValueText('残り {count} 点', 0.5), '残り 0.5 点')
  })

  test('値を埋める所が、ちょうど 1 つでない文言と、数でない項目は、位置を言う例外', () => {
    assert.throws(() => shapeOf(json(z.object({ n: z.int().meta({ ...valueText('人が聞いています') }) }))), /#\/properties\/n の x-value-text は、値を埋める所（\{…\}）を、ちょうど 1 つ持つ文にします/)
    assert.throws(() => shapeOf(json(z.object({ n: z.int().meta({ ...valueText('{a}と{b}') }) }))), /ちょうど 1 つ持つ文にします/)
    assert.throws(() => shapeOf(json(z.object({ n: z.string().meta({ ...valueText('{n}さん') }) }))), /x-value-text は、数（整数・数値）の項目にだけ書けます/)
  })
})

describe('値を埋める文言の、短い形（shortValueText）', () => {
  test('数の項目に、valueText と並べて書くと、形の shortValueText に、文言のまま入る（null との組でも）。書かなければ、鍵ごと無い', () => {
    const [count, plain] = fieldsOf(z.object({ count: z.int().meta({ ...valueText('{n}人が聞いています'), ...shortValueText('{n}人') }).nullable(), plain: z.int().meta({ ...valueText('{n}人') }) }))
    assert.deepEqual(shortValueText('{n}人'), { 'x-short-value-text': '{n}人' })
    assert.equal(count.shape.shortValueText, '{n}人')
    assert.equal(count.shape.valueText, '{n}人が聞いています')
    assert.equal(Object.hasOwn(plain.shape, 'shortValueText'), false)
    assert.equal(filledValueText('{n}人', 3), '3人')
  })

  test('値を埋める所が、ちょうど 1 つでない文言と、数でない項目は、位置を言う例外', () => {
    assert.throws(() => shapeOf(json(z.object({ n: z.int().meta({ ...shortValueText('人') }) }))), /#\/properties\/n の x-short-value-text は、値を埋める所（\{…\}）を、ちょうど 1 つ持つ文にします/)
    assert.throws(() => shapeOf(json(z.object({ n: z.string().meta({ ...shortValueText('{n}さん') }) }))), /x-short-value-text は、数（整数・数値）の項目にだけ書けます/)
  })
})

describe('入力の、いまの値の出どころ（current）', () => {
  test('値そのものの入力に書くと、形の current に、項目の名前が入る。書かなければ、鍵ごと無い', () => {
    const [volume, name, plain] = fieldsOf(z.object({ volume: z.number().min(0).max(1).meta({ ...current('volume') }), name: z.string().meta({ ...current('title') }), plain: z.number() }))
    assert.deepEqual(current('volume'), { 'x-current': 'volume' })
    assert.equal(volume.shape.current, 'volume')
    assert.equal(name.shape.current, 'title')
    assert.equal(Object.hasOwn(plain.shape, 'current'), false)
  })

  test('空の名前と、値そのものでない入力（object・一覧）は、位置を言う例外', () => {
    assert.throws(() => shapeOf(json(z.object({ a: z.number().meta({ 'x-current': '' }) }))), /#\/properties\/a の x-current は、指したものの、項目の名前（空でない文字）にします/)
    assert.throws(() => shapeOf(json(z.object({ a: z.array(z.number()).meta({ ...current('levels') }) }))), /x-current は、値そのものの入力（文字・数・真偽・選択肢）にだけ書けます/)
  })
})

describe('数の単位（unitText）', () => {
  test('数の項目に書くと、形の unitText に、単位の文字が入る（null との組でも）。書かなければ、鍵ごと無い', () => {
    const [minutes, plain] = fieldsOf(z.object({ minutes: z.int().meta({ ...unitText('分') }).nullable(), plain: z.int() }))
    assert.deepEqual(unitText('分'), { 'x-unit-text': '分' })
    assert.equal(minutes.shape.unitText, '分')
    assert.equal(Object.hasOwn(plain.shape, 'unitText'), false)
  })

  test('空の単位と、数でない項目は、例外', () => {
    assert.throws(() => shapeOf(json(z.object({ n: z.int().meta({ 'x-unit-text': '' }) }))), /#\/properties\/n の x-unit-text は、単位の名前（空でない文字）にします/)
    assert.throws(() => shapeOf(json(z.object({ n: z.string().meta({ ...unitText('分') }) }))), /x-unit-text は、数（整数・数値）の項目にだけ書けます/)
  })
})

describe('数のきざみ（標準の multipleOf）', () => {
  test('正のきざみを書いた数は、形の step に持つ。書かなければ、鍵ごと無い', () => {
    const [volume, plain, whole] = fieldsOf(z.object({ volume: z.number().min(0).max(1).multipleOf(0.01), plain: z.number().min(0).max(1), whole: z.int().multipleOf(5) }))
    assert.deepEqual(volume.shape.kind === 'number' ? [volume.shape.min, volume.shape.max, volume.shape.step] : null, [0, 1, 0.01])
    assert.equal(Object.hasOwn(plain.shape, 'step'), false)
    assert.equal(whole.shape.kind === 'integer' ? whole.shape.step : null, 5)
  })
})

describe('項目の調子（tone）', () => {
  test('閉じた集合は、警告だけ。値そのものの項目に書くと、形の tone に入る', () => {
    assert.deepEqual(TONES, ['warning'])
    assert.deepEqual(tone.warning, { 'x-tone': 'warning' })
    const fields = fieldsOf(z.object({ gone: z.boolean().meta({ ...tone.warning }), note: z.string().meta({ ...tone.warning }).nullable(), plain: z.boolean() }))
    assert.deepEqual(fields.map((field) => field.shape.tone ?? null), ['warning', 'warning', null])
  })

  test('知らない調子と、値そのものでない項目（object・一覧）は、位置を言う例外', () => {
    assert.throws(() => shapeOf(json(z.object({ a: z.boolean().meta({ 'x-tone': 'danger' }) }))), /#\/properties\/a の x-tone（"danger"）は、知らない調子です（在る調子は warning）/)
    assert.throws(() => shapeOf(json(z.object({ a: z.array(z.string()).meta({ ...tone.warning }) }))), /x-tone は、値そのものの項目（文字・数・真偽・選択肢）にだけ書けます/)
  })
})
