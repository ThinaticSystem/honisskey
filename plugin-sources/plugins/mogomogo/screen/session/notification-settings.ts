/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed } from 'vue';
import type { Host } from 'honiplug-kit';

/** お知らせの間隔（分）。manifest.json の userSettings と同じ */
export const REMINDER_INTERVAL_MINUTES = { min: 1, max: 1440, initial: 15 };

const isInterval = (minutes: unknown): minutes is number =>
	Number.isInteger(minutes) && minutes as number >= REMINDER_INTERVAL_MINUTES.min && minutes as number <= REMINDER_INTERVAL_MINUTES.max;

/** 通知の設定（アカウントごと）。止め忘れに気づくための物なので、欠けた値や形の違う値は、黙って無効にせず既定で動かす */
export function createNotificationSettings(saved: Host['settings']) {
	const reminder = computed(() => saved.reminder !== false);
	const reminderIntervalMinutes = computed(() => isInterval(saved.reminderIntervalMinutes) ? saved.reminderIntervalMinutes : REMINDER_INTERVAL_MINUTES.initial);
	const statusNotification = computed(() => saved.statusNotification !== false);

	return {
		reminder,
		reminderIntervalMinutes,
		statusNotification,
		/** ミリ秒。切ってあれば undefined */
		reminderInterval: computed(() => reminder.value ? reminderIntervalMinutes.value * 60_000 : undefined),

		change(changes: { reminder?: boolean; reminderIntervalMinutes?: number; statusNotification?: boolean }): void {
			Object.assign(saved, changes);
		},
	};
}

export type NotificationSettings = ReturnType<typeof createNotificationSettings>;
