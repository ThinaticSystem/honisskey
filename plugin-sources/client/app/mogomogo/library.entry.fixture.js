/**
 * モゴモゴを、ライブラリを束に入れずに配る形の入口（試験の相手。package/entry.js と同じ書き方で、端だけが偽物 = world.fixture.js）
 */
import { install } from '../../host/misskey.js'
import { mogomogo } from './app.js'
import { mogomogoSettings } from './placement.js'
import { connectToFakes } from './world.fixture.js'

/** @param {import('../../adapter/misskey.contract.js').MisskeyHost} host このプラグインのホストの口 */
export async function launch(host) {
  const { infra } = await connectToFakes(host, { language: () => (host.language().startsWith('ja') ? 'ja' : 'en') })
  await install(host).register(mogomogo(infra), mogomogoSettings(infra.language()))
}
