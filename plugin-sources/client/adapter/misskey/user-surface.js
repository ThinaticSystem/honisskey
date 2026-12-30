/**
 * 利用者 1 人に添える面を置く。置く先の要素が外されても、その面で始めた操作の成り行き（待ち・済んだ印・誤りの窓）が終わるまで、面を生かす。
 */
import { dom } from 'msie/adapter/dom.js'
import { watchCourse } from './course-watch.js'
import { SURFACE_KEPT } from './parts.contract.js'
import { addHolder } from './surface.js'

/**
 * @param {Element} container
 * @param {import('./registration.js').Registration} registration
 * @param {{ pointing: import('msie/core/app.js').Session, entity: string, id: string, site: string }} pointed
 *   pointing は、描く状態と操作だけが見えるセッション。entity は「もの」の名前、id は利用者の id
 * @param {{ held: Map<string, number>, stranded: Set<() => void> }} keeping 成り行きの終わっていない面の控え（user-actions.js）
 * @param {() => void} ended 成り行きが終わったときに呼ぶ
 * @returns {() => void} 外す関数
 */
export function placeUserSurface(container, { definition, assembly }, { pointing, entity, id, site }, { held, stranded }, ended) {
  const holder = addHolder(container, assembly)
  const course = watchCourse(holder)
  /** 成り行きを待つのをやめる関数。成り行きが残っているあいだだけ在る @type {(() => void) | null} */
  let stopWaiting = null

  /** 置く先の要素が消えた後も、成り行きが終わるまで、面を生かしているか */
  let kept = false

  const release = () => {
    if (stopWaiting === null) return

    stopWaiting()
    stopWaiting = null
    const rest = (held.get(id) ?? 1) - 1
    if (rest > 0) held.set(id, rest)
    else held.delete(id)
  }

  const drop = () => {
    stranded.delete(drop)
    release()
    holder.remove()
  }

  const hold = () => {
    if (stopWaiting !== null) return

    held.set(id, (held.get(id) ?? 0) + 1)
    stopWaiting = course.whenSettled(() => {
      if (kept) drop()
      else release()
      ended()
    })
  }

  // NOTE: ホストとの約束で、置く関数はすぐ戻る。描く処理の失敗は、未捕捉の拒否として実行環境が伝える
  void dom({ container: holder, place: 'attached', site, style: assembly.style }).point({
    session: course.counted(pointing, { began: hold }), appName: definition.name, entity, id,
  })

  return () => {
    if (!course.remains()) {
      drop()
      return
    }

    // 利用者の小窓は、待ちの間にマウスが離れると閉じる。誤りの窓と、やり直しが効くように、面は見えない所で生かす
    kept = true
    holder.setAttribute(SURFACE_KEPT, '')
    holder.hidden = true
    document.body.append(holder)
    stranded.add(drop)
    hold()
  }
}
