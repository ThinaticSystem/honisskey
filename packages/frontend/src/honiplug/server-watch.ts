/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { LIST_FIRST_WAIT_MS, LIST_MAX_WAIT_MS } from '@/honiplug/client-list.js';
import { ACCOUNT_SPREAD_MS, rereadPolicies } from '@/honiplug/host/account.js';
import { endPlugin } from '@/honiplug/lifetime.js';
import { store } from '@/store.js';
import { useStream } from '@/stream.js';

// サーバーからの知らせのうち、プラグインが切られたことと、許可が変わったことを、開いている画面に当てる

let watchingServer = false;

/**
 * 全部の画面に届く知らせ（pluginDisabled）を受ける。つながる前と切れていた間の分は届かないので、つながるたび（最初も）に一覧を取り直し、
 * running のうち、もう動かせない物を切る。一覧が取れなければ、間を空けて取り直す。2 回目からは何もしない
 * 許可が変わった知らせ（pluginPermissionsChanged）と、つながり直した時は、自分の許可を取り直す
 */
export function watchServerForDisabled(running: () => readonly string[], stillOn: () => Promise<ReadonlySet<string> | null>): void {
	// リアルタイムモードを切っている利用者では、本体と同じく、WebSocket を開かない（次のキープアライブで止まる）
	if (watchingServer || !store.s.realtimeMode) return;
	watchingServer = true;

	const stream = useStream();
	stream.on('pluginDisabled', ({ id }) => endPlugin(id, 'disabled'));

	// 全員あてはロールとベースロールの変更、本人あては割り当ての変更
	stream.on('pluginPermissionsChanged', () => rereadPolicies(ACCOUNT_SPREAD_MS));
	stream.useChannel('main').on('pluginPermissionsChanged', () => rereadPolicies(0));

	let cut = false;
	stream.on('_disconnected_', () => { cut = true; });
	stream.on('_connected_', () => {
		// 切れていた間の知らせは届かない
		if (cut) rereadPolicies(ACCOUNT_SPREAD_MS);
		cut = false;
	});

	/** つながり直すか切れるたびに進め、前の確かめの答えは捨てる */
	let generation = 0;
	let retry: number | null = null;

	const abandon = (): void => {
		generation++;
		if (retry !== null) window.clearTimeout(retry);
		retry = null;
	};

	const check = (waitOnFailureInMs: number): void => {
		const own = generation;
		void stillOn().then(on => {
			if (own !== generation) return;

			if (on == null) {
				retry = window.setTimeout(() => check(Math.min(waitOnFailureInMs * 2, LIST_MAX_WAIT_MS)), waitOnFailureInMs);
				return;
			}

			for (const id of running()) if (!on.has(id)) endPlugin(id, 'disabled');
		});
	};

	const checkAfresh = (): void => {
		abandon();
		check(LIST_FIRST_WAIT_MS);
	};

	stream.on('_disconnected_', abandon);
	stream.on('_connected_', checkAfresh);
	if (stream.state === 'connected') checkAfresh();
}
