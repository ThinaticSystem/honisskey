/**
 * 束の入口（`client/index.js`）。今の入口（test-browser/page/pluginsHostedReal.js の launchMogomogo）と同じ宣言と本物の通信を組み立てて、
 * このプラグインのホストの口で据えた入口へ登録する。core の start と globalThis.interactiveUi は使わない（次の起こし方と混ざらない）。
 * 通話のライブラリ mogomogo/client は束に入れて、本物のインフラ層へ渡す。
 * install などの画面のライブラリの名前は、束に入れない: ホストが置く globalThis.interactiveUiLibrary から読む（画面の木の tools/plugin-library/）。
 */
import { MutteringSession, TappingSession, isAudioInputPermitted, isVolumeAdjustable, listAudioInputDevices } from '../mogomogo/client/index.ts'
import { mogomogo, mogomogoSettings } from '../app/mogomogo/app.js'
import { createRealInfra } from '../app/mogomogo/real/session.js'
import { install } from '../host/misskey.js'

/**
 * @param {Parameters<typeof createRealInfra>[0] & Parameters<typeof install>[0]} host このプラグインのホストの口
 * @returns {Promise<void>} モゴモゴが、ホストの差し込み口へ登録されると解決する
 */
export async function launch(host) {
  // 束の中の文は ja と en だけ（ホストの言語は、本家の lang。`ja-JP` の形）
  const infra = await createRealInfra(host, {
    language: () => (host.language().startsWith('ja') ? 'ja' : 'en'),
    client: { MutteringSession, TappingSession, isAudioInputPermitted, isVolumeAdjustable, listAudioInputDevices },
  })
  await install(host).register(mogomogo(infra), mogomogoSettings(infra.language()))
}
