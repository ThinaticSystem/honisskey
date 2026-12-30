/**
 * ページ・タイムラインのボタンの小窓・ウィジェット・設定の面を置く。本家は、離れたページと閉じた窓の中身を、文書から外して取っておくが、
 * 外れた面は描かれず、成り行きの窓も出ない。そこで、面で始めた操作の途中で外れたら、面を見えない所へ移して、成り行きが終わるまで生かす。
 * 置く先の要素が戻ったら、面も戻す。
 */
import { watchCourse } from './course-watch.js'
import { SURFACE_AWAY, SURFACE_KEPT } from './parts.contract.js'
import { addHolder, drawSurface } from './surface.js'

/** 置く先の要素が、文書から外れた・戻ったことを知る要素の名前 */
const ANCHOR = 'honiplug-surface'

/**
 * @param {Element} container ホストが渡した、置く先の要素
 * @param {import('msie/core/app.js').Definition} definition 描く定義
 * @param {import('./registration.js').Registration} registration
 * @param {import('./surface.js').Placed} [placed]
 * @returns {() => void} 外す関数
 */
export function placeKeptSurface(container, definition, registration, placed) {
  const { host, assembly } = registration
  /** ホストが外したか、切られて外したか（以後は移さない） */
  let removed = false
  /** 見えない所に在るあいだに待っていることを、やめる関数。置く先に在るあいだは null @type {(() => void) | null} */
  let stopWaiting = null

  const anchor = anchorOf(() => {
    if (removed) return

    // 実行の途中に移すと、フォームは始まりの状態に戻る。結果も失敗もまだ無い姿は、実行の途中（kit/misskey/course.js）
    if (course.running()) holder.setAttribute(SURFACE_KEPT, '')
    if (anchor.isConnected) {
      if (stopWaiting !== null) back()
    } else if (course.running() && stopWaiting === null) leave()
  })

  const holder = addHolder(anchor, assembly)
  const course = watchCourse(holder)

  const finish = () => {
    stopWaiting?.()
    stopWaiting = null
  }

  const back = () => {
    finish()
    holder.removeAttribute(SURFACE_AWAY)
    holder.hidden = false
    // 見えない所に在るあいだに開いた本体の窓は、body の子の全部に inert を付ける（本家の utility/focus-trap.ts）。窓が閉じる時には、移った後の面は外されないので、ここで外す
    holder.inert = false
    anchor.append(holder)
  }

  const drop = () => {
    removed = true
    finish()
    holder.remove()
  }

  const leave = () => {
    holder.setAttribute(SURFACE_AWAY, '')
    holder.hidden = true
    document.body.append(holder)
    // このプラグインが切られたら、待たずに外す
    const unwatch = host.watchDisabled(drop)

    const stop = course.whenSettled(() => {
      if (removed) drop()
      else back()
    })

    stopWaiting = () => {
      unwatch()
      stop()
    }
  }

  container.append(anchor)
  drawSurface(holder, {
    ...definition,
    connect: (caller) => course.counted(definition.connect(caller), {
      landed: () => { if (!course.running()) holder.removeAttribute(SURFACE_KEPT) },
    }),
  }, registration, placed)

  return () => {
    removed = true
    anchor.remove()
    if (stopWaiting !== null) return

    if (!course.remains()) {
      holder.remove()
      return
    }

    holder.setAttribute(SURFACE_KEPT, '')
    leave()
  }
}

/**
 * 置く先の要素が、文書から外れるか、戻るか、移るたびに、moved を呼ぶ要素を作る
 * @param {() => void} moved
 * @returns {HTMLElement}
 */
function anchorOf(moved) {
  // COMPAT: 外れたことを、そのときに知るには、カスタム要素の class が要る
  if (customElements.get(ANCHOR) === undefined) {
    customElements.define(ANCHOR, class extends HTMLElement {
      /** @type {(() => void) | undefined} */
      moved
      connectedCallback() { this.moved?.() }
      disconnectedCallback() { this.moved?.() }
    })
  }

  const anchor = /** @type {HTMLElement & { moved?: () => void }} */ (document.createElement(ANCHOR))
  anchor.style.display = 'contents'
  anchor.moved = moved
  return anchor
}
