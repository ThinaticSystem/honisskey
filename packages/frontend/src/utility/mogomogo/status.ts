/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * 常時表示の通知（モゴモゴ中・聞き耳を立てている間、端末の通知に出しておく）に、今の状態を映す
 */

import { watch } from 'vue';
import { myMogomogo, mutteringSessionId } from './muttering.js';
import { prickedEars, tappingSessionIds } from './ears.js';
import { mogomogoNotificationSettings } from './notification-settings.js';
import { updateStatusNotification } from './status-notification.js';
import type { Status } from './status-notification.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';

/** 今の状態を通知に出す内容にする（モゴモゴも聞き耳もしていなければ null） */
function currentStatus(): Status {
	if ($i == null) return null;
	const sessionId = myMogomogo.status === 'live' ? mutteringSessionId() : null;
	const allEars = [...prickedEars.values()];
	if (sessionId == null && allEars.length === 0) return null;
	const names = allEars.map(ears => ears.host.name ?? ears.host.username).join('、');
	return {
		title: sessionId != null ? i18n.ts._mogomogo.mogomogoing : i18n.ts._mogomogo.statusPrickingEarsTitle,
		body: [
			sessionId != null ? i18n.tsx._mogomogo.listenersCount({ n: myMogomogo.listenersCount }) : null,
			allEars.length > 0 ? i18n.tsx._mogomogo.statusPrickingEars({ names }) : null,
		].filter(x => x != null).join('\n'),
		icon: $i.avatarUrl ?? undefined,
		userId: $i.id,
		sessionId,
		listenSessionIds: tappingSessionIds(),
		actions: [
			...(sessionId != null ? [{ action: 'stopMogomogo' as const, title: i18n.ts._mogomogo.stop }] : []),
			...(allEars.length > 0 ? [{ action: 'foldEars' as const, title: i18n.ts._mogomogo.foldEars }] : []),
		],
	};
}

let timer: number | null = null;

/** 状態が変わったら少し待ってから置き換える（続けて変わったときに何度も出し直さない） */
export function watchStatus(): void {
	watch(
		// つなぎ直すとセッションIDが変わるので、つなぎ直しの前後でも出し直す（通知のボタンが古いIDで止めようとしないように）
		() => [
			myMogomogo.status,
			myMogomogo.listenersCount,
			myMogomogo.reconnecting,
			[...prickedEars.values()].map(ears => `${ears.host.id}:${ears.status}:${ears.reconnecting}`).join(),
			mogomogoNotificationSettings.value.statusNotification,
		],
		() => {
			if (timer != null) window.clearTimeout(timer);
			timer = window.setTimeout(() => {
				timer = null;
				// 設定で切ってあれば消す
				updateStatusNotification(mogomogoNotificationSettings.value.statusNotification ? currentStatus() : null).catch(() => {});
			}, 800);
		},
	);
}
