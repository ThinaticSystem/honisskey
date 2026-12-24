/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed } from 'vue';
import type * as Misskey from 'misskey-js';
import * as os from '@/os.js';
import { $i } from '@/i.js';
import { updateCurrentAccount } from '@/accounts.js';

export type MogomogoNotificationSettings = Misskey.entities.MeDetailed['mogomogoNotificationSettings'];

/** お知らせの間隔（分）として受け付ける範囲。サーバー側の i/update と揃える */
export const REMINDER_INTERVAL_MINUTES_MIN = 1;
export const REMINDER_INTERVAL_MINUTES_MAX = 1440;

const DEFAULT_SETTINGS: MogomogoNotificationSettings = {
	reminder: true,
	reminderIntervalMinutes: 15,
	statusNotification: true,
};

function isValidInterval(minutes: unknown): minutes is number {
	return Number.isInteger(minutes) && (minutes as number) >= REMINDER_INTERVAL_MINUTES_MIN && (minutes as number) <= REMINDER_INTERVAL_MINUTES_MAX;
}

/**
 * アカウントに保存されているモゴモゴの通知設定。
 * やめ忘れに気づくための設定なので、まだ取得できていない・古いキャッシュしかないなどで
 * 値が欠けていたりおかしかったりするときは、黙って無効にせず既定（有効・15分）で動かす
 */
export const mogomogoNotificationSettings = computed<MogomogoNotificationSettings>(() => {
	const saved = $i?.mogomogoNotificationSettings as Partial<MogomogoNotificationSettings> | undefined;
	return {
		reminder: typeof saved?.reminder === 'boolean' ? saved.reminder : DEFAULT_SETTINGS.reminder,
		reminderIntervalMinutes: isValidInterval(saved?.reminderIntervalMinutes) ? saved.reminderIntervalMinutes : DEFAULT_SETTINGS.reminderIntervalMinutes,
		statusNotification: typeof saved?.statusNotification === 'boolean' ? saved.statusNotification : DEFAULT_SETTINGS.statusNotification,
	};
});

/** モゴモゴの通知設定を変えてアカウントに保存する。同じアカウントのほかの端末やタブには meUpdated で届く */
export async function updateMogomogoNotificationSettings(changes: Partial<MogomogoNotificationSettings>): Promise<void> {
	if (changes.reminderIntervalMinutes !== undefined && !isValidInterval(changes.reminderIntervalMinutes)) return;
	// 通知の受け取り設定（notificationRecieveConfig）と同じく、まるごと送って置き換える
	const me = await os.apiWithDialog('i/update', { mogomogoNotificationSettings: { ...mogomogoNotificationSettings.value, ...changes } });
	updateCurrentAccount({ mogomogoNotificationSettings: me.mogomogoNotificationSettings });
}
