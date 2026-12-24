/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * モゴモゴ中・聞き耳中であることを端末の通知に出し続ける（消し忘れに気づけるように）。
 *
 * - 通知のボタン（actions）に対応するブラウザだけで出す（Android や PC の Chrome / Edge など）。
 *   ボタンで止められない通知はかえって誤解を招くので、非対応なら出さない
 * - タブごとに1件（tag にタブのIDを入れる）。複数のタブで開いていても、ほかのタブの表示を上書きしない
 * - 状態が変わるたびに同じ tag で音を鳴らさず置き換える。定期のお知らせのときだけ鳴らす
 * - タブを閉じる・再読み込みするときに消す。落ちて残ったものは、次に開いたタブが生きているタブに問い合わせて消す
 * - ボタンは service worker が受け、表示したタブに止めてもらう。タブが応えなければ service worker が API で止める
 */

import { MOGOMOGO_STATUS_TAG_PREFIX as STATUS_TAG_PREFIX } from '@@/js/const.js';
import { logMogomogoWarning } from './logger.js';
import { TAB_ID } from '@/tab-id.js';
import { TypedBroadcastChannel } from '@/utility/typed-broadcast-channel.js';

const TAG = `${STATUS_TAG_PREFIX}${TAB_ID}`;
const CHANNEL = 'mogomogo-status';

/** 生きているタブを確かめる（落ちたタブが残した常時表示を消すため） */
type ChannelMessage = { type: 'ping'; } | { type: 'pong'; tabId: string; };

export type StatusAction = 'stopMogomogo' | 'foldEars';

export type Status = {
	title: string;
	body: string;
	icon: string | undefined;
	userId: string;
	sessionId: string | null;
	listenSessionIds: string[];
	actions: { action: StatusAction; title: string; }[];
} | null;

/**
 * service worker を使えるときだけ返す。
 * サンドボックスの iframe などでは navigator.serviceWorker を読んだだけで例外になるので、ここで止める
 */
function serviceWorkerContainer(): ServiceWorkerContainer | null {
	try {
		return 'serviceWorker' in window.navigator ? window.navigator.serviceWorker : null;
	} catch {
		return null;
	}
}

/** 停止ボタン付きの通知を出せるか（ブラウザ名ではなく機能で判断する） */
export function isStatusNotificationSupported(): boolean {
	if (!('Notification' in window) || serviceWorkerContainer() == null) return false;
	if (!('actions' in Notification.prototype)) return false;
	const maxActions = (Notification as unknown as { maxActions?: number; }).maxActions;
	return maxActions != null && maxActions > 0;
}

function isEnabled(): boolean {
	return isStatusNotificationSupported() && Notification.permission === 'granted';
}

async function registration(): Promise<ServiceWorkerRegistration | undefined> {
	return await serviceWorkerContainer()?.getRegistration();
}

let showing = false;
/** 出している内容（お知らせのときに、同じ内容で鳴らし直すため） */
let shown: Status = null;

/** 今の状態で表示を置き換える。status が null なら消す。alert なら音や振動で知らせる */
export async function updateStatusNotification(status: Status, { alert = false } = {}): Promise<boolean> {
	if (!isEnabled()) return false;
	const reg = await registration();
	if (reg == null) return false;
	if (status == null) {
		await closeOwn(reg);
		return false;
	}
	const options: NotificationOptions & Record<string, unknown> = {
		body: status.body,
		icon: status.icon,
		badge: '/static-assets/tabler-badges/bell.png',
		tag: TAG,
		silent: !alert,
		renotify: alert,
		actions: status.actions,
		data: {
			type: 'mogomogoStatus',
			userId: status.userId,
			tabId: TAB_ID,
			sessionId: status.sessionId,
			listenSessionIds: status.listenSessionIds,
		},
	};
	try {
		await reg.showNotification(status.title, options);
		showing = true;
		if (!alert) shown = status;
		return true;
	} catch {
		return false;
	}
}

export function isStatusNotificationShowing(): boolean {
	return showing && isEnabled();
}

/**
 * 常時表示の通知を、見出しを変えて鳴らす（お知らせを2件にしないため）
 * @returns 鳴らせたか（常時表示を出していなければ false）
 */
export async function alertStatusNotification(title: string): Promise<boolean> {
	if (shown == null || !isStatusNotificationShowing()) return false;
	return await updateStatusNotification({ ...shown, title }, { alert: true });
}

async function closeOwn(reg: ServiceWorkerRegistration): Promise<void> {
	showing = false;
	shown = null;
	for (const n of await reg.getNotifications({ tag: TAG })) n.close();
}

/**
 * 起動時に呼ぶ。ボタンの受け口と、後片付けを用意する
 * @param onAction ボタンが押されたときに止める処理
 */
export function setUpStatusNotification(onAction: (action: StatusAction) => Promise<void>): void {
	// 通知の用意に失敗しても、モゴモゴそのものは使えるようにする
	try {
		setUp(onAction);
	} catch (err) {
		logMogomogoWarning('The status notification is not available', err);
	}
}

function setUp(onAction: (action: StatusAction) => Promise<void>): void {
	const container = serviceWorkerContainer();
	if (container == null || !isStatusNotificationSupported()) return;

	// service worker からのボタンの知らせ。このタブの表示なら止めて「処理した」と答える
	container.addEventListener('message', ev => {
		const data = ev.data as { type?: string; action?: StatusAction; tabId?: string; } | null;
		if (data?.type !== 'mogomogoAction' || data.tabId !== TAB_ID || data.action == null) return;
		ev.ports[0]?.postMessage(true);
		onAction(data.action).catch(() => {});
	});

	// タブを閉じる・再読み込みするときに消す（モゴモゴもここで止まる）
	window.addEventListener('pagehide', () => {
		registration().then(reg => reg && closeOwn(reg)).catch(() => {});
	});

	// ほかのタブからの「生きている？」に答える
	const channel = new TypedBroadcastChannel<ChannelMessage>(CHANNEL);
	channel.addEventListener('message', ev => {
		if (ev.data.type === 'ping') channel.postMessage({ type: 'pong', tabId: TAB_ID });
	});

	// 落ちたタブが残した表示を消す（応えるタブのものは残す）
	(async () => {
		const reg = await registration();
		if (reg == null) return;
		const others = (await reg.getNotifications()).filter(n => n.tag.startsWith(STATUS_TAG_PREFIX) && n.tag !== TAG);
		if (others.length === 0) return;
		const alive = new Set<string>();
		const onPong = (ev: MessageEvent<ChannelMessage>) => {
			if (ev.data.type === 'pong') alive.add(`${STATUS_TAG_PREFIX}${ev.data.tabId}`);
		};
		channel.addEventListener('message', onPong);
		channel.postMessage({ type: 'ping' });
		await new Promise(resolve => window.setTimeout(resolve, 1500));
		channel.removeEventListener('message', onPong);
		for (const n of others) if (!alive.has(n.tag)) n.close();
	})().catch(() => {});
}
