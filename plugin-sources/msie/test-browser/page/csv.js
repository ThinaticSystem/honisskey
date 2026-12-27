/**
 * テスト用のページ: csv の宣言。インフラ層を持たない。
 */
import { csv } from '../../app/csv/app.js'
import { start } from './observe.js'

globalThis.started = start(csv(undefined))
