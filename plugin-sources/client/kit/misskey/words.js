/**
 * Misskey の言葉。部品が、自分で出す文言（口の名前、窓のボタン）を、本家の訳語（locales/ja-JP.yml・en-US.yml）から写した。
 * 持つのは、宣言の言語と同じ、日本語と英語。作者の宣言の表示名は、ここには無い（要件が運ぶ）。ホストに、訳語を聞く口は、無い。
 * どちらの言語かは、文書の言語（html の lang。本家が、利用者の言語を入れている）で決める。日本語でなければ、英語。
 */

/**
 * @typedef {object} Words
 * @property {string} retry 読めなかったときの、やり直す口（retry）
 * @property {string} failed 読めなかったときの文（somethingHappened）
 * @property {string} reload 読み直す口（reload）
 * @property {string} gotIt ヒントを閉じる口（gotIt）
 * @property {string} cancel 混んでいる断りの窓の、やめる口（cancel）
 * @property {string} tip ヒントの箱の題（tip）
 * @property {string} menu ヒントの箱の「…」の口の、読み上げの名前（menu。本家の口には、名前が無い）
 * @property {string} hideAllTips ヒントの箱の「…」のメニューの項目（hideAllTips）
 * @property {string} none 要約の、切ってあること（none）
 * @property {string} enabled 要約の、入れてあること（enabled）
 * @property {string} save 変えた入力を保存する口（save）
 * @property {string} on 入っているスイッチの吹き出し（itsOn）
 * @property {string} off 切れているスイッチの吹き出し（itsOff）
 * @property {(owner: string, what: string) => string} of ものの所の入力の、読み上げの名前（「〈ものの呼び名〉の〈入力の表示名〉」。本家に、共通の訳語は無い。日本語の「の」と、英語の of）
 */

/** @type {Readonly<Record<'ja' | 'en', Words>>} */
const WORDS = Object.freeze({
  ja: {
    retry: '再試行',
    failed: '問題が発生しました',
    reload: 'リロード',
    gotIt: 'わかった',
    cancel: 'キャンセル',
    tip: 'ヒントとコツ',
    menu: 'メニュー',
    hideAllTips: '全ての「ヒントとコツ」を非表示',
    none: 'なし',
    enabled: '有効',
    save: '保存',
    on: 'オンになっています',
    off: 'オフになっています',
    of: (owner, what) => `${owner}の${what}`,
  },
  en: {
    retry: 'Retry',
    failed: 'An error has occurred',
    reload: 'Refresh',
    gotIt: 'Got it!',
    cancel: 'Cancel',
    tip: 'Tips & Tricks',
    menu: 'Menu',
    hideAllTips: 'Hide all "Tips & Tricks"',
    none: 'None',
    enabled: 'Enabled',
    save: 'Save',
    on: 'Enabled',
    off: 'Disabled',
    of: (owner, what) => `${what} of ${owner}`,
  },
})

/** @param {Element} element 部品の要素 @returns {Words} その文書の言語の言葉 */
export const wordsFor = (element) => (element.ownerDocument.documentElement.lang.toLowerCase().startsWith('ja') ? WORDS.ja : WORDS.en)
