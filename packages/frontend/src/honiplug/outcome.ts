/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { shallowRef } from 'vue';
import type { ShallowRef } from 'vue';
import { isPluginStopped } from '@/honiplug/lifetime.js';

// プラグインごとの、起こした結果。ページ・ウィジェット・タイムラインの窓が、待ちの印や知らせを出すのに読む

/** pending は読み込みが決まっていない（待ちの印）。done は起きた。off は有効でない。failed は起こそうとして失敗した（「有効になっていません」と分ける） */
export type Outcome = 'pending' | 'done' | 'off' | 'failed';

const settledStates = new Map<string, ShallowRef<Outcome>>();

export function outcomeOf(id: string): ShallowRef<Outcome> {
	let outcome = settledStates.get(id);
	if (outcome == null) {
		outcome = shallowRef<Outcome>('pending');
		settledStates.set(id, outcome);
	}

	return outcome;
}

/** このプラグインの、まだ決まっていない状態を決める。失敗は、決まった後でも失敗にする。切られた物は、切られたまま */
export function settle(id: string, outcome: Exclude<Outcome, 'pending'>): void {
	const current = outcomeOf(id);
	if (!isPluginStopped(id) && (outcome === 'failed' || current.value === 'pending')) current.value = outcome;
}

/** 期限を過ぎた。まだ決まっていなければ、読み込めなかった */
export function expire(id: string): void {
	if (outcomeOf(id).value === 'pending') settle(id, 'failed');
}
