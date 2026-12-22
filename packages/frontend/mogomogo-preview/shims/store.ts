/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { reactive, toRef } from 'vue';
import type { ChannelMode } from 'mogomogo/client';

// 端末に覚える状態（プレビューではページを開いている間だけ）
const s = reactive({
	mogomogoInputDevice: null as { id: string; label: string; } | null,
	mogomogoChannelModes: {} as Record<string, ChannelMode>,
});

type Key = keyof typeof s;

export const store = {
	s,
	r: Object.fromEntries(Object.keys(s).map(key => [key, toRef(s, key as Key)])) as { [K in Key]: ReturnType<typeof toRef<typeof s, K>> },
	ready: Promise.resolve(),
	set<K extends Key>(key: K, value: (typeof s)[K]) {
		s[key] = value;
		return Promise.resolve();
	},
};
