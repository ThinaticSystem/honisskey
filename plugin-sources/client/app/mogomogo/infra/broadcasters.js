/**
 * モゴモゴ中の人: サーバーの一覧（mogomogo/users）と、その後の変化と、一覧に出ない人（ミュートしている人）を調べた分。
 * 取り直しは、切れた後・取れなかった後と、外から古いと分かった時。AGPL-3.0-only（SPDX-FileCopyrightText: syuilo and misskey-project）
 */
import { failed } from '../failure.js'
import { failureOf, logWarning } from './errors.js'

/** @typedef {import('./ears.js').UserLite} UserLite */

/** @param {unknown} value @returns {value is UserLite} */
export const isUser = (value) => typeof Reflect.get(Object(value), 'id') === 'string' && typeof Reflect.get(Object(value), 'username') === 'string'

/**
 * @param {object} options
 * @param {import('./browser.js').Reaching['api']} options.api
 * @param {() => void} options.changed 一覧か、調べた分が変わった
 * @param {() => boolean} options.isClosed 片付けた後か（取り直しを続けない）
 */
export function createBroadcasters({ api, changed, isClosed }) {
  /** @type {UserLite[]} モゴモゴ中の人（新しく始めた順。自分を含む） */
  let users = []
  /** @type {Map<string, UserLite>} 一覧に出ない人（ミュートしている人）で、調べてモゴモゴ中と分かった人 */
  const lookedUp = new Map()
  let fetched = false

  /** 取った一覧が、まだ古くないか（切れた・取れなかった・古いと分かった後は偽）。偽か、channel に入っていない間は、定期に取り直す */
  let synced = false
  /** 一覧の channel に入っているか */
  let joined = false

  /** 切れた回数（取っている間に切れたかを見る） */
  let drops = 0
  /** 取っている間に、取り直しが要ると分かったか */
  let outdated = false

  /** @type {Promise<void> | null} */
  let loading = null
  /** 一覧の取り直しが、失敗し続けているか（警告は、失敗し始めた時の 1 回だけ） */
  let failing = false

  /** @type {((list: UserLite[]) => UserLite[])[] | null} 取っている間に起きた変化（取った一覧に、後から当てる） */
  let duringLoad = null

  /** @param {(list: UserLite[]) => UserLite[]} change 一覧を変える */
  const apply = (change) => { users = change(users) }

  /** @param {(list: UserLite[]) => UserLite[]} change */
  const changeList = (change) => {
    duringLoad?.push(change)
    apply(change)
    changed()
  }

  /** @param {string} userId 一覧からも、調べた分からも外す @returns {(current: UserLite[]) => UserLite[]} */
  const without = (userId) => {
    lookedUp.delete(userId)
    return (current) => current.filter((user) => user.id !== userId)
  }

  const loadOnce = async () => {
    outdated = false
    duringLoad = []
    const dropsBefore = drops
    const answer = await api('mogomogo/users', { limit: 100 })
    if (!Array.isArray(answer)) throw failed('internal')

    const changes = duringLoad
    apply(() => changes.reduce((current, change) => change(current), answer.filter(isUser)))
    fetched = true
    synced = dropsBefore === drops
  }

  /** 一覧を取り直す。取っている間なら、同じ取得を待つ @returns {Promise<void>} */
  const load = () => {
    loading ??= (async () => {
      try {
        do await loadOnce()
        while (outdated && !isClosed())
        failing = false
        changed()
      } catch (error) {
        synced = false
        if (!failing) logWarning('Could not read who is mogomogo-ing. Reading again later', error)
        failing = true
        throw failureOf(error)
      } finally {
        duringLoad = null
        loading = null
      }
    })()

    return loading
  }

  /** いま取っている分が古いかもしれない時の取り直し。失敗は、次の定期の取り直しに任せる */
  const reload = () => {
    synced = false
    outdated = true
    load().catch(() => {})
  }

  return Object.freeze({
    /** 新しく始めた順。自分を含む */
    all: () => users,
    lookedUp: () => [...lookedUp.values()],
    /** 一覧に居るか @param {string} userId */
    has: (userId) => users.some((user) => user.id === userId),
    /** @param {string} userId @returns {UserLite | undefined} 一覧か、調べた分から */
    find: (userId) => users.find((user) => user.id === userId) ?? lookedUp.get(userId),
    /** 一度は取れたか */
    fetched: () => fetched,
    synced: () => synced,
    /** 定期に取り直すか */
    stale: () => !synced || !joined,
    load,
    reload,
    /** @param {UserLite} user */
    started: (user) => { changeList((current) => [user, ...current.filter((other) => other.id !== user.id)]) },
    /** @param {string} userId */
    stopped: (userId) => { changeList(without(userId)) },

    connected: () => {
      joined = true
      // 起こしてすぐの 1 回目は、取り直さない（切れた後につながった時だけ取り直す。取れていなければ取る）
      if (drops > 0 || (!synced && loading === null)) reload()
    },

    disconnected: () => {
      joined = false
      synced = false
      drops += 1
    },

    /** 一覧に出ない人が、モゴモゴ中かを調べる @param {UserLite} user */
    lookUp: async (user) => {
      let answer
      try {
        answer = await api('mogomogo/show', { userId: user.id })
      } catch (error) {
        throw failureOf(error)
      }

      if (answer?.isMogomogoing === true) lookedUp.set(user.id, user)
      else lookedUp.delete(user.id)
      changed()
    },
  })
}
