/**
 * ホストと登録。ホストはアダプターを持ち、決まった名前の入口 `globalThis.interactiveUi` で定義の登録を受ける。
 * アプリは start で、入口があればそこへ、無ければ自分に組み込んだアダプターへ定義を渡す。
 * アダプター宛ての設定は `{ アダプター名: 設定 }` の形で定義に添えて運び、各アダプターへは自分の名前の分だけを渡す。
 */

/**
 * @typedef {import('./app.js').Definition} Definition
 * @typedef {Readonly<Record<string, unknown>>} Settings { アダプター名: そのアダプター宛ての設定 }
 * @typedef {{ readonly name: string, available(): boolean, mount(definition: Definition, settings: unknown): void | Promise<void> }} Adapter
 *   available は、その実行環境で動けるか。mount が受け取るのは、settings のうち自分の名前の分だけ（無ければ空の object）。
 *   中身を確かめるのは、受け取ったアダプターの役目
 * @typedef {{ readonly protocol: 1, readonly register: (definition: Definition, settings?: Settings) => Promise<void> }} Host
 */

import { foreignPrefixes, withoutForeignMarks } from './vocabulary.js'

const PROTOCOL = 1
const ENTRY = 'interactiveUi'

/**
 * 入口のオブジェクトを作る。入口へ置く（globalThis.interactiveUi へ代入する）のは、ホストの実行ファイルの役目。
 * @param {readonly Adapter[]} adapters
 * @returns {Host} register は、available が真のアダプターへ mount し、すべて終わると解決する。一つでも失敗すれば拒否される
 * @throws register に protocol の合わない定義を渡したとき
 */
export function createHost(adapters) {
  return Object.freeze({
    protocol: PROTOCOL,
    register: (definition, settings = {}) => {
      if (definition?.protocol !== PROTOCOL) throw new Error(`定義の protocol が ${PROTOCOL} ではありません`)
      const readable = withKnownMarks(definition)
      // 一つの mount が同期に投げても残りへ mount できるよう、それぞれを Promise に包む
      const mounts = adapters
        .filter((adapter) => adapter.available())
        .map(async (adapter) => adapter.mount(readable, Object.hasOwn(settings, adapter.name) ? settings[adapter.name] : {}))
      return Promise.all(mounts).then(() => {})
    },
  })
}

/**
 * 定義を、この束のアダプターが読める定義にする。定義が使っている語彙のうち、この束が宣言していないもの・版（id）の違うものの印を、表現（describe）から外す
 * （語彙を知らない読み手は、印を無視する。意味も挙動も、変わらない）。別の束で組み立てられた定義を、ホストが受けたときのためのもの。
 * 同じ束で組み立てた定義と、語彙を使っていない定義は、そのまま返す。
 * @param {Definition} definition
 * @returns {Definition}
 */
function withKnownMarks(definition) {
  const prefixes = foreignPrefixes(definition.vocabularies)
  if (prefixes.length === 0) return definition
  return Object.freeze({
    ...definition,
    connect: (caller) => {
      const session = definition.connect(caller)
      return Object.freeze({ ...session, describe: () => session.describe().map((view) => withoutForeignMarks(view, prefixes)) })
    },
  })
}

/**
 * アプリ側の起動。入口があればそこへ登録し、無ければ embedded のうち available が真のものへ mount する。
 * @param {Definition} definition
 * @param {Settings} [settings]
 * @param {{ embedded?: readonly Adapter[] }} [options] アプリに組み込んだアダプター
 * @returns {Promise<void>} 登録（mount）が終わると解決する
 * @throws 入口の protocol が合わないとき、および入口も available な embedded も無いとき
 */
export function start(definition, settings = {}, { embedded = [] } = {}) {
  const entry = entryOf(globalThis)
  if (entry !== null) {
    if (entry.protocol !== PROTOCOL || typeof entry.register !== 'function') throw new Error(`入口 globalThis.${ENTRY} の protocol が ${PROTOCOL} ではありません`)
    return Promise.resolve(entry.register(definition, settings)).then(() => {})
  }
  if (!embedded.some((adapter) => adapter.available())) {
    throw new Error(`入口 globalThis.${ENTRY} が無く、使える組み込みアダプターもありません。このアプリは、ホストから読み込んで使います`)
  }
  return createHost(embedded).register(definition, settings)
}

/**
 * @param {object} globals 実行環境のグローバル
 * @returns {{ protocol?: unknown, register?: unknown } | null} 入口に置かれているもの。無ければ null
 */
function entryOf(globals) {
  const entry = /** @type {Record<string, unknown>} */ (globals)[ENTRY]
  return typeof entry === 'object' && entry !== null ? entry : null
}
