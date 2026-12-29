/**
 * モゴモゴ（本物のインフラ層。app/mogomogo/real/）を、ライブラリを束に入れずに配る形の入口（試験の相手。モゴモゴの入れ物の束の入口と同じ書き方）
 */
import { install } from '../../host/misskey.js'
import { mogomogo, mogomogoSettings } from './app.js'
import { createRealInfra } from './real/session.js'
import { hostStandIn } from './real/host.fixture.js'

/** @param {Parameters<typeof createRealInfra>[0] & Parameters<typeof install>[0]} host このプラグインのホストの口 */
export async function launch(host) {
  // 偽のホストには通信の口が無いので、足す（相手は、ページの中の偽の fetch と WebSocket）
  const { ports } = await hostStandIn({ origin: host.origin, token: host.token() })
  const infra = await createRealInfra({ ...host, ...ports }, { language: () => (host.language().startsWith('ja') ? 'ja' : 'en') })
  await install(host).register(mogomogo(infra), mogomogoSettings(infra.language()))
}
