/**
 * アダプターと、見た目の部品（kit/misskey）のあいだの約束: 面の要素に付ける属性と、部品が差し出すポートの形。
 * 組み立てるのは host/misskey.js（registration.js の Assembly）。このファイルは、ほかのどのファイルも読み込まない
 */

/** 窓を出している間、部品が自分の要素に付ける属性。面を外す側（course-watch.js）が、窓の済むのを待つ */
export const WINDOW_OPEN = 'data-window-open'
/** 置く先の要素が消えた後も面を生かしている間、アダプターが、面を入れる要素に付ける属性（kept-surface.js・user-surface.js） */
export const SURFACE_KEPT = 'data-surface-kept'
/** 本家が外して取っておく面を、見えない所へ移している間、アダプターが、面を入れる要素に付ける属性（kept-surface.js） */
export const SURFACE_AWAY = 'data-surface-away'

/**
 * @typedef {{ readonly extensions?: import('msie/core/app.js').Extensions }} Marked 項目に付いた、レンダラーの語彙の印（語彙の名前 → 鍵 → 値）。アダプターは、中身を読まない
 * @typedef {{ site: string, path: string, title: string, icon?: string, hint: string }} PageLink
 *   ページへのリンク。site は、置き場所の名前。hint は、説明（吹き出し）
 * @typedef {{ tag: string, group: string, title: string, body: string, icon?: string, url?: string }} Notice
 *   知らせ 1 つ。tag は、同じ知らせを置き換える印。group は、持ち主（同じ持ち主の、出し続ける通知が出ていれば、それを鳴らす）。url は、通知の本文が押されたときの行き先
 * @typedef {{ title: string, body: string, icon?: string, url?: string, actions: readonly { action: string, title: string }[] }} Pinned 出し続ける通知の、いまの中身
 * @typedef {{ set: (content: Pinned | null) => void }} PinnedHandle set は、中身を置き換える（null なら消す）
 * @typedef {{ title: string, body: string, ok: string, cancel: string, answered: (agreed: boolean) => void }} Question 問いの窓の中身。ok と cancel は、口の名前
 * @typedef {object} Notifier 知らせと許可を扱うポート
 * @property {(notice: Notice) => void} alert いま知らせる
 * @property {(text: string, spoken?: string) => void} tell 画面の中だけで知らせる（トーストと、読み上げ。端末の通知にはしない）。spoken は、読み上げる文が出す文と違う時の、その文
 * @property {(question: Question) => { close: () => void }} question
 *   画面の外で起きたことについて問う確かめの窓を開く（本家の os.confirm の type: 'warning'。題は読み上げにも伝える）。実行する口か、やめる口（Esc と窓の外の押下も）で、1 回だけ answered を呼ぶ。
 *   close は、答えを返さずに閉じる（問いが、要らなくなった）
 * @property {(message: string) => void} fail 誤りの窓を出す（本家の os.alert の type: 'error'。画面の外（問いや通知のボタン）で始めた操作が、失敗した時）
 * @property {() => boolean} askable 通知の許可を、これから求められるか（通知が在り、まだ答えていない）
 * @property {(reason: string) => Promise<void>} ask
 *   許可を求める（askable でなければ、何もしない）。利用者の操作の中で、ほかの待ちより前に呼ぶ。答えまで、わけの文の窓を出す。断られても、失敗しても、解決する
 * @property {(group: string, name: string, act: (action: string) => void) => PinnedHandle} pin
 *   出し続ける通知の口を 1 つ用意する。group は持ち主、name は、ほかの口と分ける名前。ボタンが押されたら、act に、そのボタンの action を渡す
 */
