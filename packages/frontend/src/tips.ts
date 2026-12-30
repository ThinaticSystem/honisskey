/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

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
