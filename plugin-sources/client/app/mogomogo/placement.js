/**
 * モゴモゴを、Misskey のどこに出すか。宣言（app.js）は、置き場所を知らない
 */
import { TEXTS } from './texts.js'

/** @typedef {import('./texts.js').Language} Language */

/** ページの経路 */
export const PAGE_PATH = '/mogomogo'
/** プラグインの絵（ページ・ウィジェット・管理画面の一覧）。本家の書体のクラス名 */
export const PLUGIN_ICON = 'ti ti-microphone'

/** 本家の画面が利用者を出したら呼ぶ操作（利用者のページの頭・小窓・管理のページ。どれも、開くたびに呼ぶ） */
const SEEN = Object.freeze({ operation: 'lookUp', input: 'user', state: 'lookedUp' })

/**
 * アダプター宛ての設定。名前と絵は、第三者（ほかの利用者）が決めたもの。
 * Misskey のプラグインとして載るときは、宣言を、新しい経路のページに出し、ナビゲーションに、そのページへの項目を足す。
 * 項目は、モゴモゴ出来るか、聞ける利用者にだけ、出す（始める操作か、聞く操作が、許されている）。
 * 項目に、印（点）は、付けない（続いていることは、どのページにも残る面が見せる）。絵は、本家の書体の名前。
 * 配信中の自分のモゴモゴと、聞いている相手は、どのページにも残る面に出す（置く操作は、止める・聞くのをやめる・音量。ページには、出さない）。
 * モゴモゴ中の利用者（自分と、モゴモゴ中の人）の、本家の画面のアバターには、印を出す（印の絵は、その項目に付けた、Misskey の語彙の avatarMark）。
 * 本家の画面の、利用者のページの頭と、利用者の小窓には、その利用者を聞く・聞くのをやめる口を出す（モゴモゴ中の人だけ。短い名前は「KT」「kt」）。
 * 自分のページの頭には、モゴモゴのページへのリンクを出す（自分のモゴモゴを読める人 = ロールの決まりで、使える人だけ）。
 * 本家の画面の、管理の利用者のページ（「モデレーション」の、凍結のスイッチの下）には、その利用者のモゴモゴを止める口を出す（モゴモゴ中の人だけ）。
 * その 3 つの所が利用者を出したら調べる操作を呼ぶ（seen。ミュートしている人は一覧に出ないので、モゴモゴ中かはここで分かる）。
 * 入力の機器が使えなくなったら、確かめの窓で問う（notification.question）
 * モゴモゴ中の人は、ウィジェットにもする（題は、状態の表示名。題の帯の右に、ページへのリンク）。聞けない人には、出ない（その状態を、読めない）
 * 自分のモゴモゴの区画（ページの「モゴモゴオプション」）は、タイムラインの見出しのボタンの窓にも出す
 * 通知の設定は、設定の面（settings）に出す（置き場所は「設定 → HoniPlug」）
 * 配信中か聞き耳中は、端末の通知を 1 件出し続ける（notification.status。ボタンは、止めると、聞き耳を全部畳む）
 * 終わりの知らせは、画面の中の知らせ（notification.toast。画面を見ていなくても、端末の通知にはしない）にする。
 * 配信中のお知らせは、知らせ（notification.alert）にする。始める前に、わけの文を添えて、通知の許可を求める（求めるのは、リマインドが入か、常時表示の通知に対応する端末）
 * @param {Language} language ページの題と、項目の名前の言語
 */
export const mogomogoSettings = (language) =>
  Object.freeze({
    webmcp: { untrusted: ['broadcasters', 'moderatable'] },
    misskeyPlugin: {
      page: { path: PAGE_PATH, title: TEXTS[language].mogomogo, icon: PLUGIN_ICON },
      navigation: { operations: ['start', 'prickEars'] },
      persistent: {
        title: TEXTS[language].mogomogo,
        states: ['onAir', 'listening'],
        operations: ['stop', 'resumePlayback', 'setEarsVolume', 'foldEars'],
        only: ['resumePlayback'],
      },
      avatarMark: { broadcast: 'listed', broadcasters: 'live', lookedUp: 'live' },
      userActions: { operations: ['prickEars', 'foldEars'], page: 'broadcast', seen: SEEN },
      adminUserActions: { operations: ['stopAsModerator'], seen: SEEN, only: ['moderatable'] },
      widget: { state: 'broadcasters', icon: PLUGIN_ICON },
      timelineButton: { state: 'broadcast' },
      settings: ['reminder', 'statusNotification'],
      notification: {
        status: { state: 'statusNotice', operations: ['stop', 'foldAllEars'] },
        alert: { state: 'reminderNotice' },
        toast: { state: 'endedNotice' },
        question: { state: 'inputLost', accept: 'switchToDefaultDevice', decline: 'stop' },
        ask: { operations: ['start'], reason: TEXTS[language].pleaseAllowNotification, when: { reminder: 'enabled', statusNotification: 'id' } },
      },
    },
  })
