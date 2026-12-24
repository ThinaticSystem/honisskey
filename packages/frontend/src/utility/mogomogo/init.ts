/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * モゴモゴ: 自分の音声をリアルタイムで共有したり（モゴモゴする）、ほかの人のモゴモゴを匿名で聞いたり（聞き耳を立てる）する
 *
 * 通話の中身（WebRTC、音声の取り込みと音楽向けの設定、キープアライブ、再生）は mogomogo/client が持つ。
 * ここでは Misskey の API への橋渡しと、画面に出す状態（Vue のリアクティブな値）だけを扱う。
 *
 * - config.ts: サーバーの設定と、使えるか（ロールのポリシー）
 * - users.ts: モゴモゴしているユーザー
 * - muttering.ts: モゴモゴする（入力デバイスとチャンネルも）
 * - ears.ts: 聞き耳を立てる・畳む
 * - reminder.ts / status.ts: モゴモゴ中のお知らせと、常時表示の通知
 * - このファイル: 起動時の用意（ストリームの知らせを各部に配る）
 *
 * まとめて書き出すファイルは置かず、使う側はそれぞれのファイルから読み込む（ファイル名に index を使わない決まりのため）
 */

import { markRaw, watch } from 'vue';
import { apiUrl } from '@@/js/config.js';
import { mogomogoEnabled } from './config.js';
import { applyMogomogoingUsersEvent, fetchMogomogoingUsers } from './users.js';
import { loadSavedInput, myMogomogo, mutteringSessionId, stopMogomogo, stopMogomogoBecauseOfModerator } from './muttering.js';
import { foldAllEars, foldEarsBecauseStopped, reprickEarsBecauseRestarted, tappingSessionIds } from './ears.js';
import { watchStatus } from './status.js';
import { setUpStatusNotification } from './status-notification.js';
import type { MogomogoingUsersEvent } from './users.js';
import type * as Misskey from 'misskey-js';
import { $i } from '@/i.js';
import { prefer } from '@/preferences.js';

/** リアルタイムモードを切っているときに一覧を取り直す間隔（タイムラインと同じく、設定の「ポーリング間隔」に従う） */
const MIN_POLLING_INTERVAL = 1000 * 10;

function pollingInterval(): number {
	return prefer.s.pollingInterval === 1 ? MIN_POLLING_INTERVAL * 1.5 * 1.5 :
		prefer.s.pollingInterval === 2 ? MIN_POLLING_INTERVAL * 1.5 :
		MIN_POLLING_INTERVAL;
}

/** 始めた・やめたの知らせを、一覧と聞き耳に配る */
function onMogomogoingUsersEvent(event: MogomogoingUsersEvent): void {
	applyMogomogoingUsersEvent(event);
	const userId = event.type === 'started' ? event.user.id : event.userId;
	if (userId === $i?.id) return;
	// 聞き耳を立てていた相手がやめたら、キープアライブを待たずにすぐ畳む
	if (event.type === 'stopped') foldEarsBecauseStopped(event.userId);
	// 聞き耳を立てていた相手が（別のタブなどで）始め直したら、新しいほうに立て直す
	else reprickEarsBecauseRestarted(event.user);
}

function listenToStream(stream: Misskey.IStream): void {
	const connection = markRaw(stream.useChannel('mogomogoingUsers', null, 'mogomogo'));
	connection.on('started', user => onMogomogoingUsersEvent({ type: 'started', user }));
	connection.on('stopped', ({ userId }) => onMogomogoingUsersEvent({ type: 'stopped', userId }));

	const main = markRaw(stream.useChannel('main', null, 'mogomogo'));
	// 自分のモゴモゴに聞き耳を立てている人数は、増減したときに自分にだけ届く（誰かは届かない）
	main.on('mogomogoListenersCountUpdated', ({ listenersCount }) => {
		if (myMogomogo.status === 'live') myMogomogo.listenersCount = listenersCount;
	});
	main.on('mogomogoStoppedByModerator', () => {
		stopMogomogoBecauseOfModerator().catch(() => {});
	});

	// つなぎ直したときは、切れていた間の分を取り直す
	let disconnected = false;
	stream.on('_disconnected_', () => {
		disconnected = true;
	});
	stream.on('_connected_', () => {
		if (!disconnected) return;
		disconnected = false;
		fetchMogomogoingUsers().catch(() => {});
	});
}

function beacon(endpoint: string, data: Record<string, unknown>) {
	const body = JSON.stringify({ ...data, i: $i?.token });
	window.navigator.sendBeacon(`${apiUrl}/${endpoint}`, new Blob([body], { type: 'application/json' }));
}

let initialized = false;

/**
 * 起動時に呼ぶ
 * @param opts.stream リアルタイムモードを切っているときは null（画面を見ている間だけ定期的に一覧を取り直す）
 */
export async function initMogomogo({ stream }: { stream: Misskey.IStream | null; }): Promise<void> {
	// サーバーで使えるかは起動時に取る meta で分かるので、ここでは通信しない（失敗して使えなくなることがない）
	if (initialized || !mogomogoEnabled.value) return;
	initialized = true;

	await loadSavedInput();

	if (stream) {
		listenToStream(stream);
	} else {
		window.setInterval(() => {
			if (window.document.visibilityState !== 'visible') return;
			fetchMogomogoingUsers().catch(() => {});
		}, pollingInterval());
	}
	await fetchMogomogoingUsers().catch(() => {});

	// コントロールパネルで切られたと分かったら（管理者が自分の画面で切ったときなど）、その場でやめて畳む。
	// プレイヤーが先に消えて、マイクや音だけが残らないようにする。ほかの画面では、次のキープアライブで終わる
	watch(mogomogoEnabled, enabled => {
		if (enabled) return;
		stopMogomogo().catch(() => {});
		foldAllEars().catch(() => {});
	});

	// 常時表示の通知と、そのボタン（モゴモゴをやめる / kt）
	watchStatus();
	setUpStatusNotification(async action => {
		if (action === 'stopMogomogo') await stopMogomogo();
		else await foldAllEars();
	});

	// タブを閉じたときに後片付けする（失敗してもタイムアウトで閉じられる）
	window.addEventListener('pagehide', () => {
		const sessionId = mutteringSessionId();
		if (sessionId != null) beacon('mogomogo/speak/stop', { sessionId });
		for (const id of tappingSessionIds()) beacon('mogomogo/listen/stop', { sessionId: id });
	});
}
