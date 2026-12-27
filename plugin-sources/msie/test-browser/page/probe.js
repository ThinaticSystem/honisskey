/**
 * テスト用のページ: 試し用のアプリ（adapter/probe.fixture.js）を、そのまま描く。
 * job と csv に無い操作と状態が、アダプターを編集せずに入力部品として現れることを確かめるために使う。
 */
import { probe } from '../../adapter/probe.fixture.js'
import { start } from './observe.js'

// スクリプトは head にあるので、mount を呼ぶ時点では body がまだ無い。それでも描けることを確かめるための記録
globalThis.bodyExistedAtStart = document.body !== null
globalThis.started = start(probe())
