/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, reactive, toRef } from 'vue';

// プレビューの「アニメーション」スイッチなどから切り替える
const s = reactive({
	animation: true,
	'mogomogo.reminder': true,
	'mogomogo.reminderIntervalMinutes': 15,
	'mogomogo.statusNotification': true,
});

type Key = keyof typeof s;

export const prefer = {
	s,
	r: Object.fromEntries(Object.keys(s).map(key => [key, toRef(s, key as Key)])) as { [K in Key]: ReturnType<typeof toRef<typeof s, K>> },
	commit<K extends Key>(key: K, value: (typeof s)[K]) {
		s[key] = value;
	},
	model<K extends Key>(key: K) {
		return computed({ get: () => s[key], set: value => { s[key] = value; } });
	},
};
