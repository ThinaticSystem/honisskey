/**
 * 聞き耳を立てる・畳む。複数の人を同時に聞ける。AGPL-3.0-only（SPDX-FileCopyrightText: syuilo and misskey-project）
 * 始め直した相手への聞き直しに失敗したら、誤りの文ではなく、終わりの知らせ（わけ）で知らせる。
 * ブラウザーが自動再生を止めたら blocked にする（画面が「タップして再生」を出す。勝手には再生し直さない）
 */
import { detailOf, reasonOf } from '../failure.js'
import { apiCodeOf, failureOf, logError, logWarning } from './errors.js'

/**
 * @typedef {import('../port.js').EndReason} EndReason
 * @typedef {import('./browser.js').Reaching} Reaching
 * @typedef {{ id: string, username: string, name?: string | null, host?: string | null, avatarUrl?: string | null }} UserLite
 * @typedef {{ host: UserLite, listeners: number, volume: number, reachable: boolean, reconnecting: boolean, blocked: boolean, session: any, controller:
 *   AbortController }} Ear
 */

/** 聞き耳を立てるのに失敗しても、ふつうに起きるもの（ログは警告にする） */
const EXPECTED_ERRORS = new Set(['NOT_MOGOMOGOING', 'MOGOMOGO_LISTEN_NOT_ALLOWED'])

/** @param {UserLite} user */
export const nameOf = (user) => user.name || user.username

/**
 * @param {object} options
 * @param {any} options.client 通話のライブラリ
 * @param {Reaching} options.reaching
 * @param {() => Promise<Record<string, any>>} options.loadOptions
 * @param {() => void} options.changed
 * @param {(reason: EndReason, name: string, more?: Pick<import('../port.js').Ended, 'failure' | 'detail'>) => void} options.ended
 * @param {(key: 'announceFoldedEars' | 'announcePrickedEars', name: string) => void} options.say 読み上げる
 * @param {(name: string) => void} options.claim
 * @param {(userId: string) => void} options.gone 相手がやめていた（一覧から外す）
 */
export function createEars({ client, reaching, loadOptions, changed, ended, say, claim, gone }) {
  /** @type {Map<string, Ear>} 聞いている相手（聞き始めた順。session が null のあいだは、繋いでいる途中） */
  const ears = new Map()

  /** @param {string} userId @returns {any} 聞き耳の状態を捨てる。接続中なら止め、聞いていればそのセッションを返す（止めるのは呼ぶ側） */
  const release = (userId) => {
    const ear = ears.get(userId)
    if (ear === undefined) return null
    ears.delete(userId)
    if (ear.session === null) ear.controller.abort()

    return ear.session
  }

  /** @param {unknown} error 止める要求の失敗 */
  const logUnheardStop = (error) => { logWarning('Could not tell the server that listening has ended', error) }

  /** @param {Ear} ear */
  const listenTo = (ear) => {
    const { session, host } = ear
    const current = () => ears.get(host.id) === ear
    session.on('tappersCount', (/** @type {number} */ count) => {
      if (!current()) return
      ear.listeners = count
      changed()
    })

    session.on('playbackBlocked', (/** @type {boolean} */ blocked) => {
      if (!current()) return
      ear.blocked = blocked
      changed()
    })

    session.on('backendReachable', (/** @type {boolean} */ reachable, /** @type {unknown} */ error) => {
      if (!current()) return
      ear.reachable = reachable
      if (!reachable) logWarning(`The keep-alive of the ears to ${host.id} failed. Retrying`, error)
      changed()
    })

    session.on('reconnecting', () => {
      if (!current()) return
      ear.reconnecting = true
      logWarning(`The connection of the ears to ${host.id} was lost. Reconnecting`)
      changed()
    })

    session.on('reconnected', () => {
      if (!current()) return
      ear.reconnecting = false
      changed()
    })

    session.on('end', (/** @type {EndReason | 'stopped'} */ reason, /** @type {unknown} */ error) => {
      if (!current()) return

      release(host.id)
      if (error !== undefined) logError(`keep the ears to ${host.id} (${reason})`, error)
      if (reason === 'sessionLost') gone(host.id)
      if (reason === 'stopped') changed()
      else ended(reason, nameOf(host))
    })
  }

  /**
   * @param {UserLite} host
   * @param {number} [volume] 立て直す時は、前の音量
   * @returns {Promise<true | undefined>} 繋がったら true（途中でやめた・もう聞いている時は、何もしないので返さない）
   */
  const listen = async (host, volume = 1) => {
    if (ears.has(host.id)) return

    /** @type {Ear} */
    const ear = { host, listeners: 0, volume, reachable: true, reconnecting: false, blocked: false, session: null, controller: new AbortController() }
    ears.set(host.id, ear)
    changed()
    let session
    try {
      const { maxBitrate: _speaking, ...options } = await loadOptions()
      session = await client.TappingSession.start({
        transport: listenTransport(reaching, host.id),
        volume: ear.volume,
        signal: ear.controller.signal,
        ...options,
      })
    } catch (error) {
      // 繋いでいる間に、聞くのをやめた
      if (ears.get(host.id) !== ear) return

      release(host.id)
      const code = apiCodeOf(error)
      if (code !== null && EXPECTED_ERRORS.has(code)) logWarning(`Could not prick ears to ${host.id} (${code})`)
      else logError('prick ears', error)
      // 一覧が古く、もうやめていた
      if (code === 'NOT_MOGOMOGOING') gone(host.id)
      changed()
      throw failureOf(error)
    }

    if (ears.get(host.id) !== ear) {
      await session.stop().catch(logUnheardStop)
      return
    }

    ear.session = session
    ear.listeners = session.tappersCount
    session.volume = ear.volume
    listenTo(ear)
    ear.blocked = session.playbackBlocked
    claim('prickEars1')
    changed()

    return true
  }

  /** @param {string} userId */
  const unlisten = async (userId) => {
    const ear = ears.get(userId)
    if (ear === undefined) return

    const session = release(userId)
    say('announceFoldedEars', nameOf(ear.host))
    changed()
    await session?.stop().catch(logUnheardStop)
  }

  return Object.freeze({
    listen,
    unlisten,
    resume: async () => { await Promise.all([...ears.values()].map((ear) => ear.session?.resume())) },
    unlistenAll: async () => { await Promise.all([...ears.keys()].map(unlisten)) },

    /** 相手がやめた（流れてくる更新）。生きている知らせを待たずに畳む @param {string} userId */
    foldBecauseStopped: (userId) => {
      const ear = ears.get(userId)
      if (ear === undefined) return
      release(userId)?.stop().catch(logUnheardStop)
      ended('sessionLost', nameOf(ear.host))
    },

    /** 相手が別のタブや端末で始め直した。音量を引き継いで、新しい方を聞き直す（終わりの知らせは出さず、聞き耳を立てたことを読み上げる） @param {UserLite} host */
    relistenBecauseRestarted: (host) => {
      const ear = ears.get(host.id)
      // 接続中なら、始め直した後の方につながる
      if (ear === undefined || ear.session === null) return

      release(host.id)?.stop().catch(logUnheardStop)
      listen(host, ear.volume).then((connected) => {
        if (connected) say('announcePrickedEars', nameOf(host))
      }, (error) => {
        ended('restartFailed', nameOf(host), { failure: reasonOf(error) ?? 'internal', detail: detailOf(error) })
      })
    },

    /** @param {string} userId @param {number} volume */
    setVolume: (userId, volume) => {
      const ear = ears.get(userId)
      if (ear === undefined) return
      ear.volume = volume
      if (ear.session !== null) ear.session.volume = volume
      changed()
    },

    has: (/** @type {string} */ userId) => ears.has(userId),
    connecting: (/** @type {string} */ userId) => ears.get(userId)?.session === null,
    size: () => ears.size,
    list: () => [...ears.values()],
    names: () => [...ears.values()].map((ear) => nameOf(ear.host)),
    /** @returns {string[]} 聞いているセッションの id（接続中のものは含まない） */
    sessionIds: () => [...ears.values()].flatMap((ear) => (ear.session === null ? [] : [ear.session.mogomogoSessionId])),
  })
}

/**
 * @param {Reaching} reaching
 * @param {string} userId
 * @returns {object} ライブラリが、聞き耳の要求を送る口
 */
function listenTransport(reaching, userId) {
  return {
    start: async () => {
      const answer = await reaching.api('mogomogo/listen/start', { userId })
      const common = { mogomogoSessionId: answer.sessionId, tracks: answer.tracks }
      return answer.requiresImmediateRenegotiation && answer.sessionDescription != null
        ? { ...common, requiresImmediateRenegotiation: true, sessionDescription: answer.sessionDescription }
        : { ...common, requiresImmediateRenegotiation: false }
    },

    renegotiate: async (/** @type {{ mogomogoSessionId: string, sessionDescription: { sdp: string } }} */ { mogomogoSessionId, sessionDescription }) => {
      await reaching.api('mogomogo/listen/renegotiate', { sessionId: mogomogoSessionId, sdp: sessionDescription.sdp })
    },

    keepAlive: async (/** @type {{ mogomogoSessionId: string }} */ { mogomogoSessionId }) => {
      try {
        const { isMogomogoing, listenersCount } = await reaching.api('mogomogo/listen/keep-alive', { sessionId: mogomogoSessionId })
        return isMogomogoing ? { isActive: true, tappersCount: listenersCount } : { isActive: false }
      } catch (error) {
        switch (Reflect.get(Object(error), 'code')) {
          // 管理の設定で切られたときも、相手がやめたのと同じに畳む
          case 'NO_SUCH_LISTEN_SESSION':
          case 'MOGOMOGO_DISABLED':
            return { isActive: false }
          case 'MOGOMOGO_LISTEN_NOT_ALLOWED': return { isActive: false, reason: 'rejected' }
          default: throw error
        }
      }
    },

    stop: async (/** @type {{ mogomogoSessionId: string }} */ { mogomogoSessionId }) => {
      await reaching.api('mogomogo/listen/stop', { sessionId: mogomogoSessionId })
    },
  }
}
