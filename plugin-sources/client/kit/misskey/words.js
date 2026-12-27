/**
 * Misskey の言葉。部品（parts.js・course.js）が、自分で出す文言（口の名前、窓のボタン、経過の時間）を、本家の訳語（locales/ja-JP.yml・en-US.yml）から写した。
 * 持つのは、宣言の言語と同じ、日本語と英語。作者の宣言の表示名は、ここには無い（要件が運ぶ）。ホストに、訳語を聞く口は、無い。
 * どちらの言語かは、文書の言語（html の lang。本家が、利用者の言語を入れている）で決める。日本語でなければ、英語。
 */

/**
 * @typedef {object} Words
 * @property {string} more 続きを読む口（本家の loadMore）
 * @property {string} retry 読めなかったときの、やり直す口（retry）
 * @property {string} failed 読めなかったときの文（somethingHappened）
 * @property {string} reload 読み直す口（reload）
 * @property {string} gotIt 誤りの窓を閉じる口（gotIt）
 * @property {string} ok 確かめの窓の、実行する口（ok）
 * @property {string} cancel 確かめの窓の、やめる口（cancel）
 * @property {string} waiting 待ちの印の、読み上げの名前（processing）
 * @property {string} done 済んだ印の、読み上げの名前
 * @property {string} tip ヒントの箱の題（tip）
 * @property {string} menu ヒントの箱の「…」の口の、読み上げの名前（menu。本家の口には、名前が無い）
 * @property {string} hideAllTips ヒントの箱の「…」のメニューの項目（hideAllTips）
 * @property {string} none 要約の、切ってあること（none）
 * @property {string} enabled 要約の、入れてあること（enabled）
 * @property {string} save 変えた入力を保存する口（save）
 * @property {string} on 入っているスイッチの吹き出し（itsOn）
 * @property {string} off 切れているスイッチの吹き出し（itsOff）
 * @property {(owner: string, what: string) => string} of ものの所の入力の、読み上げの名前（「〈ものの呼び名〉の〈入力の表示名〉」。本家に、共通の訳語は無い。日本語の「の」と、英語の of）
 * @property {string} justNow 経過の時間（_ago.justNow）
 * @property {string} future 先の時刻（_ago.future）
 * @property {Readonly<Record<'years' | 'months' | 'weeks' | 'days' | 'hours' | 'minutes' | 'seconds', (count: number) => string>>} ago 経過の時間（_ago.yearsAgo など）
 */

/** @type {Readonly<Record<'ja' | 'en', Words>>} */
export const WORDS = Object.freeze({
  ja: {
    more: 'もっと見る', retry: '再試行', failed: '問題が発生しました', reload: 'リロード', gotIt: 'わかった', ok: 'OK', cancel: 'キャンセル',
    waiting: '処理中', done: '完了', tip: 'ヒントとコツ', menu: 'メニュー', hideAllTips: '全ての「ヒントとコツ」を非表示', justNow: 'たった今', future: '未来',
    none: 'なし', enabled: '有効', save: '保存', on: 'オンになっています', off: 'オフになっています',
    of: (owner, what) => `${owner}の${what}`,
    ago: {
      years: (count) => `${count}年前`, months: (count) => `${count}ヶ月前`, weeks: (count) => `${count}週間前`, days: (count) => `${count}日前`,
      hours: (count) => `${count}時間前`, minutes: (count) => `${count}分前`, seconds: (count) => `${count}秒前`,
    },
  },
  en: {
    more: 'Load more', retry: 'Retry', failed: 'An error has occurred', reload: 'Refresh', gotIt: 'Got it!', ok: 'OK', cancel: 'Cancel',
    waiting: 'Processing...', done: 'Done', tip: 'Tips & Tricks', menu: 'Menu', hideAllTips: 'Hide all "Tips & Tricks"', justNow: 'Just now', future: 'Future',
    none: 'None', enabled: 'Enabled', save: 'Save', on: 'Enabled', off: 'Disabled',
    of: (owner, what) => `${what} of ${owner}`,
    ago: {
      years: (count) => `${count}y ago`, months: (count) => `${count}mo ago`, weeks: (count) => `${count}w ago`, days: (count) => `${count}d ago`,
      hours: (count) => `${count}h ago`, minutes: (count) => `${count}m ago`, seconds: (count) => `${count}s ago`,
    },
  },
})

/** @param {Element} element 部品の要素 @returns {Words} その文書の言語の言葉 */
export const wordsFor = (element) => (element.ownerDocument.documentElement.lang.toLowerCase().startsWith('ja') ? WORDS.ja : WORDS.en)

/**
 * 経過の時間の文。区切りと丸め方は、本家の MkTime と同じ（10 秒より手前は「たった今」。秒と分は切り捨て、時間から上は四捨五入）。
 * NOTE: shortcut: 先の時刻は、どれも「未来」（本家は、「3分後」の形）。先の時刻を出す宣言を通すときに、足す
 * @param {Words} words
 * @param {number} agoInSeconds いまから、どれだけ前か（秒。先の時刻は、負）
 * @returns {string}
 */
export function elapsed(words, agoInSeconds) {
  const { ago } = words
  if (agoInSeconds >= 31_536_000) return ago.years(Math.round(agoInSeconds / 31_536_000))
  if (agoInSeconds >= 2_592_000) return ago.months(Math.round(agoInSeconds / 2_592_000))
  if (agoInSeconds >= 604_800) return ago.weeks(Math.round(agoInSeconds / 604_800))
  if (agoInSeconds >= 86_400) return ago.days(Math.round(agoInSeconds / 86_400))
  if (agoInSeconds >= 3_600) return ago.hours(Math.round(agoInSeconds / 3_600))
  if (agoInSeconds >= 60) return ago.minutes(Math.trunc(agoInSeconds / 60))
  if (agoInSeconds >= 10) return ago.seconds(Math.trunc(agoInSeconds % 60))
  return agoInSeconds >= -3 ? words.justNow : words.future
}