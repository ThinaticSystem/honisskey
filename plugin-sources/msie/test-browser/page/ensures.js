/**
 * テスト用のページ: adapter/ensures.fixture.js の小さな定義 library（済むと成り立つこと・確かめ・重みを書いた操作と、種類ごとに形の違う知らせ）。
 * pageOptions.listed が偽なら、本の一覧の項目が、貸し出し中かを持たない。pageOptions.discardable が偽なら、捨てる操作が無い。
 * 外の世界は、globalThis.world に置く（テストが、呼ばれた記録を読む）。
 */
import { library, worldOf } from '../../adapter/ensures.fixture.js'
import { start } from './observe.js'

const { listed = true, discardable = true } = globalThis.pageOptions

globalThis.world = worldOf()
globalThis.started = start(library(globalThis.world, { listed, discardable }))
