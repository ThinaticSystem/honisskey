/**
 * モゴモゴ（偽のインフラ層。app/mogomogo/infra.fake.js）を、ライブラリを束に入れずに配る形の入口（試験の相手）。本物のインフラ層の版は library.entry.real.fixture.js
 */
import { install } from '../../host/misskey.js'
import { mogomogo, mogomogoSettings } from './app.js'
import { createFakeInfra } from './infra.fake.js'

/** @param {import('../../adapter/misskey.contract.js').MisskeyHost} host このプラグインのホストの口 */
export async function launch(host) {
  const infra = createFakeInfra({
    language: () => (host.language().startsWith('ja') ? 'ja' : 'en'),
    ...(host.storage === undefined ? {} : { storage: host.storage }),
    origin: host.origin,
  })
  await install(host).register(mogomogo(infra), mogomogoSettings(infra.language()))
}
