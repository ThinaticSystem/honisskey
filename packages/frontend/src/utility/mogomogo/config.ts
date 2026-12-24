/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed } from 'vue';
import type { MogomogoClientConfig } from './api.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { $i } from '@/i.js';
import { instance } from '@/instance.js';

let configPromise: Promise<MogomogoClientConfig> | null = null;

/** モゴモゴする・聞き耳を立てるときの設定（ICE サーバーなど）を読む（1回だけ。失敗したら次に呼ばれたときに読み直す） */
export function loadConfig(): Promise<MogomogoClientConfig> {
	configPromise ??= misskeyApi('mogomogo/config', {}).catch(err => {
		configPromise = null;
		throw err;
	});
	return configPromise;
}

/** サーバーでモゴモゴが使えるか（設定ファイルで設定され、コントロールパネルで有効になっている） */
export const mogomogoEnabled = computed(() => instance.features?.mogomogo === true);

/** ロールのポリシーで、モゴモゴできるか */
export const canMogomogo = computed(() => mogomogoEnabled.value && $i?.policies.canMogomogo === true);

/** ロールのポリシーで、聞き耳を立てられるか（モゴモゴできるかとは別に決まる） */
export const canListen = computed(() => mogomogoEnabled.value && $i?.policies.canListenMogomogo === true);

/** モゴモゴするときと聞き耳を立てるときに共通する、セッションの設定 */
export function sessionOptions(cfg: MogomogoClientConfig) {
	return {
		rtcConfiguration: { iceServers: cfg.iceServers, bundlePolicy: 'max-bundle' } satisfies RTCConfiguration,
		keepAliveInterval: cfg.keepAliveIntervalSec * 1000,
	};
}
