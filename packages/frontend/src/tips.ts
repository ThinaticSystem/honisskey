/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { effectScope, watch } from 'vue';
import { store } from '@/store.js';

export const TIPS = [
	'drive',
	'uploader',
	'postFormUploader',
	'clips',
	'userLists',
	'postForm',
	'deck',
	'tl.home',
	'tl.local',
	'tl.social',
	'tl.global',
	'abuses',
] as const;

/** 本体のヒントか、honiplug のプラグインのヒント（`honiplug:<id>:<状態の名前>`） */
export type TipKey = typeof TIPS[number] | `honiplug:${string}`;

export function closeTip(tip: TipKey) {
	store.set('tips', {
		...store.r.tips.value,
		[tip]: true,
	});
}

export function resetAllTips() {
	store.set('tips', {});
}

export function hideAllTips() {
	// プラグインのヒントは鍵を知らないので、「全部」の印も書く
	const v = { '*': true } as Record<typeof TIPS[number] | '*', boolean>;
	for (const k of TIPS) {
		v[k] = true;
	}
	store.set('tips', v);
}

/** honiplug の 1 つのプラグインに貸すヒントの保存先。鍵はプラグインの中の名前で、ここで id を付ける */
export function pluginTips(id: string) {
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
