/**
 * ページ: 設定で指された状態 1 つの区画か、定義の全体を、ホストのページの枠の中に描く。
 */
import { placeKeptSurface } from './kept-surface.js'
import { narrowedTo, regionOf, stateOf } from './views.js'

/**
 * @typedef {import('./registration.js').Registration} Registration
 * @typedef {import('../misskey.contract.js').HostPage & { href?: string }} RegisteredPage href は、画面の中のリンクの経路（path と違う時だけ）
 * @typedef {{ path: string, state?: string, title?: string, icon?: string }} PageSettings
 *   state は、描く状態の名前（題は、その表示名）。省くと、定義の全体を描き、題は title に書く。icon は、本家の書体のクラス名
 */

/**
 * @param {Registration} registration
 * @param {PageSettings} settings
 * @param {readonly string[]} elsewhere ほかの面に描くものの名前。定義の全体を描くページには、描かない
 * @returns {RegisteredPage}
 */
export function pageOf(registration, { path, state, title: written, icon }, elsewhere) {
  const { definition, host, surfaced } = registration
  const shown = state === undefined ? undefined : stateOf(registration, 'page.state', state)
  // 題は、登録のときの言語のまま（本家の言語は、読み込み直すと変わる）
  const title = host.titleOf(path) ?? written ?? shown?.text.name
  if (title === undefined) throw new Error(`設定 page には、state（描く状態の名前）か、title（題）が要ります（定義 ${definition.name}）`)

  const drawn = drawnDefinition(definition, state, elsewhere)
  const href = host.pathOf(path)
  return {
    path,
    ...(href === path ? {} : { href }),
    title,
    ...(icon === undefined ? {} : { icon }),
    mount: (container) => placeKeptSurface(container, surfaced(drawn), registration),
  }
}

/**
 * @param {import('msie/core/app.js').Definition} definition
 * @param {string | undefined} state
 * @param {readonly string[]} elsewhere
 */
function drawnDefinition(definition, state, elsewhere) {
  if (state !== undefined) return narrowedTo(definition, (views) => regionOf(views, [state]))
  if (elsewhere.length === 0) return definition
  return narrowedTo(definition, (views) => views.filter((view) => !elsewhere.includes(view.name)), true)
}

/**
 * ページに描く状態の名前（ものの、別の形を読む状態は、ものの所で、要るときに読まれるので、入らない）。
 * @param {Registration} registration
 * @param {string | undefined} state 設定 page.state
 * @param {readonly string[]} elsewhere
 * @returns {string[]}
 */
export function drawnStatesOf({ views }, state, elsewhere) {
  const drawn = state === undefined ? views.filter((view) => !elsewhere.includes(view.name)) : regionOf(views, [state])
  return drawn.flatMap((view) => (view.type === 'state' && view.external?.of == null ? [view.name] : []))
}
