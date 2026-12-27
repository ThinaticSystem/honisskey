/**
 * 要件を作る部分（dom.requirement.js）の仕様。ブラウザーを使わず、Node だけで確かめる。
 * 入力は、セッションの describe・arrange・read・can・candidates と、フォームの様子。出力は、ただのデータの木。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { app, current, operation, present, shortValueText, state, valueText } from '../core/index.js'
import { entity, fields, id, ref } from '../schema/zod.js'
import { KINDS, requirementsOf, zoneKey } from './dom.requirement.js'
import { reread } from '../core/index.js'
import { probe } from './probe.fixture.js'
import { unconfiguredMisskey } from './arranged.fixture.js'
import { cabinet } from './condition.fixture.js'
import { fieldFacts } from './field.fixture.js'
import { job } from '../app/job/app.js'
import * as jobZod from '../app/job/schema.zod.js'
import * as jobValibot from '../app/job/schema.valibot.js'
import * as jobArktype from '../app/job/schema.arktype.js'

/** @typedef {import('./dom.requirement.js').Requirement} Requirement */
/** @typedef {import('./dom.requirement.js').FormState} FormState */

/**
 * 一つの定義を、人のセッションとして読んで、要件の木にする。区画は、どれも開いているものとする。
 * @param {import('../core/app.js').Definition} definition
 * @param {ReadonlyMap<string, FormState>} [forms]
 */
function treeOf(definition, forms = new Map()) {
  const session = definition.connect({ kind: 'person', client: null, identity: null })
  const tree = requirementsOf({
    appName: definition.name,
    views: session.describe(),
    zones: session.arrange(),
    read: session.read,
    can: session.can,
    refusal: session.refusal,
    candidates: session.candidates,
    forms,
    isOpen: () => true,
  })
  return { session, tree }
}

/**
 * @param {unknown} node 木の中の値
 * @returns {Requirement[]} その中の要件（type と id を持つもの）すべて。深さ優先
 */
function requirementsIn(node) {
  if (typeof node !== 'object' || node === null) return []
  if (Array.isArray(node)) return node.flatMap(requirementsIn)
  const record = /** @type {Record<string, unknown>} */ (node)
  const own = typeof record.type === 'string' && typeof record.id === 'string' && KINDS.some((kind) => kind.name === record.type)
    ? [/** @type {Requirement} */ (node)]
    : []
  // shape（スキーマを読んだ形）は、要件ではないので、中へ入らない
  return [...own, ...Object.entries(record).filter(([key]) => key !== 'shape' && key !== 'yields').flatMap(([, inner]) => requirementsIn(inner))]
}

/** @param {Requirement} tree @param {string} type */
const ofType = (tree, type) => requirementsIn(tree).filter((requirement) => requirement.type === type)

/**
 * テスト用の小さな定義: 一覧の外に出る、もの。題材を持たない。
 * 札（もの）は、1つの値の状態（留めた札）と、入れ子の値（板の、段の、先頭）に出る。裏返す（flip）は、札の操作。
 */
const pinboard = app('pinboard', () => {
  const card = entity('pinboardCard', fields({ id: id('札ID') }))
  const cards = [{ id: 'c1' }, { id: 'c2' }]
  present(state('pinned', card, { read: () => cards[0] }), { name: '留めた札' })
  present(state('board', fields({ title: z.string().meta({ title: '題' }), rows: z.array(fields({ head: card })).meta({ title: '段' }) }), {
    read: () => ({ title: '板', rows: [{ head: cards[0] }, { head: cards[1] }] }),
  }), { name: '板' })
  present(operation('flip', { input: fields({ card: ref(card, '札') }), changes: [], run: () => {} }), { name: '裏返す' })
})

/**
 * テスト用の小さな定義: ほかの画面へ移っても見せる、再生中の曲（もの 1 つ）と、次に流す曲の一覧（曲の、別の形。音量の項目を持たない）。題材は、作っている機能のどれでもない。
 * 音量を変える（setVolume）は、範囲ときざみのある数の入力で、いまの値の出どころを、曲の、音量の項目にしている。既定の値（1）も、書いてある。飛ばす（skip）は、入力の無い操作。
 */
const jukebox = app('jukebox', () => {
  const track = entity('jukeboxTrack', fields({
    id: id('曲ID'), title: z.string().meta({ title: '題' }),
    listeners: z.int().min(0).meta({ title: '聞いている人数', ...valueText('{n}人が聞いています'), ...shortValueText('{n}人') }),
    volume: z.number().min(0).max(1).meta({ title: '音量' }),
  }))
  const queued = entity(track, fields({ id: id('曲ID'), title: z.string().meta({ title: '題' }) }))
  present(state('playing', track, { read: () => ({ id: 't1', title: '朝', listeners: 3, volume: 0.4 }) }), { name: '再生中の曲' })
  present(state('queue', z.array(queued), { read: () => [{ id: 't2', title: '昼' }] }), { name: '次に流す曲' })
  present(operation('setVolume', {
    input: fields({ track: ref(track, '曲'), volume: z.number().min(0).max(1).multipleOf(0.05).default(1).meta({ title: '音量', ...current('volume') }) }), changes: [], run: () => {},
  }), { name: '音量を変える' })
  present(operation('skip', { input: fields({ track: ref(track, '曲') }), changes: [], run: () => {} }), { name: '飛ばす' })
})

describe('要件を作る（dom.requirement.js）', () => {
  describe('通常（どのページにも残る面に要るもの。再生中の曲の定義）', () => {
    /** @param {Requirement} tree @returns {import('./dom.requirement.js').ThingRequirement[]} */
    const thingsOf = (tree) => /** @type {import('./dom.requirement.js').ThingRequirement[]} */ (ofType(tree, 'thing'))

    test('面の置かれる所（place）と、面の名前（name）は、組み立てる側が渡したときだけ、面の要件が持つ。渡さなければ、鍵ごと無い', () => {
      const session = jukebox(undefined).connect({ kind: 'person', client: null, identity: null })
      const facts = { appName: 'jukebox', views: session.describe(), zones: session.arrange(), read: session.read, can: session.can, refusal: session.refusal, candidates: session.candidates, forms: new Map(), isOpen: () => true }

      const placed = requirementsOf({ ...facts, place: 'persistent', name: '再生' })
      const plain = requirementsOf(facts)

      assert.deepEqual([placed.place, placed.name], ['persistent', '再生'])
      assert.deepEqual([Object.hasOwn(plain, 'place'), Object.hasOwn(plain, 'name')], [false, false])
      assert.deepEqual(placed.children, plain.children, '面の中身は、置かれる所で変わらない')
    })

    test('いまの値の出どころを宣言した入力は、ものの所のフォームで、そのものの、その項目の、いまの値から始まる（既定の値より、先）。きざみ（multipleOf）は、step に届く', () => {
      const { tree } = treeOf(jukebox(undefined))
      const [playing] = thingsOf(tree)
      const setVolume = playing.actions.find((action) => action.atom === 'setVolume')

      assert.deepEqual(setVolume?.fields.map((field) => [field.key, field.control]), [
        ['volume', { form: 'line', input: 'number', min: 0, max: 1, minLength: null, maxLength: null, pattern: null, initial: '0.4', step: 0.05, current: true }],
      ])
    })

    test('いまの値の出どころを宣言した入力を持つ操作は、その項目を持たない形の所には、付かない（ほかの操作は、付く）', () => {
      const { tree } = treeOf(jukebox(undefined))

      assert.deepEqual(thingsOf(tree).map((found) => [found.atom, found.key, found.actions.map((action) => action.atom)]), [
        ['playing', 't1', ['setVolume', 'skip']],
        ['queue', 't2', ['skip']],
      ])
    })

    test('値を埋める文言の、短い形を宣言した数の組は、値を埋めた文（valueText）と、その短い形（shortValueText）を持つ', () => {
      const { tree } = treeOf(jukebox(undefined))
      const [playing] = thingsOf(tree)
      const pairs = playing.content.form === 'pairs' ? playing.content.pairs : []

      assert.deepEqual(pairs.map((pair) => [pair.term, pair.valueText ?? null, pair.shortValueText ?? null]), [
        ['曲ID', null, null], ['題', null, null], ['聞いている人数', '3人が聞いています', '3人'], ['音量', null, null],
      ])
    })
  })

  describe('基本（misskey、関係あり、接続設定の前）', () => {
    test('面の子は区画で、区画の名前・待たれているか・強調は、配置のとおりになる', () => {
      const { session, tree } = treeOf(unconfiguredMisskey())
      const zones = session.arrange() ?? []

      assert.equal(tree.type, 'surface')
      assert.equal(tree.arranged, true)
      assert.deepEqual(
        tree.children.map((zone) => (zone.type === 'zone' ? [zone.key, zone.name, zone.awaited, zone.fulfilled, zone.emphasized] : null)),
        zones.map((zone) => [zoneKey(zone), zone.name, zone.awaited, zone.fulfilled, zone.emphasized]),
      )
      assert.deepEqual(tree.children.map((zone) => (zone.type === 'zone' ? zone.name : null)), ['接続', 'タイムライン', '通知'])
    })

    test('接続設定は、強調されたフォームで、入力は URL の1行と、秘密の1行。実行は、いま押せる', () => {
      const { tree } = treeOf(unconfiguredMisskey())
      const configure = ofType(tree, 'form').find((requirement) => requirement.atom === 'configure')

      assert.ok(configure?.type === 'form')
      assert.equal(configure.emphasized, true)
      assert.equal(configure.place, 'block')
      assert.deepEqual(configure.fields.map((field) => [field.label, field.control]), [
        ['インスタンスURL', { form: 'line', input: 'uri', min: null, max: null, minLength: null, maxLength: null, pattern: null, initial: null }],
        ['APIキー', { form: 'line', input: 'secret', min: null, max: null, minLength: 1, maxLength: null, pattern: null, initial: null }],
      ])
      assert.deepEqual([configure.run.name, configure.run.enabled, configure.run.emphasized, configure.run.purpose], ['接続設定', true, true, '接続先とAPIキーを保存する'])
      assert.deepEqual([configure.progress, configure.result, configure.failure], [null, null, null])
    })

    test('木は、ただのデータ。関数も、要素も持たず、そのまま複製できる', () => {
      const { tree } = treeOf(unconfiguredMisskey())

      assert.deepEqual(structuredClone(tree), tree)
      assert.deepEqual(JSON.parse(JSON.stringify(tree)), tree)
    })

    test('要件の種類は、閉じた集合の中だけ。id は、木の中で重ならない', () => {
      const { tree } = treeOf(unconfiguredMisskey())
      const all = requirementsIn(tree)
      const names = KINDS.map((kind) => kind.name)

      assert.ok(all.length > 10)
      assert.deepEqual(all.filter((requirement) => !names.includes(requirement.type)), [])
      assert.equal(new Set(all.map((requirement) => requirement.id)).size, all.length)
    })
  })

  describe('通常（フォームの様子で変わるもの）', () => {
    test('実行の途中のフォームは busy になり、失敗したフォームは、失敗の要件と、入力ごとの不正を持つ', () => {
      const failed = { last: /** @type {const} */ (true), error: { code: /** @type {const} */ ('invalid_input'), message: '入力が正しくありません', issues: [{ path: ['host'], message: 'URL ではありません' }, { path: [], message: '全体の不正' }] } }
      const { tree: busy } = treeOf(unconfiguredMisskey(), new Map([['configure', { busy: true, element: null, issues: [], downloadUrl: null }]]))
      const { tree: broken } = treeOf(unconfiguredMisskey(), new Map([['configure', { busy: false, element: failed, issues: failed.error.issues, downloadUrl: null }]]))
      const busyForm = ofType(busy, 'form').find((requirement) => requirement.atom === 'configure')
      const brokenForm = ofType(broken, 'form').find((requirement) => requirement.atom === 'configure')

      assert.ok(busyForm?.type === 'form' && brokenForm?.type === 'form')
      assert.deepEqual([busyForm.busy, busyForm.run.busy], [true, true])
      assert.deepEqual(brokenForm.fields.map((field) => field.messages), [['URL ではありません'], []])
      assert.deepEqual(brokenForm.failure, { type: 'failure', id: `${brokenForm.id}-failure`, atom: 'configure', of: 'run', message: '入力が正しくありません', details: ['全体の不正'] })
    })

    test('値を返さない操作が終わると、結果は、済んだ印だけになる', () => {
      const done = { last: /** @type {const} */ (true), value: null }
      const { tree } = treeOf(unconfiguredMisskey(), new Map([['configure', { busy: false, element: done, issues: [], downloadUrl: null }]]))
      const configure = ofType(tree, 'form').find((requirement) => requirement.atom === 'configure')

      assert.ok(configure?.type === 'form')
      assert.deepEqual(configure.result, { type: 'result', id: `${configure.id}-result`, atom: 'configure', name: '接続設定', last: true, show: 'done', href: null, fileName: null, content: null })
    })
  })

  describe('通常（もの。書類棚の定義: ファイルとフォルダーの一覧と、ものを指す操作が3つ）', () => {
    /** @param {Requirement} tree @returns {import('./dom.requirement.js').ThingRequirement[]} */
    const thingsOf = (tree) => /** @type {import('./dom.requirement.js').ThingRequirement[]} */ (ofType(tree, 'thing'))

    test('ものの操作は、面にじかには置かれず、そのものが出る所の、ものの要件に付く。フォームは、そのものを指し、実行は、ものの要件を説明として指す', () => {
      const { tree } = treeOf(cabinet(undefined))
      const things = thingsOf(tree)
      const [photo] = things

      assert.deepEqual(tree.children.map((child) => [child.type, child.atom]), [['state', 'files'], ['state', 'folders']])
      assert.deepEqual(things.map((found) => [found.atom, found.entity, found.key, found.actions.map((action) => action.atom)]), [
        ['files', 'file', 'photo', ['show', 'move']], ['files', 'file', 'memo', ['show', 'move']],
        ['folders', 'folder', 'open', ['lock']], ['folders', 'folder', 'sealed', ['lock']], ['folders', 'folder', 'full', ['lock']], ['folders', 'folder', 'packed', ['lock']],
      ])
      assert.deepEqual(
        photo.actions.map((action) => [action.key, action.place, action.refs, action.run.describedBy]),
        [['show:photo', 'thing', { file: 'photo' }, [photo.id]], ['move:photo', 'thing', { file: 'photo' }, [photo.id]]],
      )
      assert.equal(photo.content.form, 'pairs', 'ものの中身は、表示名と値の組')
    })

    test('ほかの所で始められた操作（begun）を渡すと、木は、その操作のフォーム 1 つだけになる。place は apart で、指したものを refs に持ち、その入力は、入力の要件にならない。実行は、説明として指すものを持たない', () => {
      const session = cabinet(undefined).connect({ kind: 'person', client: null, identity: null })
      const facts = { appName: 'cabinet', views: session.describe(), zones: session.arrange(), read: session.read, can: session.can, refusal: session.refusal, candidates: session.candidates, forms: new Map(), isOpen: () => true }

      const begun = requirementsOf({ ...facts, begun: { operation: 'show', subject: { field: 'file', id: 'photo' } } })
      const unknown = requirementsOf({ ...facts, begun: { operation: 'nothingLikeThis', subject: null } })

      assert.deepEqual(
        begun.children.map((child) => (child.type === 'form' ? [child.atom, child.key, child.place, child.refs, child.fields.map((found) => found.key), child.run.describedBy, child.run.place] : null)),
        [['show', 'show:photo', 'apart', { file: 'photo' }, [], [], 'apart']],
      )
      assert.deepEqual(unknown.children, [], '見えていない操作は、子の無い面')
    })

    test('指された「もの」が、もう見えなくても、この面で実行した、そのものの操作が、実行の途中か、結果を持つあいだは、その成り行きだけのフォーム（place が apart）を、面の子に残す。実行していなければ、子の無い面', async () => {
      const session = cabinet(undefined).connect({ kind: 'person', client: null, identity: null })
      await Promise.all(session.describe().flatMap((view) => (view.type === 'state' ? [session.read(view.name)] : [])))
      const facts = { appName: 'cabinet', views: session.describe(), zones: session.arrange(), read: session.read, can: session.can, refusal: session.refusal, candidates: session.candidates, isOpen: () => true }
      const [operation] = session.describe().flatMap((view) => (view.type === 'operation' && Object.values(view.refs).some((found) => found.entity === 'file') ? [view.name] : []))
      const gone = { entity: 'file', id: 'nothingLikeThis' }
      const left = (/** @type {import('./dom.requirement.js').FormState | null} */ state) => requirementsOf({ ...facts, forms: new Map(state === null ? [] : [[`${operation}:${gone.id}`, state]]), pointed: gone, place: 'attached' })
        .children.map((child) => (child.type === 'form' ? [child.atom, child.place, child.busy, child.refs] : child.type))

      assert.deepEqual(left(null), [])
      assert.deepEqual(left({ busy: true, element: null, issues: [], downloadUrl: null }), [[operation, 'apart', true, { file: gone.id }]])
      assert.deepEqual(left({ busy: false, element: { last: true, value: null }, issues: [], downloadUrl: null }), [[operation, 'apart', false, { file: gone.id }]])
    })

    test('面（ページ）のフォームでも、実行した操作のものが消えたら（left）、成り行きだけのフォームを末尾に足す。見えているものの分・left に無い分は、足さない', async () => {
      const session = cabinet(undefined).connect({ kind: 'person', client: null, identity: null })
      await Promise.all(session.describe().flatMap((view) => (view.type === 'state' ? [session.read(view.name)] : [])))
      const facts = { appName: 'cabinet', views: session.describe(), zones: session.arrange(), read: session.read, can: session.can, refusal: session.refusal, candidates: session.candidates, isOpen: () => true }
      const [operation] = session.describe().flatMap((view) => (view.type === 'operation' && Object.values(view.refs).some((found) => found.entity === 'file') ? [view.name] : []))
      const busy = { busy: true, element: null, issues: [], downloadUrl: null }
      const forms = new Map([[`${operation}:nothingLikeThis`, busy], [`${operation}:photo`, busy]])
      const apart = (/** @type {Set<string> | undefined} */ left) => requirementsOf({ ...facts, forms, ...(left === undefined ? {} : { left }) })
        .children.flatMap((child) => (child.type === 'form' && child.place === 'apart' ? [[child.key, child.busy]] : []))

      assert.deepEqual(apart(undefined), [])
      assert.deepEqual(apart(new Set([`${operation}:nothingLikeThis`, `${operation}:photo`])), [[`${operation}:nothingLikeThis`, true]])
    })

    test('ほかの所で指された「もの」（pointed）を渡すと、木は、そのものの要件 1 つだけになる（状態の区画は、作らない）。操作のフォームは、そのものを指す。面の置かれる所と、ホストの置き場所の名前は、面の要件に出る。見えていないものなら、子の無い面', async () => {
      const session = cabinet(undefined).connect({ kind: 'person', client: null, identity: null })
      await Promise.all(session.describe().flatMap((view) => (view.type === 'state' ? [session.read(view.name)] : [])))
      const facts = { appName: 'cabinet', views: session.describe(), zones: session.arrange(), read: session.read, can: session.can, refusal: session.refusal, candidates: session.candidates, forms: new Map(), isOpen: () => true }

      const pointed = requirementsOf({ ...facts, pointed: { entity: 'file', id: 'photo' }, place: 'attached', site: 'user.header' })
      const missing = requirementsOf({ ...facts, pointed: { entity: 'file', id: 'nothingLikeThis' }, place: 'attached' })

      assert.deepEqual([pointed.place, pointed.site, pointed.arranged], ['attached', 'user.header', false])
      assert.deepEqual(pointed.children.map((child) => (child.type === 'thing' ? [child.entity, child.key, child.actions.map((action) => [action.atom, action.refs])] : null)), [
        ['file', 'photo', [['show', { file: 'photo' }], ['move', { file: 'photo' }]]],
      ])
      assert.deepEqual([missing.children, 'site' in missing], [[], false])
    })

    test('一覧の項目は、見分ける項目の値を鍵に持ち、中身の値が、ものの要件を持つ。項目そのものは、操作を持たない', () => {
      const { tree } = treeOf(cabinet(undefined))
      const items = ofType(tree, 'item').filter((requirement) => requirement.atom === 'files')

      assert.deepEqual(items.map((requirement) => (requirement.type === 'item' ? [requirement.key, requirement.current, requirement.content.content.form] : null)), [
        ['photo', false, 'thing'], ['memo', false, 'thing'],
      ])
      assert.equal(items.some((requirement) => 'actions' in requirement), false)
    })

    test('実行が押せるかは、コアの答え。条件に合わないものの操作は、押せない', () => {
      const { tree } = treeOf(cabinet(undefined))
      const enabled = (/** @type {string} */ atom) => thingsOf(tree).flatMap((found) => found.actions.filter((action) => action.atom === atom).map((action) => [found.key, action.run.enabled]))

      assert.deepEqual(enabled('show'), [['photo', true], ['memo', false]], '種類が image/ で始まるファイルだけ')
      assert.deepEqual(enabled('lock'), [['open', true], ['sealed', false], ['full', true], ['packed', false]], '固定されていないフォルダーだけ')
    })

    test('ものを選ぶ入力は、コアが答えた、いま指せるものだけを、選択肢に持つ。指せるものが1つも無くなると、選択肢は空になり、実行は押せない', async () => {
      const definition = cabinet(undefined)
      /** @returns {unknown[]} 「移す」のフォームごとの、入力（項目名と、入力のしかた）と、実行が押せるか */
      const moves = () => {
        const things = /** @type {import('./dom.requirement.js').ThingRequirement[]} */ (ofType(treeOf(definition).tree, 'thing'))
        return things.flatMap((found) => found.actions.filter((action) => action.atom === 'move'))
          .map((action) => [action.fields.map((field) => [field.key, field.control]), action.run.enabled])
      }

      assert.deepEqual(moves(), [
        [[['folder', { form: 'reference', many: false, options: ['open'], initial: [] }]], true],
        [[['folder', { form: 'reference', many: false, options: ['open'], initial: [] }]], true],
      ], '固定されたフォルダーも、空きの無いフォルダーも、選択肢に出ない。移す元は、入力にしない（そのものを指す）')

      for await (const element of definition.connect({ kind: 'person', client: null, identity: null }).invoke('lock', { folder: 'open' })) assert.equal('error' in element, false)

      assert.deepEqual(moves(), [
        [[['folder', { form: 'reference', many: false, options: [], initial: [] }]], false],
        [[['folder', { form: 'reference', many: false, options: [], initial: [] }]], false],
      ])
    })

    test('ものは、一覧の項目でなくても（1つの値の状態でも、入れ子の値の中でも）、出ている所すべてで、ものの要件になる。同じものの操作は、フォームの鍵を共にし、id は別になる', () => {
      const { tree } = treeOf(pinboard(undefined))
      const things = thingsOf(tree)
      const all = requirementsIn(tree)

      assert.deepEqual(things.map((found) => [found.atom, found.key, found.id, found.actions.map((action) => [action.key, action.id])]), [
        ['pinned', 'c1', 'v0', [['flip:c1', 'o2-v0']]],
        ['board', 'c1', 'v1-rows-0-head', [['flip:c1', 'o2-v1-rows-0-head']]],
        ['board', 'c2', 'v1-rows-1-head', [['flip:c2', 'o2-v1-rows-1-head']]],
      ])
      assert.deepEqual(ofType(tree, 'state').map((requirement) => requirement.id), ['s0', 's1'], '状態の要件の id は、ものの要件の id と、頭の字が違う')
      assert.equal(new Set(all.map((requirement) => requirement.id)).size, all.length)
      assert.deepEqual(JSON.parse(JSON.stringify(tree)), tree)
    })

    test('ものを含む木も、ただのデータで、id は重ならない', () => {
      const { tree } = treeOf(cabinet(undefined))
      const all = requirementsIn(tree)

      assert.deepEqual(JSON.parse(JSON.stringify(tree)), tree)
      assert.equal(new Set(all.map((requirement) => requirement.id)).size, all.length)
    })
  })

  describe('通常（押せない理由。コアに聞いた断りを、実行の要件に写す）', () => {
    /** @param {Requirement} tree @param {string} atom @returns {import('./dom.requirement.js').RunRequirement[]} その操作の、実行の要件 */
    const runsOf = (tree, atom) => /** @type {import('./dom.requirement.js').RunRequirement[]} */ (ofType(tree, 'run').filter((requirement) => requirement.atom === atom))

    test('押せる実行は、理由を持たない（null）。条件に合わないものの操作は、コアの種類と文言と、合わなかった条件を持つ', () => {
      const { tree } = treeOf(cabinet(undefined))

      assert.deepEqual(runsOf(tree, 'show').map((found) => [found.enabled, found.refusal]), [
        [true, null],
        [false, {
          code: 'unavailable',
          message: '指したものは、条件「種類 が image/ で始まる」に合いません',
          first: [],
          unmet: [{ path: ['file', 'kind'], message: '条件「種類 が image/ で始まる」に合いません', narrowing: { key: 'kind', kind: 'startsWith', prefix: 'image/' } }],
        }],
      ])
    })

    test('実行条件が成り立たない操作は、コアの種類と文言と、先に済ませる操作（名前と表示名）を持つ', () => {
      const { tree } = treeOf(unconfiguredMisskey())

      assert.deepEqual(runsOf(tree, 'configure').map((found) => found.refusal), [null])
      assert.deepEqual(runsOf(tree, 'post').map((found) => found.refusal), [
        { code: 'unavailable', message: 'いまはこの操作を実行できません', first: [{ atom: 'configure', name: '接続設定' }], unmet: [] },
      ])
    })

    test('押せない実行の理由は、同じ入力で実行したときの断りと、種類・文言・先に済ませる操作・合わなかった条件が同じ', async () => {
      for (const definition of [cabinet(undefined), unconfiguredMisskey()]) {
        const { session, tree } = treeOf(definition)
        const views = session.describe()
        // 入力の無いフォーム（ものの所のフォームは、ものを指す入力だけ）は、要件の refs が、そのまま、実行の入力になる
        const refused = ofType(tree, 'form').flatMap((form) => (form.type === 'form' && form.fields.length === 0 && !form.run.enabled ? [form] : []))
        assert.ok(refused.length > 0, definition.name)
        for (const form of refused) {
          let last = null
          for await (const element of session.invoke(form.atom, form.refs)) last = element
          assert.ok(last !== null && 'error' in last, form.key)
          assert.deepEqual(form.run.refusal, {
            code: last.error.code,
            message: last.error.message,
            first: (last.error.first ?? []).map((atom) => ({ atom, name: views.find((view) => view.name === atom)?.text.name })),
            unmet: last.error.issues ?? [],
          }, form.key)
        }
      }
    })

    test('ものを選ぶ必須の入力に、指せるものが1つも無いフォームは、押せず、理由は、コアが「指すものが見つからない」ときの断り（文言は、実行したときのもの）', async () => {
      const definition = cabinet(undefined)
      for await (const element of definition.connect({ kind: 'person', client: null, identity: null }).invoke('lock', { folder: 'open' })) assert.equal('error' in element, false)

      assert.deepEqual(runsOf(treeOf(definition).tree, 'move').map((found) => [found.enabled, found.refusal]), [
        [false, { code: 'unresolved_reference', message: '指定した項目は、一覧にありません', first: [], unmet: [] }],
        [false, { code: 'unresolved_reference', message: '指定した項目は、一覧にありません', first: [], unmet: [] }],
      ])
    })
  })

  describe('通常（読み込みの途中）', () => {
    /** 棚（もの）の一覧と、読み直す操作が2つ。load は、ものを指さない。inspect は、棚を1つ指す。stock は、読み直さずに変える */
    const shelves = app('shelves', () => {
      const shelf = entity('shelvesShelf', fields({ id: id('棚ID') }))
      const list = state('list', z.array(shelf), { read: () => [{ id: 'a' }] })
      const total = state('total', z.int().meta({ title: '数' }), { read: () => 1 })
      present(list, { name: '棚' })
      present(total, { name: '棚の数' })
      present(operation('load', { changes: [reread(list), reread(total)], run: () => {} }), { name: '読み込む' })
      present(operation('inspect', { input: fields({ shelf: ref(shelf, '棚') }), changes: [reread(list)], run: () => {} }), { name: '調べる' })
      present(operation('stock', { changes: [list], run: () => {} }), { name: '入れる' })
    })
    /** @param {Requirement} tree @returns {unknown[]} 状態と区画の、鍵と、読み込みの途中か */
    const loadingOf = (tree) => requirementsIn(tree).flatMap((requirement) => (requirement.type === 'state' || requirement.type === 'zone' ? [[requirement.key, requirement.loading]] : []))
    /** @type {FormState} */
    const BUSY = { busy: true, element: null, issues: [], downloadUrl: null }

    test('何も実行していないあいだは、どの状態も、読み込みの途中でない', () => {
      assert.deepEqual(loadingOf(treeOf(shelves(undefined)).tree), [['list', false], ['total', false]])
    })

    test('ものを指さない操作が、実行の途中のあいだ、その操作が読み直すと宣言した状態は、読み込みの途中になる。中身は、読み直す前の値のまま', () => {
      const idle = treeOf(shelves(undefined)).tree
      const { tree } = treeOf(shelves(undefined), new Map([['load', BUSY]]))

      assert.deepEqual(loadingOf(tree), [['list', true], ['total', true]])
      assert.deepEqual(ofType(tree, 'state').map((requirement) => (requirement.type === 'state' ? requirement.body : null)), ofType(idle, 'state').map((requirement) => (requirement.type === 'state' ? requirement.body : null)))
    })

    test('読み直さずに変える操作と、終わった操作は、状態を、読み込みの途中にしない', () => {
      const done = { busy: false, element: { last: /** @type {const} */ (true), value: null }, issues: [], downloadUrl: null }

      assert.deepEqual(loadingOf(treeOf(shelves(undefined), new Map([['stock', BUSY]])).tree), [['list', false], ['total', false]])
      assert.deepEqual(loadingOf(treeOf(shelves(undefined), new Map([['load', done]])).tree), [['list', false], ['total', false]])
    })

    test('ものを指す操作が読み直す状態は、実行の途中でも、読み込みの途中にしない（状態ぜんぶを途中とするか、指したものだけを途中とするかを、決めていない）', () => {
      const { tree } = treeOf(shelves(undefined), new Map([['inspect:a', BUSY]]))

      assert.deepEqual(ofType(tree, 'form').flatMap((form) => (form.type === 'form' && form.atom === 'inspect' ? [[form.key, form.busy]] : [])), [['inspect:a', true]])
      assert.deepEqual(loadingOf(tree), [['list', false], ['total', false]])
    })

    test('状態から名前を借りた区画は、その状態が読み込みの途中のあいだ、区画が、読み込みの途中になる。借りていない区画は、中の状態が、読み込みの途中になる', () => {
      // 接続設定は、タイムラインと通知を読み直す。通知の区画は、名前を、通知の状態から借りている（状態の要件を持たない）
      const { tree } = treeOf(unconfiguredMisskey(), new Map([['configure', BUSY]]))
      const zones = tree.children.flatMap((child) => (child.type === 'zone' ? [child] : []))

      assert.deepEqual(zones.map((found) => [found.name, found.loading, found.beside !== null]), [['接続', false, false], ['タイムライン', false, false], ['通知', true, true]])
      assert.deepEqual(ofType(tree, 'state').map((requirement) => (requirement.type === 'state' ? [requirement.atom, requirement.loading] : null)), [['clientConfiguration', false], ['timeline', true]])
      assert.deepEqual(loadingOf(treeOf(unconfiguredMisskey()).tree).map(([, loading]) => loading), [false, false, false, false, false])
    })
  })

  describe('通常（入力の説明・文字の長さと形・既定の値・実行の途中、時刻。3つの検証ライブラリで同じ宣言を書いた定義）', () => {
    const LIBRARIES = /** @type {const} */ (['zod', 'valibot', 'arktype'])
    /** @param {Requirement} tree @returns {Record<string, unknown>[]} 入力の要件から、スキーマを読んだ形（shape）を除いたもの */
    const fieldsOf = (tree) => ofType(tree, 'field').map(({ shape: _shape, ...rest }) => rest)
    /** @param {string} key @param {string} label @param {string | null} description @param {boolean} required @param {import('./dom.requirement.js').Control} control */
    const expected = (key, label, description, required, control) => ({
      type: 'field', id: `o0-${key}`, atom: 'save', key, label, description, required, control, fileKey: null, messages: [], busy: false, place: 'block',
    })

    for (const library of LIBRARIES) {
      test(`${library}: スキーマの description・minLength・maxLength・pattern・default が、入力の要件に届く。秘密の入力は、既定の値を持たない`, () => {
        const { tree } = treeOf(fieldFacts({ library }))

        assert.deepEqual(fieldsOf(tree), [
          expected('title', '題', '一覧に出る短い題。20 字まで', true, { form: 'line', input: 'text', min: null, max: null, minLength: 1, maxLength: 20, pattern: '^[^\\n]+$', initial: null }),
          expected('memo', 'メモ', '自分だけが読む覚え書き', false, { form: 'multiline', minLength: null, maxLength: 200, initial: null }),
          expected('caption', '添え書き', null, false, { form: 'line', input: 'text', min: null, max: null, minLength: null, maxLength: null, pattern: null, initial: '既定の文' }),
          expected('count', '件数', '1 から 10', false, { form: 'line', input: 'integer', min: 1, max: 10, minLength: null, maxLength: null, pattern: null, initial: '3' }),
          expected('level', '強さ', null, false, { form: 'choice', optional: true, choices: [{ value: 'low', label: '弱い' }, { value: 'high', label: '強い' }], initial: 'high' }),
          expected('pinned', '留める', null, false, { form: 'boolean', initial: true }),
          expected('key', '合言葉', null, false, { form: 'line', input: 'secret', min: null, max: null, minLength: null, maxLength: null, pattern: null, initial: null }),
        ])
      })

      test(`${library}: フォームが実行の途中のあいだ、その入力の要件も、実行の途中になる`, () => {
        const { tree } = treeOf(fieldFacts({ library }), new Map([['save', { busy: true, element: null, issues: [], downloadUrl: null }]]))

        assert.deepEqual(ofType(tree, 'field').map((requirement) => (requirement.type === 'field' ? requirement.busy : null)), [true, true, true, true, true, true, true])
      })

      test(`${library}: format が date-time の文字列の値は、時刻として届く。文字は、値のまま`, () => {
        const { tree } = treeOf(fieldFacts({ library }))
        const [entry] = ofType(tree, 'item')

        assert.ok(entry?.type === 'item')
        assert.deepEqual(entry.content.content, {
          form: 'pairs',
          pairs: [{ term: '題', content: { form: 'text', text: 'はじめ' } }, { term: '書きとめた時刻', content: { form: 'dateTime', text: '2026-01-02T03:04:05.000Z' } }],
        })
      })
    }

    test('既定の値が null の入力は、既定の値を持たない（空の入力と同じ）', () => {
      const nullable = app('nullable', () => {
        present(operation('keep', { input: fields({ note: z.string().nullable().default(null).meta({ title: 'メモ' }) }), changes: [], run: () => {} }), { name: '残す' })
      })
      const [field] = ofType(treeOf(nullable(undefined)).tree, 'field')

      assert.ok(field?.type === 'field')
      assert.deepEqual(field.control, { form: 'line', input: 'text', min: null, max: null, minLength: null, maxLength: null, pattern: null, initial: null })
    })

    test('ものを選ぶ入力の既定の値は、見分ける値の並びになる。JSON として受ける入力の既定の値は、JSON の文字になる', () => {
      const preset = app('preset', () => {
        const box = entity('presetBox', fields({ id: id('箱ID') }))
        const shelf = entity('presetShelf', fields({ id: id('棚ID') }))
        present(state('boxes', z.array(box), { read: () => [{ id: 'x' }] }), { name: '箱' })
        present(state('shelves', z.array(shelf), { read: () => [{ id: 'a' }, { id: 'b' }] }), { name: '棚' })
        // 箱の所に出る操作。棚は、入力で選ぶ
        present(operation('put', {
          input: fields({ box: ref(box, '箱'), shelf: ref(shelf, '棚').default('b'), tags: z.array(z.string()).default(['x', 'y']).meta({ title: '札' }) }),
          changes: [],
          run: () => {},
        }), { name: '置く' })
      })
      const controls = ofType(treeOf(preset(undefined)).tree, 'field').flatMap((field) => (field.type === 'field' && field.place === 'thing' ? [[field.key, field.control]] : []))

      assert.deepEqual(controls, [
        ['shelf', { form: 'reference', many: false, options: ['a', 'b'], initial: ['b'] }],
        ['tags', { form: 'multiline', minLength: null, maxLength: null, initial: '["x","y"]' }],
      ])
    })

    test('job の題は、zod・valibot・arktype のどのスキーマで書いても、要件の木が、スキーマを読んだ形も含めて一致する', () => {
      const [zodTree, valibotTree, arktypeTree] = [jobZod, jobValibot, jobArktype].map((schemas) => treeOf(job({ worker: {}, nextId: () => 'id', schemas })).tree)

      assert.ok(ofType(zodTree, 'field').length > 0)
      assert.deepEqual(valibotTree, zodTree)
      assert.deepEqual(arktypeTree, zodTree)
    })
  })

  describe('特殊（関係を付けない定義）', () => {
    test('面の子は、present の順の状態とフォームで、区画は無い。見出しの行に置かれるフォームも無い', () => {
      const { tree } = treeOf(probe())

      assert.equal(tree.arranged, false)
      assert.equal(ofType(tree, 'zone').length, 0)
      assert.ok(tree.children.length > 0)
      assert.deepEqual([...new Set(tree.children.map((child) => child.type))].toSorted(), ['form', 'state'])
      assert.deepEqual(ofType(tree, 'form').filter((requirement) => requirement.type === 'form' && requirement.place === 'beside'), [])
    })

    test('同じ入力からは、同じ木になる', () => {
      assert.deepEqual(treeOf(probe()).tree, treeOf(probe()).tree)
    })
  })
})
