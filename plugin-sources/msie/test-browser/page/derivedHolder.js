/**
 * テスト用のページ: adapter/arranged.fixture.js の小さな定義 derivedHolder（ものを含む一覧が、元の一覧に付いている。ものの操作は「選ぶ」）。
 */
import { derivedHolder } from '../../adapter/arranged.fixture.js'
import { start } from './observe.js'

globalThis.started = start(derivedHolder(undefined))
