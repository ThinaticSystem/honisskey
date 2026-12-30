/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { watch } from 'vue';
import type * as Misskey from 'misskey-js';
import { updateCurrentAccount } from '@/accounts.js';
import { LIST_FIRST_WAIT_MS, LIST_MAX_WAIT_MS } from '@/honiplug/client-list.js';
import { api } from '@/honiplug/host/api.js';
import { safely, untilPluginEnd } from '@/honiplug/lifetime.js';
import { $i } from '@/i.js';
import { store } from '@/store.js';

// host.account と host.watchAccount: いまの利用者の、プラグインごとの許可（ロールの決まり）と設定
// 許可が変わった時に、利用者の情報を取り直すのもここなので、取り直しを兼ねる host.api も、ここで選ぶ

/** 許可が変わったという全員あての知らせを受けてから、自分の情報を取り直すまでの間の上限。全員が同時に取り直さないようにばらつかせる */
export const ACCOUNT_SPREAD_MS = 5_000;
/** リアルタイムモードを切っている利用者の許可を、定期の通信に合わせて取り直す時の、次までの最短の間 */
const ACCOUNT_POLL_MIN_MS = 60_000;

/** このプラグインの分の、ロールの決まり（頭の id を取った名前）と、設定（なければ null） */
export type PluginAccount = { policies: Record<string, unknown>; settings: unknown; };

/** 待っている取り直し。`due` は performance.now() の時刻 */
let accountRead: { timer: number; due: number; } | null = null;
/** 取り直し始めた回数。後から始めた取り直しの答えだけを取り込む */
let accountReads = 0;
/** 最後に取り直し始めた時。起動の時に本体が取るので、読み込んだ時から数える */
let accountReadAt = performance.now();

/**
 * この利用者の許可（ロールの決まり）を、`spreadInMs` までのばらつきを入れて取り直す。それより早い取り直しを待っていれば、その 1 回で足りる。
 * 取れなければ、間を空けて取り直す
 */
export function rereadPolicies(spreadInMs: number, waitOnFailureInMs = LIST_FIRST_WAIT_MS): void {
	if ($i == null) return;

	const delay = Math.random() * spreadInMs;
	const due = performance.now() + delay;

	if (accountRead !== null) {
		if (accountRead.due <= due) return;
		window.clearTimeout(accountRead.timer);
	}

	accountRead = {
		due,
		timer: window.setTimeout(() => {
			accountRead = null;
			accountReadAt = performance.now();
			const own = ++accountReads;

			void api('i').then(me => {
				if (own === accountReads) updateCurrentAccount({ policies: (me as Misskey.entities.MeDetailed).policies });
			}).catch(err => {
				console.warn('honiplug: failed to read the permissions again:', err);
				if (own === accountReads) rereadPolicies(waitOnFailureInMs, Math.min(waitOnFailureInMs * 2, LIST_MAX_WAIT_MS));
			});
		}, delay),
	};
}

/** リアルタイムモードを切っている利用者の api。知らせが届かないので、プラグインが何かを呼ぶのに合わせて取り直す（`i` は定期の取得ほど頻繁には読まない） */
const polledApi: typeof api = (endpoint, params) => {
	if (performance.now() - accountReadAt >= ACCOUNT_POLL_MIN_MS) rereadPolicies(0);
	return api(endpoint, params);
};

/** プラグインに渡す host.api */
export const createApi = (): typeof api => store.s.realtimeMode ? api : polledApi;

export function createAccount(id: string) {
	const prefix = `${id}:`;
	const account = (): PluginAccount | null => {
		if ($i == null) return null;

		const { policies, pluginSettings } = $i;
		const own = Object.entries(policies ?? {})
			.filter(([name]) => name.startsWith(prefix))
			.map(([name, value]) => [name.slice(prefix.length), value]);
		const settings = pluginSettings != null && Object.hasOwn(pluginSettings, id) ? pluginSettings[id] : null;
		// $i の中身（reactive）は渡さず、写しを返す
		return JSON.parse(JSON.stringify({ policies: Object.fromEntries(own), settings }));
	};

	return {
		account,
		watchAccount: (changed: () => void): (() => void) => untilPluginEnd(id, watch(() => JSON.stringify(account()), () => safely(changed))),
	};
}
