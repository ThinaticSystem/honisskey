/**
 * テスト用のページ: adapter/arranged.fixture.js の小さな定義 chain（前提の連なり。公開は審査が、審査は下書きが済むまで使えない）。
 */
import { chain } from '../../adapter/arranged.fixture.js'
import { start } from './observe.js'

globalThis.started = start(chain(undefined))
