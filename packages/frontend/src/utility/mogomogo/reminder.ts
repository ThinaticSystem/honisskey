/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * モゴモゴ中のお知らせ（やめ忘れに気づけるよう、決まった間隔で知らせる）
 */

import { announce } from './announce.js';
import { mogomogoNotificationSettings } from './notification-settings.js';
import { alertStatusNotification, isStatusNotificationSupported } from './status-notification.js';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';

/** お知らせの間隔（ミリ秒、undefined: 送らない） */
export function reminderInterval(): number | undefined {
	const settings = mogomogoNotificationSettings.value;
	return settings.reminder ? settings.reminderIntervalMinutes * 60 * 1000 : undefined;
}

/**
 * モゴモゴを始めるときに通知の許可を求める（クリックの中で呼ぶ）。
 * 画面が裏にあってもお知らせを出すため
 */
export async function requestNotificationPermission(): Promise<void> {
	if (!('Notification' in window)) return;
	// お知らせも常時表示も使わないなら求めない
	if (!mogomogoNotificationSettings.value.reminder && !isStatusNotificationSupported()) return;
	if (Notification.permission !== 'default') return;
	// 何のための許可かを添える（プッシュ通知の許可を求めるときと同じ出し方）
	await os.promiseDialog(Notification.requestPermission(), () => {}, () => {}, i18n.ts._mogomogo.pleaseAllowNotification).catch(() => {});
}

/** 通知が許可されておらず、画面を見ているときにしかお知らせできない */
export function isReminderLimitedToForeground(): boolean {
	return !('Notification' in window) || Notification.permission !== 'granted';
}

/** モゴモゴ中であることを知らせる。画面を見ていればトースト、裏にあれば端末の通知 */
export async function notifyStillMogomogoing(elapsed: number): Promise<void> {
	const minutes = Math.round(elapsed / 60000);
	const title = i18n.ts._mogomogo.reminderTitle;
	const body = i18n.tsx._mogomogo.reminderBody({ n: minutes });

	const looking = window.document.visibilityState === 'visible' && window.document.hasFocus();
	if (looking || isReminderLimitedToForeground()) {
		os.toast(`${title} ${body}`);
		announce(`${title} ${body}`);
		return;
	}

	// 常時表示があれば、それを鳴らして知らせる（通知を2件にしない）
	if (await alertStatusNotification(`${title} ${body}`)) return;

	const options: NotificationOptions = {
		body,
		icon: $i?.avatarUrl ?? undefined,
		badge: '/static-assets/tabler-badges/bell.png',
		// 前のお知らせを置き換える（溜まらないように）
		tag: 'mogomogo-reminder',
		data: { type: 'mogomogoReminder', userId: $i?.id },
	};
	// 再通知して気づけるようにする（tag が同じでも鳴らす）
	Object.assign(options, { renotify: true });
	try {
		const registration = 'serviceWorker' in window.navigator ? await window.navigator.serviceWorker.getRegistration() : undefined;
		if (registration) {
			await registration.showNotification(title, options);
		} else {
			new Notification(title, options);
		}
	} catch {
		os.toast(`${title} ${body}`);
	}
}
