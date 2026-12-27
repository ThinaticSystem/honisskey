/**
 * 元（honisskey の feature/mogomogo）の、作者の操作感プレビューを、実際のヘッドレス Chromium（幅 390 と 1280、マウスとキーボード）で動かして、歩（walk.fixture.js）を流し、
 * 取ってある控え（木の直下の plugin-mogomogo/preview/record.json）と見比べる。こちらのページとの比べは、plugin.page.test.js が、その控えを相手にして、する。
 * 環境変数 MOGOMOGO_PREVIEW_FILES に、プレビューの組み立ての出力（tools/mogomogo-preview/build.sh の OUTPUT）を渡したときだけ流す（無ければ skip）。
 * 出力は、テストの中だけの 127.0.0.1 の一時のサーバーで配る。ほかへは、通信しない（プレビューが外から読む絵の書体は、同じ版の写しが、出力の隣に在れば、それを返す。無ければ、止める）。
 * 流し方: `XDG_CONFIG_HOME=$(mktemp -d) MOGOMOGO_PREVIEW_FILES=<出力> node --test app/mogomogo/preview.test.js`（3 分ほど。一覧の読み直しを、2 回、60 秒まで待つ）
 * 既定では、控えを書かない。取り直すのは、MOGOMOGO_PREVIEW_WRITE=1 を付けたときだけ（record.json と、場面の画像を、書き直す）。
 * 控えに入るのは、プレビューを動かして取ったものだけ（手で書き足さない）。プレビューの切り替えでは起こせない場面の起こし方は、preview.fixture.js の頭と、控えの「取り方」に書く
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openUrl } from '../../test-browser/harness.js'
import { PREVIEW_DIRECTORY, PREVIEW_FILES, PREVIEW_RECORD, readPreviewRecord, walkPreview } from './preview.fixture.js'

const WRITING = process.env.MOGOMOGO_PREVIEW_WRITE === '1'
const SKIP = PREVIEW_FILES === null ? 'MOGOMOGO_PREVIEW_FILES に、プレビューの組み立ての出力を渡したときだけ流す' : false

describe('元の、作者の操作感プレビューを動かして取った控え', { skip: SKIP }, () => {
  test('控え（plugin-mogomogo/preview/record.json）と同じ。MOGOMOGO_PREVIEW_WRITE=1 のときは、見比べずに、控えと画像を取り直す', { timeout: 600_000 }, async (t) => {
    if (PREVIEW_FILES === null) throw new Error('MOGOMOGO_PREVIEW_FILES が要ります')
    const walked = await walkPreview(t, openUrl, { shots: WRITING })
    if (!WRITING) {
      const record = readPreviewRecord()
      assert.deepEqual(walked.widths, record.widths)
      assert.equal(readFileSync(join(PREVIEW_FILES, 'SOURCE_COMMIT'), 'utf8').trim(), record['元'].commit, '控えを取ったコミットの出力')
      return
    }
    /** @type {import('./preview.fixture.js').PreviewRecord} */
    const record = {
      元: {
        repository: 'ThinaticSystem/honisskey',
        branch: 'feature/mogomogo',
        commit: readFileSync(join(PREVIEW_FILES, 'SOURCE_COMMIT'), 'utf8').trim(),
        preview: 'packages/frontend/mogomogo-preview（pnpm --filter frontend build:mogomogo-preview）',
        builtWithNode: readFileSync(join(PREVIEW_FILES, 'BUILT_WITH_NODE'), 'utf8').trim(),
      },
      取り方: {
        取った日: new Date().toISOString().slice(0, 10),
        Chromium: walked.chromium,
        道具: `app/mogomogo/preview.test.js（本体の木 ${execFileSync('git', ['-C', import.meta.dirname, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim()} の次のコミット）`,
        幅: '390 と 1280（高さ 844）。ヘッドレス。マウスとキーボード',
        場面の起こし方: [
          'だれかが始める・止める、自分を聞いている人数: プレビューの「デモ操作」のタブの口を押した',
          '知らせの許し: ブラウザーの側で、先に許した（プレビューは、始めるときに、本物の Notification.requestPermission() を呼ぶ。許しを決めないと、ヘッドレスでは、始まらない）',
          'マイクが許可されない: プレビューに、切り替えは無い。プレビューが置いた getUserMedia を、NotAllowedError で断る関数に、歩のあいだだけ、差し替えた',
          'サーバーで無効: プレビューに、切り替えは無い。配るときに、出力の 1 か所（偽のバックエンドの mogomogo/config の enabled: true）を false に差し替えた',
          '聞くだけ・使えない（ロールの決まり）: プレビューに、切り替えは無い。配るときに、偽の利用者（shims/i.ts の $i）に、policies.mogomogoAvailability（listenOnly・unavailable）を足した',
        ],
        動かすために足したもの: [
          'このコミット（プレビューが在る最後のもの）の出力は、そのままでは、動かない。配るときに、出力の 2 か所を足した（ページ・部品のソースには、触っていない。app/mogomogo/preview.fixture.js の substitutions）',
          '組み立ての定数 _DEV_ を false に（プレビューの vite.config.ts が、定義していない。起動のときに「_DEV_ is not defined」で止まる）',
          '偽の利用者（shims/i.ts の $i）に、ロールの決まり policies.mogomogoAvailability を足した（ふつうの場面では available。無いと、ページが canMogomogo を読む所で TypeError になる）',
        ],
        絵の書体: walked.icons ? 'プレビューが外（cdn.jsdelivr.net の @tabler/icons-webfont@3.35.0）から読む書体は、同じ URL から取った写しを、テストの中で返した' : '外（cdn.jsdelivr.net）から読む書体は、止めた（画像に、書体の絵は出ていない）',
        止めた要求: walked.blocked,
        ページの誤り: `だれも受けなかった拒否が ${walked.unknownEndpoints} 個（2 つの幅の合計）。どれも、ページが、始めたとき・聞いたときに送る実績（i/claim-achievement）を、プレビューの偽のバックエンドが、知らない名前として断ったもの（NO_SUCH_ENDPOINT）。画面には、出ない。ほかの誤りは、無い`,
        取れなかったもの: [
          'モノラルの機器で配信中の注記（channelModeMonoInputNote）: プレビューの偽の機器は、どれも 2 チャンネル',
          '前に選んだ機器が無いときの知らせ（deviceUnavailable）: プレビューの保存場所は、ページを開いているあいだだけ',
          '聞こうとした相手が、もう止めていたときの誤り: 起こす切り替えが無い',
          '流れてくる更新で、すぐ一覧が変わる様子: プレビューのページは、流れてくる更新に繋がない（一覧は、60 秒ごとの読み直しで変わる）',
        ],
      },
      widths: walked.widths,
    }
    mkdirSync(PREVIEW_DIRECTORY, { recursive: true })
    writeFileSync(PREVIEW_RECORD, `${JSON.stringify(record, null, 2)}\n`)
  })
})