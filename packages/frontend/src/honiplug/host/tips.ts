/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { effectScope, watch } from 'vue';
import { store } from '@/store.js';
import { closeTip, hideAllTips } from '@/tips.js';
import type { TipKey } from '@/tips.js';

// host.tips: 本体の「ヒントとコツ」の保存先を貸す。鍵はプラグインの中の名前で、ここで id を付ける

export function createTips(id: string) {
	const stored = (key: string): TipKey => `honiplug:${id}:${key}`;
	return {
		isClosed: (key: string): boolean => store.r.tips.value['*'] === true || store.r.tips.value[stored(key)] === true,
		close: (key: string): void => closeTip(stored(key)),
		closeAll: hideAllTips,
		/** 保存が変わったら呼ぶ。返るのは、やめる関数 */
		watch: (changed: () => void): (() => void) => {
			// 呼んだ部品が捨てられても、やめる関数が呼ばれるまで見る
			const scope = effectScope(true);
			scope.run(() => watch(() => store.r.tips.value, () => changed()));
			return () => scope.stop();
		},
	};
}
