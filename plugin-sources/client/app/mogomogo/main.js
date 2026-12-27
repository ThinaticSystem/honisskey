/**
 * mogomogo の入口。アプリ（宣言）とインフラ層と、組み込むアダプターを組み立てる。
 * 入口 globalThis.interactiveUi があれば、ホストのアダプターを使う。無ければ、組み込んだもののうち、その実行環境で使えるものが動く
 * （ブラウザーでは dom と、登録先があれば webmcp。Node では cli）。
 * NOTE: インフラ層は、まだ、偽物（infra.js）。組み込みの画面には身元が無いので、単一の HTML をホストなしで開くと、どの状態も読めない（「読めません」が出るだけ）。
 * Misskey のホストに載せる入口は、test-browser/page/pluginsHosted.js（偽のインフラ層に、ホストの利用者と言語を渡す）
 */
import { start } from '../../core/index.js'
import { dom } from '../../adapter/dom.js'
import { webmcp } from '../../adapter/webmcp.js'
import { processCli } from '../../adapter/cli-process.js'
import { mogomogo, mogomogoSettings } from './app.js'
import { createInfra } from './infra.js'

const infra = createInfra()
// NOTE: 束ねたスクリプトの最上位では待てない。mount の失敗は、未捕捉の拒否として実行環境が伝える
void start(mogomogo(infra), mogomogoSettings(infra.language()), { embedded: [dom(), webmcp(), processCli()] })
