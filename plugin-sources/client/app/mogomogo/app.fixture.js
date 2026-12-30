/**
 * 試験の道具: 宣言（app.js）を、偽のホストと、それに繋いだ本物のインフラ層（world.fixture.js）で組み立てる。app.*.test.js が使う
 */
import { createFakeHost } from '../../host/misskey.fixture.js'
import { mogomogo } from './app.js'
import { ORIGIN, fakeScope, settle } from './infra/server.fixture.js'
import { TEXTS } from './texts.js'
import { ME, connectToFakes } from './world.fixture.js'

/**
 * @typedef {Parameters<typeof connectToFakes>[1] & { moderator?: boolean, notificationPermission?: string | null }} FakeOptions
 */

export const T = TEXTS.ja

/** 通知のボタンに対応する端末の Notification @param {string} permission */
const notification = (permission) => ({ prototype: { actions: [] }, maxActions: 2, permission })

/**
 * 偽のホストと、それに繋いだ本物のインフラ層
 * @param {FakeOptions} [options] notificationPermission の null は、通知に対応しない端末
 * @param {string | null} [identity] null なら、ログインしていない
 */
export async function connected({ moderator = false, notificationPermission = 'granted', ...options } = {}, identity = ME.id) {
  const user = identity === null ? null : { ...ME, isModerator: moderator }
  const fake = createFakeHost({ origin: ORIGIN, user, token: user === null ? null : 'token', plugin: 'mogomogo' })
  const scope = fakeScope({ notification: notificationPermission === null ? undefined : notification(notificationPermission) })
  return { fake, scope, ...await connectToFakes(fake.host, { scope, ...options }) }
}

/** @param {FakeOptions} [options] @param {string | null} [identity] 本物のインフラ層と、宣言と、その利用者のセッション */
export async function opened(options = {}, identity = ME.id) {
  const { infra, control, scope } = await connected(options, identity)
  const definition = mogomogo(infra)
  const session = definition.connect({ kind: 'person', client: null, identity })
  await settle()

  /**
   * @param {string} name
   * @param {Record<string, unknown>} [input]
   * @param {{ confirmed?: boolean }} [options]
   * @returns {Promise<{ value?: unknown, error?: { code: string, message: string, origin?: unknown } }>} 操作の、最後の成り行き
   */
  const run = async (name, input = {}, options = {}) => {
    let last = {}
    for await (const event of session.invoke(name, input, options)) last = event
    return last
  }

  /**
   * @param {string} name
   * @param {Record<string, unknown>} [input]
   * @returns {Promise<unknown>} 読めた値。断られたら、断り
   */
  const read = async (name, input = {}) => {
    const loaded = await session.load(name, input)
    return loaded.ok ? loaded.value : loaded.error
  }

  return { definition, session, run, read, infra, control, scope }
}
