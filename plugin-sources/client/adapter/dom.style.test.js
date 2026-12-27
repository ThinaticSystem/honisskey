/**
 * 選ぶ部分（dom.style.js）の仕様。ブラウザーを使わず、Node だけで確かめる。
 * スタイルの宣言（対応の並びと表）、要件から部品を選ぶこと、読み込み時に分かる誤り。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { requirementsOf } from './dom.requirement.js'
import {
  always, awaited, emphasized, field, form, fulfilled, inThing, item, named, on, part, partFor, partsOf, recent, run, sheetOf, style, table, trueOrFalse, zone,
} from './dom.style.js'
import { standard, standardField, standardItem, standardRun, standardThing, standardZone } from './dom.parts.js'
import { compact, compactByTable, compactField, compactItem, compactRun, compactSwitch, compactThing, compactZone } from './dom.compact.js'
import { bannerRun, pinned, pinnedStale } from './dom.style.fixture.js'
import { unconfiguredMisskey } from './arranged.fixture.js'
import { cabinet } from './condition.fixture.js'

/** @typedef {import('./dom.requirement.js').Requirement} Requirement */

/** misskey（関係あり、接続設定の前）の要件の木 */
function misskeyTree() {
  const definition = unconfiguredMisskey()
  const session = definition.connect({ kind: 'person', client: null, identity: null })
  return requirementsOf({ appName: definition.name, views: session.describe(), zones: session.arrange(), read: session.read, can: session.can, refusal: session.refusal, candidates: session.candidates, forms: new Map(), isOpen: () => true })
}

/**
 * @param {unknown} node
 * @returns {import('./dom.requirement.js').ThingRequirement[]} 中の、ものの要件
 */
function thingsIn(node) {
  if (typeof node !== 'object' || node === null) return []
  if (Array.isArray(node)) return node.flatMap(thingsIn)
  const record = /** @type {Record<string, unknown>} */ (node)
  const own = record.type === 'thing' && typeof record.id === 'string' ? [/** @type {import('./dom.requirement.js').ThingRequirement} */ (node)] : []
  return [...own, ...Object.entries(record).filter(([key]) => key !== 'shape' && key !== 'yields').flatMap(([, inner]) => thingsIn(inner))]
}

/**
 * @param {unknown} node
 * @returns {Requirement[]} 中の、フォーム・入力・実行・区画の要件
 */
function chosenKinds(node) {
  if (typeof node !== 'object' || node === null) return []
  if (Array.isArray(node)) return node.flatMap(chosenKinds)
  const record = /** @type {Record<string, unknown>} */ (node)
  const own = ['zone', 'form', 'field', 'run'].includes(String(record.type)) && typeof record.id === 'string' ? [/** @type {Requirement} */ (node)] : []
  return [...own, ...Object.entries(record).filter(([key]) => key !== 'shape' && key !== 'yields').flatMap(([, inner]) => chosenKinds(inner))]
}

/** 真偽を受ける入力の要件。条件が読む所だけを持つ */
const booleanField = /** @type {import('./dom.requirement.js').FieldRequirement} */ ({ type: 'field', id: 'f', atom: 'o', key: 'k', control: { form: 'boolean' }, place: 'block' })

describe('選ぶ（dom.style.js）', () => {
  describe('基本', () => {
    test('既定のスタイルは、どの要件にも、既定の部品を選ぶ', () => {
      const requirements = chosenKinds(misskeyTree())

      assert.ok(requirements.length > 5)
      assert.deepEqual(
        [...new Set(requirements.map((requirement) => partFor(standard, requirement).tag))].toSorted(),
        ['msie-field', 'msie-form', 'msie-run', 'msie-zone'],
      )
    })

    test('2つ目のスタイルは、対応に書いた要件に2つ目の部品を選び、書いていない要件は、元のスタイルに落ちる', () => {
      const tree = misskeyTree()
      const requirements = chosenKinds(tree)
      const runs = requirements.filter((requirement) => requirement.type === 'run')

      assert.deepEqual(
        runs.map((requirement) => [requirement.atom, requirement.type === 'run' && requirement.emphasized, partFor(compact, requirement).tag]),
        [['configure', true, 'msie-compact-run'], ['post', false, 'msie-run'], ['reload', false, 'msie-run'], ['readNotifications', false, 'msie-run']],
      )
      assert.equal(partFor(compact, tree), partFor(standard, tree), '面は、元のスタイルの部品')
      assert.deepEqual([...new Set(requirements.filter((requirement) => requirement.type === 'field').map((requirement) => partFor(compact, requirement)))], [compactField])
      assert.deepEqual([...new Set(requirements.filter((requirement) => requirement.type === 'zone').map((requirement) => partFor(compact, requirement)))], [compactZone])
    })

    test('操作の付いたものの要件には、既定のスタイルは既定の部品を、2つ目のスタイルは2つ目の部品を選ぶ', () => {
      const definition = cabinet(undefined)
      const session = definition.connect({ kind: 'person', client: null, identity: null })
      const things = thingsIn(requirementsOf({ appName: definition.name, views: session.describe(), zones: session.arrange(), read: session.read, can: session.can, refusal: session.refusal, candidates: session.candidates, forms: new Map(), isOpen: () => true }))

      assert.ok(things.length > 0)
      assert.deepEqual([...new Set(things.map((requirement) => partFor(standard, requirement)))], [standardThing])
      assert.deepEqual([...new Set(things.map((requirement) => partFor(compact, requirement)))], [compactThing])
    })

    test('対応は、上から見て、最初に合ったものを選ぶ（真偽の入力は、どの入力でも、より先に書く）', () => {
      assert.equal(partFor(compact, booleanField), compactSwitch)
      assert.equal(partFor(style({ base: standard, choose: [on(field, always, compactField), on(field, trueOrFalse, compactSwitch)] }), booleanField), compactField)
    })
  })

  describe('条件（要件の事実だけを読む）', () => {
    /**
     * 条件が読む所だけを持つ要件を作る。
     * @param {string} type @param {Record<string, unknown>} facts
     * @returns {Requirement}
     */
    const stub = (type, facts) => /** @type {Requirement} */ (/** @type {unknown} */ ({ type, id: 'x', atom: 'reserve', ...facts }))
    const mark = part(zone, { tag: 'msie-test-mark-zone', render: () => null })
    const markItem = part(item, { tag: 'msie-test-mark-item', render: () => null })
    const markForm = part(form, { tag: 'msie-test-mark-form', render: () => null })
    const marked = style({
      base: standard,
      choose: [on(zone, fulfilled, mark), on(zone, awaited, mark), on(item, recent, markItem), on(form, inThing, markForm)],
    })

    for (const [name, requirement, expected] of /** @type {const} */ ([
      ['役目を果たし終えた区画', stub('zone', { fulfilled: true, awaited: false }), 'msie-test-mark-zone'],
      ['待たれている区画', stub('zone', { fulfilled: false, awaited: true }), 'msie-test-mark-zone'],
      ['どちらでもない区画', stub('zone', { fulfilled: false, awaited: false }), 'msie-zone'],
      ['直前の結果である項目', stub('item', { current: true }), 'msie-test-mark-item'],
      ['そうでない項目', stub('item', { current: false }), 'msie-item'],
      ['ものの所のフォーム', stub('form', { place: 'thing' }), 'msie-test-mark-form'],
      ['見出しの行のフォーム', stub('form', { place: 'beside' }), 'msie-form'],
    ])) {
      test(`${name}には、${expected} が選ばれる`, () => {
        assert.equal(partFor(marked, requirement).tag, expected)
      })
    }
  })

  describe('書き方（並びと表）', () => {
    test('並びで書いた対応と、表で書いた対応は、同じ種類・条件・部品の、同じ順の並びになる', () => {
      assert.equal(compact.rules.length, 6)
      assert.deepEqual(compactByTable.rules, compact.rules)
      compact.rules.forEach((rule, index) => {
        assert.equal(compactByTable.rules[index].kind, rule.kind)
        assert.equal(compactByTable.rules[index].condition, rule.condition)
        assert.equal(compactByTable.rules[index].part, rule.part)
      })
      assert.deepEqual(compact.rules.map((rule) => [rule.kind.name, rule.part]), [
        ['field', compactSwitch], ['field', compactField], ['run', compactRun], ['zone', compactZone], ['item', compactItem], ['thing', compactThing],
      ])
    })

    test('表は、罫線の数も置き場所も見ない。同じ行では、左の列から先に見る', () => {
      const rules = table`| ${trueOrFalse} : ${always}
        ${field} | ${compactSwitch} : ${compactField}
        .........+..................+................
        ${zone}  |                  : ${compactZone}`

      assert.deepEqual(rules.map((rule) => [rule.kind, rule.condition, rule.part]), [
        [field, trueOrFalse, compactSwitch], [field, always, compactField], [zone, always, compactZone],
      ])
    })
  })

  describe('面に入れる CSS', () => {
    test('影の木を持たない部品の要素は、箱を作らない指定になり、CSS は、元のスタイルから順に並ぶ', () => {
      const sheet = sheetOf(compact, null)

      assert.match(sheet, /^msie-surface-view, msie-zone, .*msie-compact-item, msie-compact-thing \{ display: contents; \}/)
      assert.ok(sheet.indexOf('form.beside') < sheet.indexOf('.c-field'), '元のスタイルの CSS が先')
      assert.ok(sheet.indexOf('.c-field') < sheet.indexOf('--accent: light-dark'), '部品の CSS の後に、スタイルの CSS（逃げ道）')
    })

    test('差し替える CSS を渡すと、スタイルの CSS は入らず、部品の CSS は残る', () => {
      const sheet = sheetOf(compact, ':host { color: red; }')

      assert.equal(sheet.includes('form.beside'), false)
      assert.equal(sheet.includes('--accent: light-dark'), false)
      assert.equal(sheet.includes('.c-field'), true)
      assert.ok(sheet.endsWith(':host { color: red; }'))
    })

    test('スタイルが選びうる部品は、元のスタイルの部品も含めて、重なりなく数えられる', () => {
      assert.equal(partsOf(standard).length, 12)
      assert.equal(partsOf(compact).length, 18)
    })
  })

  describe('アンチパターン（原子の名前で、1つの操作だけに別の部品を当てる）', () => {
    test('名前が合う操作の実行だけに、別の部品が選ばれる', () => {
      const runs = chosenKinds(misskeyTree()).filter((requirement) => requirement.type === 'run')

      assert.deepEqual(runs.map((requirement) => [requirement.atom, partFor(pinned, requirement) === bannerRun]), [
        ['configure', false], ['post', true], ['reload', false], ['readNotifications', false],
      ])
    })

    test('名前が合わなくなっても、読み込みは通り、どの要件にも選ばれなくなる（誤りにならずに外れる）', () => {
      const runs = chosenKinds(misskeyTree()).filter((requirement) => requirement.type === 'run')

      assert.deepEqual(runs.filter((requirement) => partFor(pinnedStale, requirement) === bannerRun), [])
      assert.deepEqual([...new Set(runs.map((requirement) => partFor(pinnedStale, requirement)))], [standardRun])
    })
  })

  describe('異常（読み込み時に分かる誤り）', () => {
    /** 型検査を通らない書き方を、読み込み時の検査へ渡すための、型を外した呼び出し */
    const loose = /** @type {(...values: unknown[]) => import('./dom.style.js').Rule} */ (/** @type {unknown} */ (on))
    /** @param {TemplateStringsArray} strings @param {...unknown} values */
    const looseTable = (strings, ...values) => /** @type {(strings: TemplateStringsArray, ...values: unknown[]) => unknown} */ (/** @type {unknown} */ (table))(strings, ...values)

    test('種類の合わない部品を選ぶと、どの部品が、どの種類のものかを添えて断る', () => {
      assert.throws(() => style({ base: standard, choose: [loose(field, always, compactZone)] }), /スタイルの対応の 1番目: msie-compact-zone は zone の部品で、field の要件には選べません/)
      assert.throws(() => table`| ${always}
        ${field} | ${compactZone}`, /スタイルの対応の表 の 2行目の1列目: msie-compact-zone は zone の部品で、field の要件には選べません/)
    })

    test('その種類に書けない条件を書くと、断る', () => {
      assert.throws(() => style({ base: standard, choose: [loose(zone, trueOrFalse, compactZone)] }), /スタイルの対応の 1番目: この条件は、zone の要件には書けません/)
      assert.throws(() => table`| ${trueOrFalse}
        ${zone} | ${compactZone}`, /スタイルの対応の表 の 2行目の1列目: この条件は、zone の要件には書けません/)
    })

    test('種類・条件・部品の所に、文字列や、別のものを書くと、断る', () => {
      assert.throws(() => style({ base: standard, choose: [loose('field', always, compactField)] }), /1番目: 要件の種類ではありません/)
      assert.throws(() => style({ base: standard, choose: [loose(field, 'always', compactField)] }), /1番目: 条件ではありません/)
      assert.throws(() => style({ base: standard, choose: [loose(field, always, 'msie-compact-field')] }), /1番目: 部品ではありません/)
      assert.throws(() => looseTable`| ${always}
        ${'field'} | ${compactField}`, /2行目: 行の名前には、要件の種類を書きます/)
      assert.throws(() => table`| ${field}
        ${field} | ${compactField}`, /1行目の1列目: 列には、条件を書きます/)
      assert.throws(() => table`| ${always}
        ${field} | ${always}`, /2行目の1列目: マスには、部品を書きます/)
    })

    test('表に、変数でない文字を書くと、表の読み取りが断る（${} を付け忘れた名前）', () => {
      assert.throws(() => table`| ${always}
        field | ${compactField}`, /スタイルの対応の表 の 2行目: 表に書けるのは \$\{変数\} と、区切り（\| :）と、罫線（_ \. \+）だけです（書かれたのは field）/)
    })

    test('表の1つのマスに、部品を2つ書くと、断る', () => {
      assert.throws(() => table`| ${always}
        ${field} | ${compactField}
                 | ${compactSwitch}`, /3行目の1列目: 1つのマスに選べる部品は、1つです/)
    })

    test('元にするスタイルの無いスタイルは、どの種類にも always の対応が無いと、断る', () => {
      assert.throws(() => style({ choose: [on(field, always, standardField), on(item, always, standardItem), on(zone, emphasized, standardZone)] }), /always の対応を持ちます（無いのは surface・zone・state・list・thing・value・form・run・result・failure）/)
    })

    test('部品の宣言と、名前で指す条件は、作れる（検査の対象に、正しい書き方が入っている）', () => {
      const custom = part(run, { tag: 'msie-test-run', render: () => null })

      assert.equal(style({ base: standard, choose: [on(run, named('post'), custom), on(run, emphasized, custom)] }).rules.length, 2)
    })

    test('部品の宣言は、既にあるカスタム要素（クラスを返す関数）でも、Lit で短く書く形（render）でも、同じ形になる。どちらも無ければ、断る', () => {
      const source = () => /** @type {CustomElementConstructor} */ (/** @type {unknown} */ (null))
      const existing = part(run, { tag: 'msie-test-existing-run', element: source, css: '.x { color: red; }' })
      const declared = part(run, { tag: 'msie-test-declared-run', render: () => null })

      assert.deepEqual(existing, { type: 'part', kind: run, tag: 'msie-test-existing-run', shadow: false, css: '.x { color: red; }', element: source })
      assert.deepEqual(Object.keys(declared), Object.keys(existing), 'Lit で書いた部品の宣言だけが持つものは、無い')
      assert.equal(typeof declared.element, 'function')
      assert.equal(style({ base: standard, choose: [on(run, always, existing)] }).rules[0].part, existing)
      assert.throws(() => part(run, /** @type {any} */ ({ tag: 'msie-test-empty-run' })), /msie-test-empty-run: 部品の宣言には、element（カスタム要素のクラスを返す関数）か、render（Lit で書く形）を書きます/)
    })
  })
})
