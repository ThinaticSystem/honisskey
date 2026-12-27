/**
 * モゴモゴのインフラ層。
 * NOTE: shortcut: 本物（honisskey の mogomogo の API と、音を運ぶライブラリ mogomogo/client）へ繋ぐ実装は、まだ無い。いまは、どの実行環境でも、偽のインフラ層を返す。
 *   手元の本物の Misskey（2026.9.0）には、モゴモゴの API が無い。本物の honisskey と mogomogo のサーバーを立てる回に、ポート（port.js）の実装を、ここに足す
 */
import { createFakeInfra } from './infra.fake.js'

/** @typedef {import('./port.js').MogomogoInfra} MogomogoInfra */

/** @returns {MogomogoInfra} 偽のインフラ層（表示名は、日本語） */
export const createInfra = () => createFakeInfra()
