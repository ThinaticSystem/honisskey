/**
 * モゴモゴする（自分の音声を配る）。1 つの画面で 1 つだけ。元は utility/mogomogo/muttering.ts（順番と条件も同じ）。AGPL-3.0-only（SPDX-FileCopyrightText: syuilo and misskey-project）
 * 機器が抜けた時は、勝手には切り替えず、問い（inputLost）を出す（答える前は無音のまま配信が続く。元の askToSwitchInputDevice）
 */
import { failureOf, logError, logWarning } from './errors.js'
import { failed } from '../failure.js'

/**
 * @typedef {import('../port.js').ChannelMode} ChannelMode
 * @typedef {import('../port.js').EndReason} EndReason
 * @typedef {import('../port.js').Reminder} Reminder
 * @typedef {import('./transport.js').Reaching} Transport
 * @typedef {'idle' | 'starting' | 'live' | 'stopping'} Status
 * @typedef {{ id: string, label: string }} Device
 */

/**
 * @param {object} options
 * @param {any} options.client 通話のライブラリ（mogomogo/client）。無ければ null（始められない）
 * @param {Transport} options.transport
 * @param {() => Promise<Record<string, any>>} options.loadOptions セッションの設定（mogomogo/config）を読む
 * @param {() => number | undefined} options.reminderIntervalInMs
 * @param {() => void} options.changed
 * @param {(reason: EndReason) => void} options.ended 自分で止めたのではないのに、終わった
 * @param {(key: 'announceStopped' | 'deviceUnavailable') => void} options.say 読み上げる（元の muttering.ts の announce）
 * @param {(name: string) => void} options.claim
 * @param {string | null} options.avatarUrl
 * @param {string} options.url モゴモゴのページ
 */
export function createMuttering({ client, transport, loadOptions, reminderIntervalInMs, changed, ended, say, claim, avatarUrl, url }) {
  /** @type {Status} */
  let status = 'idle'
  /** @type {any} */
  let session = null
  let listeners = 0
  /** @type {Device | null} 端末に覚えた機器（元の store の mogomogoInputDevice） */
  let saved = transport.device.get('inputDevice')
  /** @type {string | null} */
  let deviceId = saved?.id ?? null
  let deviceUnavailable = false
  /** @param {string | null} id @returns {ChannelMode} */
  const channelModeOf = (id) => transport.device.get('channelModes')?.[id ?? ''] ?? 'stereo'
  let channelMode = channelModeOf(deviceId)
  /** @type {number | null} 配信中の機器のチャンネル数 */
  let inputChannelCount = null
  let reachable = true
  let reconnecting = false
  let changingInput = false
  /** @type {Device[]} 名前と id の取れた機器 */
  let devices = []
  /** @type {Reminder | null} */
  let rung = null
  /** @type {{ id: string } | null} 既定の機器に切り替えるかの問い。切り替え終わるまで残る（そのあいだに、また使えなくなっても、問いは 1 つ） */
  let lost = null
  let losses = 0
  /** この画面の管理で切られた回数（始めている途中に切られたら、始まった分を残さない） */
  let cuts = 0
  /** @type {Promise<unknown> | null} 始める・止める途中 */
  let transition = null
  /** @type {Promise<unknown>} */
  let inputChange = Promise.resolve()

  /**
   * 入力の機器の一覧を取り直す。
   * @param {object} [options]
   * @param {boolean} [options.requestPermission] 利用者が機器の欄を開いた: 許可の前は名前も id も取れないので、先にマイクの許可を求め、取れなければ失敗にする
   *   （元の pages/mogomogo.vue の loadDevices(true)）。偽なら、求めず、取れなくても何もしない（開いただけ・抜き差し・始めた後）
   */
  const loadDevices = async ({ requestPermission = false } = {}) => {
    if (client === null) {
      if (requestPermission) throw failed('micNotSupported')
      return
    }
    let found
    try {
      found = await client.listAudioInputDevices({ requestPermission })
    } catch (error) {
      logError('list the input devices', error)
      if (requestPermission) throw failureOf(error)
      return
    }
    devices = found.filter((/** @type {MediaDeviceInfo} */ device) => device.deviceId !== '').map((/** @type {MediaDeviceInfo} */ device) => ({ id: device.deviceId, label: device.label }))
    // 前に選んだ機器が無ければ、既定の機器にする（元の checkSavedDevice。許可の前は id が取れないので判断しない）
    if (saved !== null && status === 'idle' && client.isAudioInputPermitted(found)) {
      const known = deviceUnavailable
      deviceUnavailable = !devices.some((device) => device.id === saved?.id)
      if (deviceUnavailable) {
        // 欄を開いた時は、毎回言う。抜き差しのたびには、繰り返さない
        if (!known || requestPermission) say('deviceUnavailable')
        deviceId = null
        channelMode = channelModeOf(null)
      }
    }
    changed()
  }

  const idle = () => {
    status = 'idle'
    session = null
    listeners = 0
    inputChannelCount = null
    reachable = true
    reconnecting = false
    rung = null
    lost = null
  }

  /** @param {number} count */
  const setListeners = (count) => {
    if (status !== 'live') return
    listeners = count
    if (count >= 5) claim('mogomogoListeners5')
    changed()
  }

  /** @param {any} mine */
  const listenTo = (mine) => {
    const current = () => session === mine
    mine.on('reminder', (/** @type {number} */ elapsed) => {
      if (!current()) return
      rung = { id: `${mine.startedAt}-${elapsed}`, minutes: Math.round(elapsed / 60_000), avatarUrl, url }
      changed()
    })
    mine.on('tappersCount', (/** @type {number} */ count) => { if (current()) setListeners(count) })
    mine.on('backendReachable', (/** @type {boolean} */ answered, /** @type {unknown} */ error) => {
      if (!current()) return
      reachable = answered
      if (!answered) logWarning('The keep-alive of mogomogo failed. Retrying', error)
      changed()
    })
    mine.on('reconnecting', () => {
      if (!current()) return
      reconnecting = true
      logWarning('The connection of mogomogo was lost. Reconnecting')
      changed()
    })
    mine.on('reconnected', () => {
      if (!current()) return
      reconnecting = false
      changed()
    })
    mine.on('inputEnded', () => {
      if (!current()) return
      lost ??= { id: `input-lost-${++losses}` }
      changed()
      loadDevices()
    })
    mine.on('end', (/** @type {EndReason | 'stopped'} */ reason, /** @type {unknown} */ error) => {
      if (!current()) return
      if (error !== undefined) logError(`keep mogomogo-ing (${reason})`, error)
      idle()
      // 画面の口・端末の通知のボタン・モデレーター・管理の設定の、どれで止めても同じ（元の muttering.ts の end）。
      // モデレーターの時は、後から出る終わりの知らせの読み上げが、これに替わる
      if (reason === 'stopped') {
        say('announceStopped')
        changed()
      } else ended(reason)
    })
  }

  const run = async () => {
    let mine = null
    let chosen = deviceId
    const cutsBefore = cuts
    try {
      if (client === null) throw failed('micNotSupported')
      const { maxBitrate, ...options } = await loadOptions()
      mine = await client.MutteringSession.start({
        transport: speakTransport(transport),
        maxBitrate,
        deviceId: chosen ?? undefined,
        fallbackToDefaultDevice: true,
        channelMode: channelModeOf(chosen),
        reminderInterval: reminderIntervalInMs(),
        ...options,
      })
      if (mine.unavailableDeviceId != null) {
        deviceUnavailable = true
        chosen = null
        await mine.setChannelMode(channelModeOf(null))
      }
      if (cuts !== cutsBefore) throw failed('disabled')
    } catch (error) {
      await mine?.stop().catch(() => {})
      idle()
      changed()
      logError('start mogomogo', error)
      throw failureOf(error)
    }
    session = mine
    listenTo(mine)
    status = 'live'
    deviceId = chosen
    channelMode = mine.channelMode
    inputChannelCount = mine.inputChannelCount
    listeners = mine.tappersCount
    reachable = true
    reconnecting = false
    claim('mogomogo1')
    changed()
    // マイクの許可の後は、機器の名前が取れる
    loadDevices()
  }

  const start = async () => {
    if (status !== 'idle') return
    status = 'starting'
    changed()
    const starting = run()
    transition = starting
    try {
      await starting
    } finally {
      if (transition === starting) transition = null
    }
  }

  const stop = async () => {
    if (status !== 'live' || session === null) return
    status = 'stopping'
    rung = null
    lost = null
    // 失敗しても、生きている知らせが途絶えれば、サーバーが止める
    const stopping = session.stop().catch(() => {})
    transition = stopping
    // NOTE: 止める方を先に呼ぶ。見ている側が例外を投げても、マイクは放れる
    changed()
    await stopping
    if (transition === stopping) transition = null
  }

  /**
   * 入力の設定を変える。始める・止める途中なら終わるのを待ち、続けて呼ばれても、順に 1 つずつ変える
   * @param {string} action 失敗した時のログに添える、していたこと
   * @param {() => Promise<void>} change
   */
  const changeInput = (action, change) => {
    const result = inputChange.then(async () => {
      changingInput = true
      changed()
      try {
        while (transition !== null) await transition.catch(() => {})
        await change()
      } catch (error) {
        logError(action, error)
        throw failureOf(error)
      } finally {
        changingInput = false
        changed()
      }
    })
    inputChange = result.catch(() => {})
    return result
  }

  return Object.freeze({
    start,
    stop,
    /** この画面の管理で切られた。配信中なら止め、始めている途中なら、始まった所で止める */
    turnOff: () => {
      cuts += 1
      return stop()
    },
    inputLost: () => lost,
    switchToDefaultInput: async () => {
      const asked = lost
      const mine = session
      if (asked === null) return
      try {
        await changeInput('switch to the default input device', async () => {
          if (session !== mine) return
          await mine.switchInputDevice(undefined)
          await mine.setChannelMode(channelModeOf(null))
          // 端末に覚えた機器は、変えない
          deviceId = null
          channelMode = mine.channelMode
          inputChannelCount = mine.inputChannelCount
          deviceUnavailable = true
        })
      } finally {
        if (lost === asked) lost = null
        changed()
      }
    },
    loadDevices,
    setListeners,
    stopBecauseOfModerator: async () => {
      if (status !== 'live') return
      await stop()
      ended('moderator')
    },
    /** @param {string | null} chosen */
    selectInputDevice: (chosen) => changeInput('switch the input device', async () => {
      const mode = channelModeOf(chosen)
      const mine = session
      if (status === 'live' && mine !== null) {
        await mine.switchInputDevice(chosen ?? undefined)
        await mine.setChannelMode(mode)
        inputChannelCount = mine.inputChannelCount
      }
      saved = chosen === null ? null : { id: chosen, label: devices.find((device) => device.id === chosen)?.label ?? (saved?.id === chosen ? saved.label : '') }
      deviceId = chosen
      channelMode = mode
      deviceUnavailable = false
      transport.device.set('inputDevice', saved)
    }),
    /** @param {ChannelMode} mode */
    setChannelMode: (mode) => changeInput('change the channel mode', async () => {
      if (status === 'live' && session !== null) await session.setChannelMode(mode)
      channelMode = mode
      transport.device.set('channelModes', { ...transport.device.get('channelModes'), [deviceId ?? '']: mode })
    }),
    applyReminderInterval: () => { session?.setReminderInterval(reminderIntervalInMs()) },
    live: () => status === 'live',
    /** 配信中か、止めている途中か（一覧の自分の印） */
    airing: () => status === 'live' || status === 'stopping',
    listeners: () => listeners,
    reminder: () => rung,
    /** @returns {string | null} いまのセッションの id */
    sessionId: () => session?.mogomogoSessionId ?? null,
    own: () => ({
      live: status === 'live' || status === 'stopping',
      listeners: status === 'live' ? listeners : null,
      deviceUnavailable,
      stopping: status === 'stopping',
      reconnecting,
      unreachable: !reachable,
    }),
    inputs: () => ({
      // 選んでいる機器は、一覧に無くても（許可の前は id が取れない）、覚えた名前で選択肢に残す
      devices: deviceId === null || devices.some((device) => device.id === deviceId)
        ? devices
        : [...devices, { id: deviceId, label: (saved?.id === deviceId ? saved.label : '') || deviceId }],
      deviceId,
      channelMode,
      monoInput: inputChannelCount === 1,
      locked: status === 'starting' || status === 'stopping' || changingInput,
    }),
  })
}

/** @param {Transport} transport @returns {object} ライブラリが、配信の要求を送る口（元の muttering.ts の transport） */
function speakTransport(transport) {
  return {
    start: async (/** @type {{ sessionDescription: { sdp: string }, tracks: unknown }} */ { sessionDescription, tracks }) => {
      const answer = await transport.api('mogomogo/speak/start', { sdp: sessionDescription.sdp, tracks })
      return { mogomogoSessionId: answer.sessionId, sessionDescription: answer.sessionDescription }
    },
    keepAlive: async (/** @type {{ mogomogoSessionId: string }} */ { mogomogoSessionId }) => {
      try {
        const { listenersCount } = await transport.api('mogomogo/speak/keep-alive', { sessionId: mogomogoSessionId })
        return { isActive: true, tappersCount: listenersCount }
      } catch (error) {
        switch (Reflect.get(Object(error), 'code')) {
          // 管理の設定で切られたときも、終わったのと同じ
          case 'NOT_MOGOMOGOING':
          case 'MOGOMOGO_DISABLED':
            return { isActive: false }
          case 'MOGOMOGO_REPLACED': return { isActive: false, reason: 'replaced' }
          case 'MOGOMOGO_NOT_ALLOWED': return { isActive: false, reason: 'rejected' }
          default: throw error
        }
      }
    },
    stop: async (/** @type {{ mogomogoSessionId: string }} */ { mogomogoSessionId }) => {
      await transport.api('mogomogo/speak/stop', { sessionId: mogomogoSessionId })
    },
  }
}
