/**
 * テスト用のページの起動と、画面に出てよい文字列の収集。
 * 人（person）のセッションを包み、操作が出した値と失敗の文言を記録する。定義の振る舞いは変えない。
 * 集めたものは `globalThis.testControl.displayable()` で読む。
 */
import { shapeOf } from '../../core/index.js'
import { dom } from '../../adapter/dom.js'
import { compact, compactByTable } from '../../adapter/dom.compact.js'
import { pinned, pinnedStale, reach, shadowed, shadowedBare, shadowedForm } from '../../adapter/dom.style.fixture.js'
import { plain } from '../../kit/plain/style.js'
import { mixed, ownLit } from '../../kit/lit/style.js'

/** テストが pageOptions.style に書く名前から、スタイルへ。ページへ渡せるのは JSON だけなので、ここで引く */
const STYLES = { compact, compactByTable, pinned, pinnedStale, reach, shadowed, shadowedBare, shadowedForm, plain, ownLit, mixed }

/**
 * @typedef {import('../../core/app.js').Definition} Definition
 * @typedef {import('../../core/app.js').View} View
 * @typedef {import('../../core/shape.js').Shape} Shape
 */

/**
 * 定義を、globalThis.pageOptions の identity（身元）と styles（差し替える CSS）と style（スタイルの名前。上の STYLES から引く）で、dom アダプターへ mount する。
 * pageOptions.container が真なら、body に置いた main 要素を描く先として渡す。
 * @param {Definition} definition
 * @returns {Promise<void>} 描き終わると解決する
 */
export async function start(definition) {
  const { identity = null, styles, style, container = false } = globalThis.pageOptions
  const options = { identify: () => identity, ...(styles === undefined ? {} : { styles }), ...(style === undefined ? {} : { style: STYLES[style] }) }
  if (!container) return dom(options).mount(observe(definition))
  await new Promise((resolve) => { document.addEventListener('DOMContentLoaded', resolve, { once: true }) })
  const main = document.createElement('main')
  document.body.append(document.createElement('header'), main)
  return dom({ ...options, container: main }).mount(observe(definition))
}

/**
 * @param {Shape} shape
 * @param {unknown} value project を通した値
 * @returns {string[]} 値のうち、画面に文字として出るもの。項目の表示名は含めない。複数行の文字は行ごとに分ける
 */
function displayedTexts(shape, value) {
  if (value === null || value === undefined) return []
  switch (shape.kind) {
    case 'optional':
      return displayedTexts(shape.inner, value)
    case 'object':
      return shape.fields.flatMap((field) => displayedTexts(field.shape, value[field.key]))
    case 'variant': {
      const found = shape.cases.find((candidate) => candidate.value === value[shape.tag])
      return [found.label, ...found.shape.fields.filter((field) => field.key !== shape.tag).flatMap((field) => displayedTexts(field.shape, value[field.key]))]
    }
    case 'list':
      return value.flatMap((item) => displayedTexts(shape.item, item))
    case 'record':
      return Object.entries(value).flatMap(([key, inner]) => [key, ...displayedTexts(shape.value, inner)])
    case 'choice':
      return [shape.choices.find((choice) => choice.value === value).label]
    case 'boolean':
      // 真偽は、チェックの部品になり、文字としては出ない
      return []
    case 'richText':
      return String(value.text).split('\n')
    default:
      return String(value).split('\n')
  }
}

/**
 * @param {Shape | null} shape
 * @returns {string[]} この形の内側の、項目の表示名（無ければ項目名）と、入力の選択肢の表示名
 */
function labelsIn(shape) {
  if (shape === null) return []
  switch (shape.kind) {
    case 'optional': return labelsIn(shape.inner)
    case 'list': return labelsIn(shape.item)
    case 'record': return labelsIn(shape.value)
    case 'object': return shape.fields.flatMap((field) => [field.shape.label ?? field.key, ...labelsIn(field.shape)])
    case 'variant': return shape.cases.flatMap((found) => [found.label, ...labelsIn(found.shape)])
    case 'choice': return shape.choices.map((choice) => choice.label)
    default: return []
  }
}

/**
 * @param {Definition} definition
 * @returns {Definition} 同じ定義。人のセッションの invoke が出した要素を記録する
 */
function observe(definition) {
  /** @type {import('../../core/app.js').Caller | null} */
  let person = null
  /** @type {string[]} 操作が出した値のうち、画面に文字として出るもの */
  const resultTexts = []
  /** @type {string[]} 失敗の文言と、入力の不正の文言 */
  const messages = []
  /** 人のセッションの describe() が呼ばれた回数。dom アダプターは、一回描くたびに一度だけ呼ぶ */
  let renderCount = 0
  /** @param {string} name @returns {Shape | null} いまの時点の、その操作の結果の形 */
  const yieldsOf = (session, name) => {
    const view = session.describe().find((candidate) => candidate.type === 'operation' && candidate.name === name)
    return view === undefined || view.yields === null ? null : shapeOf(view.yields)
  }

  globalThis.testControl = {
    ...globalThis.testControl,
    /** @returns {number} 画面を描いた回数（最初の描画を含む） */
    renderCount: () => renderCount,
    /**
     * 画面の外の呼び出し元として操作を実行する。画面を触らずに状態を変えて、通知による描き直しを起こすために使う。
     * @param {string} name @param {unknown} [input]
     * @param {'person' | 'agent' | 'machine'} [kind] 呼び出し元の種類。人にだけ見せる操作を実行するときは person
     * @returns {Promise<unknown>} 最後の要素
     */
    invoke: async (name, input, kind = 'agent') => {
      let last = null
      for await (const element of definition.connect({ kind, client: null, identity: globalThis.pageOptions.identity ?? null }).invoke(name, input)) last = element
      return last
    },
    /** 画面に出てよい文字列を、出どころごとに返す。purposes は、見える文章にしてはいけないもの */
    displayable: () => {
      const session = definition.connect(person ?? { kind: 'person', client: null, identity: null })
      const views = session.describe()
      const operations = views.filter((view) => view.type === 'operation')
      const states = views.filter((view) => view.type === 'state')
      return {
        names: views.map((view) => view.text.name),
        operationNames: operations.map((view) => view.text.name),
        labels: views.flatMap((view) => (view.type === 'state'
          ? labelsIn(shapeOf(view.schema))
          : [...labelsIn(view.input === null ? null : shapeOf(view.input)), ...labelsIn(view.yields === null ? null : shapeOf(view.yields))])),
        purposes: views.flatMap((view) => (view.text.purpose === null ? [] : [view.text.purpose])),
        values: [...states.flatMap((view) => displayedTexts(shapeOf(view.schema), session.read(view.name).value)), ...resultTexts],
        messages: [...messages],
      }
    },
  }

  return {
    ...definition,
    connect: (caller) => {
      const session = definition.connect(caller)
      if (caller.kind !== 'person') return session
      person = caller
      return {
        ...session,
        describe: () => {
          renderCount += 1
          return session.describe()
        },
        // options は、確かめ済みの印（語の一式・段 2）。そのまま渡す
        invoke: (name, input, options) => (async function* record() {
          for await (const element of session.invoke(name, input, options)) {
            const yields = yieldsOf(session, name)
            if ('error' in element) {
              messages.push(element.error.message, ...(element.error.issues ?? []).flatMap((issue) => [issue.message, [...issue.path.slice(1), issue.message].join(': ')]))
            } else if (yields !== null) {
              resultTexts.push(...displayedTexts(yields, element.value))
            }
            yield element
          }
        })(),
      }
    },
  }
}
