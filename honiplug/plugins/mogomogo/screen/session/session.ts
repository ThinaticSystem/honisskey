/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { announce, perHost } from 'honiplug-kit';
import { createBroadcasters } from './broadcasters.js';
import { createBroadcasting } from './broadcasting.js';
import { createChanges } from './changes.js';
import { createInputDevices } from './devices.js';
import { createListening } from './listening.js';
import { createNotificationSettings } from './notification-settings.js';
import { createConfigLoader } from './transport.js';
import type { Host } from 'honiplug-kit';
import type { UserLite } from './broadcasters.js';

/** ストリームが切れている間に、一覧を取り直す間隔 */
const RECOVERY_INTERVAL_MS = 15_000;
/** サーバーがほかのプロセスでも動いていると、ブロックの解除は、この間だけ古いままのことがある（CacheService） */
const BLOCK_CACHE_MS = 60_000;

/**
 * 画面の向こうにある物（通信、マイク、再生、保存）をつなぎ、いまの状態を持つ。1つのタブに1つ
 * @param host.user ログインしていること（していない人のページは、ここを使わない）
 */
export function createSession(host: Host) {
	const { t } = host;
	const me = host.user!;

	const changes = createChanges();
	host.onChange(changes.tell);

	const loadConfig = createConfigLoader(host.api);
	const settings = createNotificationSettings(host.settings);
	const broadcasters = createBroadcasters(host.api, changes);
	const devices = createInputDevices(changes, () => announce(t('deviceUnavailable')));
	const listening = createListening({ host, changes, loadConfig, gone: broadcasters.stopped });
	const broadcasting = createBroadcasting({ host, changes, loadConfig, devices, settings });

	const canSpeak = () => host.policy('canMogomogo') === true;
	const canListen = () => host.policy('canListenMogomogo') === true;

	host.stream('mogomogoingUsers', {
		started(user: UserLite) {
			broadcasters.started(user);
			if (user.id !== me.id) listening.broadcastRestarted(user);
		},
		stopped({ userId }: { userId: string }) {
			broadcasters.stopped(userId);
			listening.broadcastEnded(userId);
		},
		_connected_: broadcasters.connected,
		_disconnected_: broadcasters.disconnected,
	});
	let rereading: number | undefined;
	host.stream('main', {
		mogomogoingUsersChanged() {
			broadcasters.reload();
			window.clearTimeout(rereading);
			rereading = window.setTimeout(broadcasters.reload, BLOCK_CACHE_MS);
		},
		mogomogoListenersCountUpdated: ({ listenersCount }: { listenersCount: number }) => broadcasting.setListeners(listenersCount),
		mogomogoStoppedByModerator: broadcasting.stoppedByModerator,
	});

	const polling = window.setInterval(() => {
		if (window.document.visibilityState === 'visible') broadcasters.poll();
	}, host.pollingIntervalInMs ?? RECOVERY_INTERVAL_MS);

	/** 許可を求めずに取り直す。取れなくても、困らない */
	const refreshDevices = (): void => {
		if (canSpeak()) broadcasting.loadDevices().catch(() => {});
	};

	/** タブを閉じる時の後片付け。届かなくても、サーバーの時間切れで閉じる */
	function onPageHide(): void {
		const stop = (endpoint: string, sessionId: string) => {
			const body = JSON.stringify({ sessionId, i: me.token });
			window.navigator.sendBeacon(`${window.location.origin}/api/${endpoint}`, new Blob([body], { type: 'application/json' }));
		};

		const speaking = broadcasting.sessionId();
		if (speaking != null) stop('mogomogo/speak/stop', speaking);
		for (const { session } of listening.ears.values()) {
			if (session != null) stop('mogomogo/listen/stop', session.mogomogoSessionId);
		}
	}

	window.addEventListener('pagehide', onPageHide);
	window.navigator.mediaDevices?.addEventListener('devicechange', refreshDevices);
	host.onStop(() => {
		window.clearInterval(polling);
		window.clearTimeout(rereading);
		window.removeEventListener('pagehide', onPageHide);
		window.navigator.mediaDevices?.removeEventListener('devicechange', refreshDevices);
		listening.foldAll();
	});

	broadcasters.load();
	refreshDevices();

	let couldSpeak = canSpeak();
	changes.subscribe(() => {
		if (canSpeak() && !couldSpeak) refreshDevices();
		couldSpeak = canSpeak();
	});

	return {
		changes,
		me,
		canSpeak,
		canListen,
		settings,
		broadcasters,
		devices,
		listening,
		broadcasting,

		/** その人のアバターに印を付けるか。聞けない人には、だれがモゴモゴしているかを見せない */
		isMarked: (userId: string): boolean => userId === me.id
			? broadcasting.isLive() || broadcasters.has(userId)
			: canListen() && broadcasters.has(userId),

		async stopAsModerator(userId: string): Promise<void> {
			await host.api('admin/mogomogo/stop', { userId });
			// サーバーの知らせを待たない
			broadcasters.stopped(userId);
		},
	};
}

export type Session = ReturnType<typeof createSession>;

/** 宣言と置き場所と通知が、同じ1つを使う */
export const useSession = perHost(createSession);
