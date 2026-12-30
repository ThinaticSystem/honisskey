/**
 * 利用者を指す操作の口（と、ページへのリンク）を、本家の画面の、利用者の所に出す。
 * 当て方は、操作が指す「もの」の見分ける値が、利用者の id と同じ、という決まり。
 */
import { holdersOf, instancesOf, shapeOf, subjectOf } from 'msie'
import { performed } from './operations.js'
import { keepInClient } from './surface.js'
import { placeUserSurface } from './user-surface.js'
import { arrangedRegionOf, narrowedSession, operationOf, stateOf, topThingOf } from './views.js'

/**
 * @typedef {import('./registration.js').Registration} Registration
 * @typedef {{ operation: string, input: string, state: string }} SeenSettings
 *   ホストがそこに利用者を出したら呼ぶ調べの操作（入力 input に、ホストの利用者の形のまま渡す）と、それが変える状態（指される「もの」の一覧）
 * @typedef {{ operations?: readonly string[], page?: string, seen?: SeenSettings }} UserActionsSettings
 *   operations は、同じ「もの」を 1 つ指す操作の名前。いま指せる操作の口だけを、書いた順に出す。
 *   page は、状態の名前。その「もの」と同じ id の利用者（自分のこと）のページの頭に、ページへのリンクを出す
 * @typedef {Omit<UserActionsSettings, 'page'> & { only?: readonly string[] }} AdminUserActionsSettings
 *   only は、口の指す先のためだけの状態（ページには描かない）
 * @typedef {{ key: 'userActions' | 'adminUserActions', places: readonly { site: 'user.header' | 'user.popup' | 'admin.user', withLink: boolean }[] }} UserSites
 *   置き場所の組。key は、設定の鍵。withLink は、ページへのリンクも出すか
 */

/** 利用者のページの頭と、利用者の小窓 @type {UserSites} */
export const USER_SITES = { key: 'userActions', places: [{ site: 'user.header', withLink: true }, { site: 'user.popup', withLink: false }] }
/** 管理の、利用者のページ @type {UserSites} */
export const ADMIN_USER_SITES = { key: 'adminUserActions', places: [{ site: 'admin.user', withLink: false }] }

/**
 * 利用者がいなければ、何もしない。
 * @param {Registration} registration
 * @param {UserActionsSettings} settings
 * @param {UserSites} sites
 * @param {import('./page.js').RegisteredPage | null} page
 * @param {WeakSet<object>} looked 調べを済ませた利用者の形（置き場所の組をまたいで、1 回だけ調べる）
 */
export function registerUserActions(registration, { operations = [], page: linked, seen }, { key, places }, page, looked) {
  const { views, who, watch, host, assembly: { pageLink } } = registration
  if (seen !== undefined) {
    operationOf(registration, `${key}.seen`, seen.operation)
    stateOf(registration, `${key}.seen`, seen.state)
  }

  const { entity, subjects } = subjectsOf(registration, key, operations)
  const link = linked === undefined ? null : linkOf(registration, linked, page)
  if (who.identity === null) return

  const holders = entity === undefined ? [] : plainHoldersOf(views, entity)
  /** @type {Set<() => void>} 指せる利用者か、リンクの要る利用者が、変わったときに呼ぶ相手（ホストと、置いてある要素） */
  const listeners = new Set()
  /** @type {Set<string>} いま、どれかの操作で指せる利用者の id */
  let acting = new Set()

  /** @type {Set<string>} いま、リンクの要る利用者の id */
  let linking = new Set()
  /** @type {Map<string, number>} 置いてある面で、操作の成り行き（実行の途中・開いている窓）が、まだ終わっていない利用者の id から、その面の数へ。指せなくなっても、終わるまで、置く先の要素を残す */
  const held = new Map()

  /** @type {Set<() => void>} 見えない所で生かしている面を、外す関数。答えの来ない要求の面は、プラグインが切られるまで残る */
  const stranded = new Set()
  host.watchDisabled(() => { for (const drop of [...stranded]) drop() })
  let told = ''
  const notify = () => { for (const listener of [...listeners]) listener() }

  const refresh = () => {
    acting = new Set(subjects.flatMap(({ name, field }) => session.candidates(name, field).filter((id) => session.can(name, { [field]: id }))))
    linking = new Set(link === null || pageLink === undefined ? [] : link.idsIn(session.loaded(link.state).value))
    const telling = JSON.stringify([[...acting], [...linking]])
    if (telling === told) return

    told = telling
    notify()
  }

  const session = watch([...new Set([...holders, ...(seen === undefined ? [] : [seen.state]), ...(link === null ? [] : [link.state])])], refresh)
  // 面は、同じセッションの覚えを見る
  const pointing = narrowedSession(session, (all) => arrangedRegionOf(all, holders, operations))

  /** @param {object} pointed ホストが出した利用者。調べを、この形で 1 回呼ぶ（描いている最中に呼ばれるので、後で） */
  const look = (pointed) => {
    if (seen === undefined || looked.has(pointed)) return

    looked.add(pointed)
    // NOTE: 調べられなくても、口が出ないだけ
    queueMicrotask(() => {
      void performed(session, seen.operation, { [seen.input]: pointed }).then((failed) => {
        if (failed !== null) console.warn('honiplug-client: failed to look up a user:', failed)
      })
    })
  }

  /**
   * リンクが要る間だけ描く
   * @param {Element} container
   * @param {string} site
   * @param {string} id
   * @returns {() => void} やめる関数
   */
  const keepLink = (container, site, id) => {
    /** @type {(() => void) | null} いま描いてあるリンクを、外す関数 */
    let undo = null

    const redraw = () => {
      const wanted = linking.has(id)
      if (wanted === (undo !== null)) return
      undo?.()
      undo = wanted && link !== null && pageLink !== undefined ? pageLink(container, { site, ...link.shown }) : null
    }

    redraw()
    listeners.add(redraw)
    return () => {
      listeners.delete(redraw)
      undo?.()
    }
  }

  for (const { site, withLink } of places) {
    host.place(site, {
      wants: (pointed) => {
        look(pointed)
        const { id } = pointed
        return acting.has(id) || held.has(id) || (withLink && linking.has(id))
      },

      mount: (container, { id }) => {
        const removers = [keepInClient(container, host)]
        if (withLink) removers.push(keepLink(container, site, id))
        if (entity !== undefined) {
          const ended = () => { if (!acting.has(id)) notify() }
          removers.push(placeUserSurface(container, registration, { pointing, entity, id, site }, { held, stranded }, ended))
        }

        return () => { for (const remove of removers) remove() }
      },

      subscribe: (changed) => {
        listeners.add(changed)
        return () => { listeners.delete(changed) }
      },
    })
  }

  refresh()
}

/**
 * @param {Registration} registration
 * @param {UserSites['key']} key
 * @param {readonly string[]} operations
 * @returns {{ entity: string | undefined, subjects: { name: string, field: string }[] }} 操作が指す「もの」と、操作ごとの、指す入力の名前
 */
function subjectsOf({ definition, views }, key, operations) {
  const subjects = operations.map((name) => {
    const view = views.find((candidate) => candidate.type === 'operation' && candidate.name === name)
    const subject = view?.type === 'operation' ? subjectOf(view) : null
    if (subject === null) throw new Error(`設定 ${key}.operations の ${name} は、定義 ${definition.name} の、ものを 1 つ指す操作ではありません`)
    return { name, ...subject }
  })

  const [entity, ...others] = [...new Set(subjects.map((subject) => subject.entity))]
  if (others.length > 0) throw new Error(`設定 ${key}.operations の操作が指す「もの」は、1 種類です（定義 ${definition.name}。書かれたのは ${[entity, ...others].join('、')}）`)
  return { entity, subjects }
}

/**
 * @param {Registration} registration
 * @param {string} name 状態の名前（設定 userActions.page）
 * @param {import('./page.js').RegisteredPage | null} page
 * @returns {{ state: string, idsIn: (value: unknown) => string[], shown: Omit<import('./parts.contract.js').PageLink, 'site'> }} idsIn は、値の中の「もの」の id
 */
function linkOf(registration, name, page) {
  const { definition } = registration
  const view = stateOf(registration, 'userActions.page', name)
  const shape = shapeOf(view.schema)
  const thing = topThingOf(shape)
  if (thing === null) throw new Error(`設定 userActions.page の状態 ${name} の値は、「もの」ではありません（定義 ${definition.name}）`)
  if (page === null) throw new Error(`設定 userActions.page には、page の設定が要ります（定義 ${definition.name}。リンクの行き先は、ページです）`)

  const { path, href = path, title, icon } = page
  return {
    state: name,
    idsIn: (value) => instancesOf(shape, value, thing.entity).flatMap((found) => {
      const id = found[thing.key]
      return typeof id === 'string' ? [id] : []
    }),
    shown: { path: href, title, ...(icon === undefined ? {} : { icon }), hint: view.text.name },
  }
}

/**
 * そのものを持つ状態のうち、引数なしで読めるもの（コアが、指す先を探すときに、先に読む状態と、同じ決まり）。
 * @param {Registration['views']} views
 * @param {string} entity ものの名前
 * @returns {string[]}
 */
function plainHoldersOf(views, entity) {
  const holders = holdersOf(views, entity).map((holder) => holder.state)
  return views.flatMap((view) => {
    if (view.type !== 'state' || !holders.includes(view.name) || view.external?.of != null) return []
    const { required = [] } = /** @type {{ required?: readonly string[] }} */ (view.external?.input ?? {})
    return required.length === 0 ? [view.name] : []
  })
}
