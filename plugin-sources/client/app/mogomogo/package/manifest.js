/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * モゴモゴの入れ物（manifest と訳語）に載せる、絵・画面の側の宣言・実績・設定の欄の文・名前。データだけ。入れ物の組み立て（build.mjs）が読む。画面の束には入らない
 */

import { PAGE_PATH, PLUGIN_ICON } from '../placement.js'

/** プラグインの絵（manifest の icon） */
export const ICON = PLUGIN_ICON
/** 画面の側の宣言（manifest の client のうち、束の場所のほか） */
export const CLIENT = {
  // ログイン中は画面を開いた後、未ログインはページを開いた時に読む。ナビとウィジェットは、読む前に、許されている人にだけ出す（ウィジェットは聞ける人だけ = app.js の broadcasters を読む条件）
  load: { signedIn: 'shown', signedOut: 'opened' },
  pages: [{ path: PAGE_PATH, navigation: { before: 'games', policies: ['canMogomogo', 'canListenMogomogo'] } }],
  widgets: [{ name: 'broadcasters', titles: ['widget.broadcasters'], page: PAGE_PATH, policies: ['canListenMogomogo'] }],
  // 配信できる人にだけ（窓は、自分のモゴモゴの区画）
  timelineButton: { policies: ['canMogomogo'] },
  /** ホストの口とブラウザーの機能（サーバーの CLIENT_USES の名前）。実際に使うものだけ */
  uses: [
    'page',
    'navigation',
    'widget',
    'timelineButton',
    'persistent',
    'place:avatar',
    'place:user.header',
    'place:user.popup',
    'place:admin.user',
    'api',
    'stream',
    'policies',
    'deviceStore',
    'userSettings',
    'onLeave',
    'notifications',
    'microphone',
    'webrtc',
    'audioPlayback',
  ],
  /** プラグインの口（mogomogo/…）のほかに呼ぶ、本体の口 */
  coreApi: ['i/plugin-settings/update'],
}
/** 実績（manifest の achievements）。色は #rrggbb */
export const ACHIEVEMENTS = [
  { name: 'mogomogo1', image: '/fluent-emoji/1f399.png', background: ['#ffa8fc', '#90e0ff'], frame: 'bronze' },
  { name: 'prickEars1', image: '/fluent-emoji/1f430.png', background: ['#ffa8fc', '#90e0ff'], frame: 'bronze' },
  { name: 'mogomogoListeners5', image: '/fluent-emoji/1f442.png', background: ['#ffe486', '#ffa8fc'], frame: 'silver' },
]
/** 管理画面の設定の欄の見出しと説明。鍵は、サーバー側の宣言の config の道筋 */
export const CONFIG = {
  ja: {
    cloudflareRealtime: {
      title: 'Cloudflare Realtime',
      description:
        '音声を中継するサービスです。Cloudflare のダッシュボードの「Realtime」→「Serverless SFU」でアプリを作成して、App ID と App Token を設定します。',
    },
    'cloudflareRealtime.appId': { title: 'App ID' },
    'cloudflareRealtime.appToken': { title: 'App Token' },
    'cloudflareRealtime.baseUrl': { title: 'API の URL', description: '通常は変更する必要はありません。' },
    iceServers: {
      title: 'ICE サーバー',
      description:
        'ブラウザーに渡す STUN/TURN サーバーの一覧です。ここに書いた値は、モゴモゴを使う人のブラウザーに送られます。TURN のパスワード（credential）は値を書かず、サーバーの環境変数を {"env": ' +
          '"HONIPLUG_PLUGIN_MOGOMOGO__TURN_PASSWORD"} の形で指定します。',
    },
    audio: { title: '音声' },
    'audio.maxBitrate': { title: '最大ビットレート（bps）', description: '32000〜510000 の範囲で指定します。範囲の外の値は、近い方の端の値になります。' },
  },
  en: {
    cloudflareRealtime: {
      title: 'Cloudflare Realtime',
      description:
        'The WebRTC server (SFU) that relays the audio. Create an SFU app at Cloudflare dashboard > Realtime > Serverless SFU and set its App ID and App ' +
          'Token.',
    },
    'cloudflareRealtime.appId': { title: 'App ID' },
    'cloudflareRealtime.appToken': { title: 'App Token' },
    'cloudflareRealtime.baseUrl': { title: 'API URL', description: 'You usually do not need to change this.' },
    iceServers: {
      title: 'ICE servers',
      description:
        'STUN/TURN servers passed to browsers. The values written here are sent to the browsers of the people who use mogomogo. Do not write the TURN ' +
          'password (credential) itself: name an environment variable of the server, as {"env": "HONIPLUG_PLUGIN_MOGOMOGO__TURN_PASSWORD"}.',
    },
    audio: { title: 'Audio' },
    'audio.maxBitrate': { title: 'Max bitrate (bps)', description: 'From 32000 to 510000. A value outside the range is treated as the nearest end.' },
  },
}
/** 管理画面・ロールの画面・モデログ・実績が引く名前 */
export const MANIFEST_NAMES = {
  ja: {
    policies: {
      canMogomogo: 'モゴモゴを許可',
      canListenMogomogo: '聞き耳を許可',
    },
    moderationLogTypes: {
      stopMogomogo: 'モゴモゴを止める',
    },
    permissions: {
      'read:plugin:mogomogo': 'モゴモゴを見る',
      'write:plugin:mogomogo': 'モゴモゴしたり、聞き耳を立てたりする',
      'write:admin:plugin:mogomogo': 'ほかの人のモゴモゴを止める',
    },
    achievements: {
      mogomogo1: {
        title: 'はじめてのモゴモゴ',
        description: '初めてモゴモゴした',
        flavor: 'なにか聞こえる…？',
      },
      prickEars1: {
        title: '耳初め',
        description: '初めて聞き耳を立てた',
        flavor: '壁に耳あり',
      },
      mogomogoListeners5: {
        title: 'ひそひそ話のはずが',
        description: '一度に5人に聞き耳を立てられた',
      },
    },
  },
  en: {
    policies: {
      canMogomogo: 'Allow mogomogo',
      canListenMogomogo: 'Allow eavesdropping',
    },
    moderationLogTypes: {
      stopMogomogo: 'Stop mogomogo',
    },
    permissions: {
      'read:plugin:mogomogo': 'View mogomogo',
      'write:plugin:mogomogo': 'Mogomogo and eavesdrop',
      'write:admin:plugin:mogomogo': 'Stop other people\'s mogomogos',
    },
    achievements: {
      mogomogo1: {
        title: 'My first mogomogo',
        description: 'Mogomogo-ed for the first time',
        flavor: 'Can you hear something...?',
      },
      prickEars1: {
        title: 'All ears',
        description: 'Pricked up your ears for the first time',
        flavor: 'The walls have ears.',
      },
      mogomogoListeners5: {
        title: 'Not so secret after all',
        description: 'Five people pricked up their ears to your mogomogo at once',
      },
    },
  },
}
/** ウィジェットの名前（manifest の client.widgets の titles の鍵）の文は、画面の状態の表示名のまま */
export const namesOf = (/** @type {{ mogomogoingUsers: string }} */ text) => ({ 'widget.broadcasters': text.mogomogoingUsers })
