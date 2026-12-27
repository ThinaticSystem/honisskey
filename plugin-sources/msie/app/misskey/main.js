/**
 * misskey の入口。アプリ（関係を付けた組み立て関数）とインフラ層と、組み込むアダプターを組み立てる。
 * 入口 globalThis.msie があれば、ホストのアダプターを使う。無ければ、組み込んだもののうち、その実行環境で使えるものが動く
 * （ブラウザーでは dom と、登録先があれば webmcp。Node では cli）。
 * build.js が、これを単一の HTML（dist/）へ束ねる。束ねなくても `node` でそのまま実行できる。
 */
import { start } from '../../core/index.js'
import { dom } from '../../adapter/dom.js'
import { webmcp } from '../../adapter/webmcp.js'
import { processCli } from '../../adapter/cli-process.js'
import { misskeySettings } from './app.js'
import { misskeyArranged } from './relations.js'
import { createInfra } from './infra.js'

// 接続設定の保存先は、インフラ層が実行環境から決める（ブラウザーは localStorage、Node は設定ファイル）
// NOTE: 束ねたスクリプトの最上位では待てない。mount の失敗は、未捕捉の拒否として実行環境が伝える
void start(misskeyArranged(createInfra()), misskeySettings, { embedded: [dom(), webmcp(), processCli()] })
