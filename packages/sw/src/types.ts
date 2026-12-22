/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';

export type SwMessageOrderType = 'post' | 'push';

export type SwMessage = {
	type: 'order';
	order: SwMessageOrderType;
	loginId?: string;
	url: string;
	[x: string]: unknown;
};

// Defined also @/core/PushNotificationService.ts#L12
type PushNotificationDataSourceMap = {
	notification: Misskey.entities.Notification;
	unreadAntennaNote: {
		antenna: { id: string; name: string };
		note: Misskey.entities.Note;
	};
	readAllNotifications: undefined;
	newChatMessage: Misskey.entities.ChatMessage;
};

export type PushNotificationData<K extends keyof PushNotificationDataSourceMap> = {
	type: K;
	body: PushNotificationDataSourceMap[K];
	userId: string;
	dateTime: number;
};

export type PushNotificationDataMap = {
	[K in keyof PushNotificationDataSourceMap]: PushNotificationData<K>;
};

/** Notifications that a page shows by itself, not pushed by the server */
export type LocalNotificationData = {
	/** モゴモゴ中のお知らせ（停止ボタンを出せないブラウザ用） */
	type: 'mogomogoReminder';
	userId: string;
} | {
	/** モゴモゴ中・聞き耳中の常時表示。タブごとに1件 */
	type: 'mogomogoStatus';
	userId: string;
	/** 表示したタブ */
	tabId: string;
	/** タブが応えないとき（閉じた・落ちた）に API で止めるため */
	/** モゴモゴのセッションID（mogomogo/stop に渡す） */
	sessionId: string | null;
	/** 聞いているセッションのID（mogomogo-listen/stop に渡す） */
	listenSessionIds: string[];
};

/** モゴモゴの常時表示の tag。既読にしても消さない */
export const MOGOMOGO_STATUS_TAG_PREFIX = 'mogomogo-status:';

export type BadgeNames =
	| 'null'
	| 'antenna'
	| 'arrow-back-up'
	| 'at'
	| 'bell'
	| 'chart-arrows'
	| 'circle-check'
	| 'medal'
	| 'messages'
	| 'plus'
	| 'quote'
	| 'repeat'
	| 'user-plus'
	| 'users'
	| 'login-2';
