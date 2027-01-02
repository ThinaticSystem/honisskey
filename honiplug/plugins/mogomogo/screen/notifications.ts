/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * 止め忘れに気づくための、端末の通知: 続いている間ずっと出しておく物（やめるボタン付き）と、決まった間隔のお知らせ
 */

import { perHost } from 'honiplug-kit';
import { showNotice } from './notice.js';
import { nameOf } from './session/broadcasters.js';
import { useSession } from './session/session.js';
import type { Host, Notice } from 'honiplug-kit';
import type { Session } from './session/session.js';

/** 続けて変わった時に、何度も出し直さない */
const SETTLE_MS = 800;

/** ボタンの付いた通知を出せるか。ボタンで止められない通知は、かえって誤解を招くので出さない */
function canShowStatusNotification(): boolean {
	if (!('Notification' in window) || !('actions' in window.Notification.prototype)) return false;
	return ((window.Notification as { maxActions?: number }).maxActions ?? 0) > 0;
}

const isNotificationPermitted = (): boolean => 'Notification' in window && window.Notification.permission === 'granted';

export function createNotifications(host: Host, { changes, settings, broadcasting, listening }: Session) {
	const { t } = host;

	/** 続いていること。何も続いていないか、設定で切ってあれば null */
	function status(): Notice | null {
		const live = broadcasting.state.status === 'live';
		const names = [...listening.ears.values()].map(ear => nameOf(ear.user));
		if (!settings.statusNotification() || (!live && names.length === 0)) return null;

		const lines = [];
		const actions = [];
		if (live) {
			lines.push(t('listenersCount', { n: broadcasting.state.listeners }));
			actions.push({ action: 'stop', title: t('stop') });
		}
		if (names.length > 0) {
			lines.push(t('statusPrickingEars', { names: names.join('、') }));
			actions.push({ action: 'foldAllEars', title: t('foldEars') });
		}

		return {
			tag: 'status',
			title: t(live ? 'mogomogoing' : 'statusPrickingEarsTitle'),
			body: lines.join('\n'),
			actions,
			sticky: true,
			onAction: action => {
				if (action === 'stop') broadcasting.stop();
				else if (action === 'foldAllEars') listening.foldAll();
			},
		};
	}

	let isShown = false;
	let timer: number | undefined;
	/** 見えている所。変わった時だけ、出し直す */
	let written = 'null';

	async function showStatus(): Promise<void> {
		const notice = status();
		if (notice != null) isShown = await host.notify(notice);
		else if (isShown) host.closeNotice('status');
		if (notice == null) isShown = false;
	}

	if (canShowStatusNotification()) {
		changes.subscribe(() => {
			const current = JSON.stringify(status());
			if (current === written) return;
			written = current;

			window.clearTimeout(timer);
			timer = window.setTimeout(showStatus, SETTLE_MS);
		});
	}

	/** まだモゴモゴしていることを知らせる。画面を見ていればトースト、裏にあれば端末の通知 */
	async function remind(elapsedMs: number): Promise<void> {
		const title = t('reminderTitle');
		const body = t('reminderBody', { n: Math.round(elapsedMs / 60_000) });
		const isLooking = window.document.visibilityState === 'visible' && window.document.hasFocus();

		// 続いていることの通知が出ていれば、それを鳴らして、通知を2件にしない
		const current = status();
		const notice: Notice = isShown && current != null
			? { ...current, title: `${title} ${body}`, sticky: false }
			: { tag: 'reminder', title, body };

		if (isLooking || !await host.notify(notice)) showNotice(host, `${title} ${body}`);
	}

	broadcasting.onReminder(remind);

	return {
		canShowStatus: canShowStatusNotification(),
		isPermitted: isNotificationPermitted,

		remind,

		/** 使う設定なら、通知の許可を、わけを添えて求める。利用者の操作の中で呼ぶ */
		async askPermission(): Promise<void> {
			if (!('Notification' in window) || window.Notification.permission !== 'default') return;
			if (!settings.reminder() && !canShowStatusNotification()) return;

			const asking = window.Notification.requestPermission();
			showNotice(host, t('pleaseAllowNotification'));
			// 断られたら、画面を見ている時だけ知らせる
			await asking.catch(() => {});
		},
	};
}

export const useNotifications = perHost(host => createNotifications(host, useSession()));
