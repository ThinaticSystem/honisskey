/**
 * ブラウザーを使わない控え: 同じ順の API の呼び出しに、サーバーがどう答えるか（画面の出し分けの元になる事実）。
 */
import { sleep } from './roles.walk.fixture.js'

const OFFER = Object.freeze({ sdp: 'v=0\r\n', tracks: [{ trackName: 'audio', mid: '0' }] })

/** @param {import('./roles.sides.fixture.js').Server} server @param {import('./roles.walk.fixture.js').Recorder} into */
export async function api(server, into) {
  const answer = async (role, endpoint, body = {}) => {
    const result = role === null
      ? await fetch(`${server.origin}/api/${endpoint}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, code: (await response.json().catch(() => null))?.error?.code ?? '', body: null }))
      : await server.tryApi(role, endpoint, body)
    return `${result.status}${result.code === '' ? '' : ` ${result.code}`}`
  }
  const listed = async (role = 'live2') => {
    const result = await server.tryApi(role, 'mogomogo/users')
    return result.ok ? result.body.map((/** @type {any} */ entry) => entry.username ?? entry.user?.username).map((/** @type {string} */ name) => Object.entries(server.accounts).find(([, account]) => account.username === name)?.[0] ?? name) : `${result.status} ${result.code}`
  }
  const sessions = async (role) => server.tryApi(role, 'mogomogo/speak/start', OFFER)

  await server.stopAll()
  const live = await sessions('third')
  await sessions('me')
  into.put('list', { asGuest: await answer(null, 'mogomogo/users'), seenByMe: await listed('me'), seenByOther: await listed(), shape: await server.tryApi('me', 'mogomogo/users').then((result) => Object.keys(result.body?.[0] ?? {}).sort()) })
  into.put('show', {
    guest: await answer(null, 'mogomogo/show', { userId: server.accounts.live1.id }),
    self: await server.tryApi('me', 'mogomogo/show', { userId: server.accounts.me.id }).then((result) => ({ status: result.status, keys: Object.keys(result.body ?? {}).sort() })),
  })
  into.put('config', { me: await server.tryApi('me', 'mogomogo/config').then((result) => ({ status: result.status, keys: Object.keys(result.body ?? {}).sort() })), guest: await answer(null, 'mogomogo/config') })
  into.put('not-moderator-stop', { me: await answer('me', 'admin/mogomogo/stop', { userId: server.accounts.live1.id }) })
  // モデレーターが止める
  into.put('moderator-stop', {
    stop: await answer('mod', 'admin/mogomogo/stop', { userId: server.accounts.third.id }),
    keepAlive: await answer('third', 'mogomogo/speak/keep-alive', { sessionId: live.body?.sessionId }),
    list: await listed(),
    again: await answer('mod', 'admin/mogomogo/stop', { userId: server.accounts.third.id }),
    log: await server.tryApi('admin', 'admin/show-moderation-logs', { limit: 3 }).then((result) => (result.body ?? []).slice(0, 2).map((/** @type {any} */ entry) => ({ type: entry.type, info: Object.keys(entry.info ?? {}).sort() }))),
  })
  // 配信中にロールで禁じる
  await server.stopAll()
  const mine = await sessions('me')
  const roles = await server.api('admin', 'admin/roles/list')
  const name = 'モゴモゴ比べ: 途中で禁じる'
  const prefix = server.side === 'ours' ? 'mogomogo:' : ''
  const deny = roles.find((/** @type {any} */ role) => role.name === name) ?? await server.api('admin', 'admin/roles/create', { name, description: '', color: null, iconUrl: null, target: 'manual', condFormula: {}, isPublic: false, isModerator: false, isAdministrator: false, isExplorable: false, asBadge: false, canEditMembersByModerator: false, displayOrder: 0, policies: { [`${prefix}canMogomogo`]: { useDefault: false, priority: 2, value: false } } })
  await server.api('admin', 'admin/roles/assign', { roleId: deny.id, userId: server.accounts.me.id })
  try {
    await sleep(3_000)
    into.put('role-denied-while-live', { keepAlive: await answer('me', 'mogomogo/speak/keep-alive', { sessionId: mine.body?.sessionId }), list: await listed() })
  } finally {
    await server.api('admin', 'admin/roles/unassign', { roleId: deny.id, userId: server.accounts.me.id })
  }
  // ミュートとブロックのある人（mod が live1 をミュート、live2 が mod をブロック）。終わりに必ず戻す
  await server.stopAll()
  await server.api('mod', 'mute/create', { userId: server.accounts.live1.id })
  await server.api('live2', 'blocking/create', { userId: server.accounts.mod.id })
  try {
    into.put('muted-blocked', {
      list: await listed('mod'),
      showMuted: await server.tryApi('mod', 'mogomogo/show', { userId: server.accounts.live1.id }).then((result) => ({ status: result.status, code: result.code, keys: Object.keys(result.body ?? {}).sort() })),
      showBlocked: await answer('mod', 'mogomogo/show', { userId: server.accounts.live2.id }),
      listenMuted: await server.listen('mod', 'live1'),
      listenBlocked: await server.listen('mod', 'live2'),
    })
  } finally {
    await server.api('mod', 'mute/delete', { userId: server.accounts.live1.id })
    await server.api('live2', 'blocking/delete', { userId: server.accounts.mod.id })
    await server.stopAll()
  }
  // 許可の無い人と、ログインなしの断り
  into.put('denied', {
    speakByListenOnly: await answer('listen', 'mogomogo/speak/start', OFFER), speakByNone: await answer('none', 'mogomogo/speak/start', OFFER),
    listenByNone: await server.listen('none', 'live1'), listenBySpeakOnly: await server.listen('speak', 'live1'), listNone: await listed('none'),
    configNone: await server.tryApi('none', 'mogomogo/config').then((result) => ({ status: result.status, code: result.code, keys: Object.keys(result.body ?? {}).sort() })),
    guestSpeak: await answer(null, 'mogomogo/speak/start', OFFER), guestListen: await answer(null, 'mogomogo/listen/start', { userId: server.accounts.live1.id }),
    guestStop: await answer(null, 'admin/mogomogo/stop', { userId: server.accounts.live1.id }),
    listenNobody: await server.listen('me', 'third'), listenSelf: await server.listen('me', 'me'), stopIdle: await answer('me', 'mogomogo/speak/stop', {}),
    keepAliveUnknown: await answer('me', 'mogomogo/speak/keep-alive', { sessionId: 'nothing' }),
  })
  await server.stopAll()
}
