/**
 * どのページにも残る面: 設定で指された状態と、その操作を、ページが替わっても残る要素に描く。
 */
import { addHolder, drawSurface } from './surface.js'
import { arrangedRegionOf, missingFrom, narrowedTo, regionOf } from './views.js'

/**
 * @typedef {{ title: string, states: readonly string[], operations?: readonly string[], only?: readonly string[] }} PersistentSettings
 *   title は、面の名前。states は、描く状態の名前（定義の全体を描くページには、描かない）。どの状態も値を持たない（null・0 件）あいだ、面は消える。
 *   operations は、面に置く操作の名前（書いた順。省くと、全部を宣言の順に）。only は、この面にだけ置く操作
 */

/**
 * ログインしていなければ、足さない。
 * @param {import('./registration.js').Registration} registration
 * @param {PersistentSettings} settings
 */
export function registerPersistent(registration, { title, states, operations }) {
  const { definition, views, who, host, surfaced, assembly } = registration
  const missing = missingFrom(views, { states, operations })
  if (missing.length > 0) throw new Error(`設定 persistent の ${missing.join('、')} という状態（か操作）が、定義 ${definition.name} にありません`)
  if (who.identity === null) return

  const drawn = narrowedTo(definition, (all) => (operations === undefined ? regionOf(all, states) : arrangedRegionOf(all, states, operations)))
  const { show } = host.persistent({
    mount: (container) => {
      const holder = addHolder(container, assembly)
      drawSurface(holder, surfaced(drawn), registration, { place: 'persistent', name: title })
      return () => { holder.remove() }
    },
  })

  const session = definition.connect(who)
  /** @param {unknown} value @returns {boolean} 見せる値か（値が無い・0 件の一覧は、見せるものが無い） */
  const filled = (value) => (Array.isArray(value) ? value.length > 0 : value !== null && value !== undefined)
  const update = () => { show(states.some((name) => filled(session.loaded(name).value))) }
  session.subscribe(update)

  // NOTE: 読みは、待たない。読めなければ（断り）、その状態からは、面が出ないだけ
  for (const name of states) void session.load(name).then(update)
}
