/**
 * テスト用のページ: adapter/condition.fixture.js の小さな定義 cabinet（ファイルとフォルダーと、条件の付いた、ものを指す操作）。
 */
import { cabinet } from '../../adapter/condition.fixture.js'
import { start } from './observe.js'

globalThis.started = start(cabinet(undefined))
