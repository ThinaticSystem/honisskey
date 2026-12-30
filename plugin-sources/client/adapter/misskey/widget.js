/**
 * ウィジェットと、タイムラインの見出しのボタン: どちらも、状態 1 つと、それを指す操作だけを描く箱。枠は、ホストが描く。
 */
import { placeKeptSurface } from './kept-surface.js'
import { narrowedTo, regionOf, stateOf } from './views.js'

/**
 * @typedef {import('./registration.js').Registration} Registration
 * @typedef {{ state: string, icon?: string }} WidgetSettings icon は、題の帯の絵（本家の書体のクラス名）
 */

/**
 * @param {Registration} registration
 * @param {WidgetSettings} settings
 * @param {import('./page.js').RegisteredPage | null} page 在れば、題の帯の右のリンクの行き先（経路の読み替えは、ホストがする）
 * @param {readonly string[]} elsewhere ほかの面にだけ置く操作の名前
 */
export function registerWidget(registration, { state, icon }, page, elsewhere) {
  const handle = registration.host.widget({
    // ホストが、プラグインの id を付けて、保存される名前にする
    name: state,
    ...(icon === undefined ? {} : { icon }),
    ...(page === null ? {} : { link: { path: page.path, title: page.title } }),
    ...boxOf(registration, 'widget.state', state, elsewhere, 'widget'),
  })

  showWhileReadable(registration, state, handle)
}

/**
 * ログインしていなければ、足さない
 * @param {Registration} registration
 * @param {{ state: string }} settings
 * @param {readonly string[]} elsewhere
 */
export function registerTimelineButton(registration, { state }, elsewhere) {
  if (registration.who.identity === null) return
  showWhileReadable(registration, state, registration.host.timelineButton(boxOf(registration, 'timelineButton.state', state, elsewhere)))
}

/**
 * @param {Registration} registration
 * @param {string} key 設定の鍵（誤りの文に出す）
 * @param {string} state
 * @param {readonly string[]} elsewhere
 * @param {string} [site] 面の置かれる所の名前
 * @returns {{ title: string, mount: (container: Element) => () => void }} 題は、状態の表示名
 */
function boxOf(registration, key, state, elsewhere, site) {
  const { definition, surfaced } = registration
  const { text } = stateOf(registration, key, state)
  const drawn = narrowedTo(definition, (views) => regionOf(views, [state]).filter((view) => !elsewhere.includes(view.name)))
  return { title: text.name, mount: (container) => placeKeptSurface(container, surfaced(drawn), registration, { site }) }
}

/**
 * 状態が読めないと分かっているあいだ、隠す: 作者の「いまは通らない」の断りか、いまの利用者に許されていない断り。利用者がいなければ、読まない（隠しもしない）。
 * @param {Registration} registration
 * @param {string} stateName
 * @param {import('../misskey.contract.js').WidgetHandle} handle
 */
function showWhileReadable({ who, watch }, stateName, { show }) {
  if (who.identity === null) return
  const session = watch([stateName], () => {
    const { error, refusal } = session.loaded(stateName)
    // 読める条件の断りは、コアが、読みに行かずに確かめた、いまの答え（決まりが変わったことが届くと、変わる）。作者の断りは、読んだ結果
    show(refusal?.code !== 'not_permitted' && error?.code !== 'unavailable')
  })
}
