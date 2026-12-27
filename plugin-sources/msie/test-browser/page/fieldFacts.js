/**
 * テスト用のページ: adapter/field.fixture.js の小さな定義 fieldFacts（入力の説明・文字の長さと形・既定の値と、時刻の値）。
 * スキーマを書くライブラリは、pageOptions.library（省くと zod）。
 * 読み直す（reload）は、testControl.release を呼ぶまで終わらない（実行の途中の様子を確かめるため）。
 */
import { fieldFacts } from '../../adapter/field.fixture.js'
import { start } from './observe.js'

/** @type {(() => void)[]} 終わるのを待っている、読み直しの実行 */
const waiting = []
const definition = fieldFacts({
  library: globalThis.pageOptions.library ?? 'zod',
  gate: () => new Promise((resolve) => { waiting.push(() => { resolve() }) }),
})

globalThis.testControl = {
  /** 待っている読み直しを、すべて終わらせる */
  release: () => { for (const finish of waiting.splice(0)) finish() },
}
globalThis.started = start(definition)
