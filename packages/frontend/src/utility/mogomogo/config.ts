/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, ref } from 'vue';
import type { MogomogoClientConfig } from './api.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { $i } from '@/i.js';

const config = ref<MogomogoClientConfig | null>(null);
let configPromise: Promise<MogomogoClientConfig> | null = null;

/** サーバーのモゴモゴの設定を読む（1回だけ。失敗したら次に呼ばれたときに読み直す） */
export function loadConfig(): Promise<MogomogoClientConfig> {
	configPromise ??= misskeyApi('mogomogo/config', {}).then(res => {
		config.value = res;
		return res;
	}, err => {
		configPromise = null;
		throw err;
	});
	return configPromise;
}

export const mogomogoEnabled = computed(() => config.value?.enabled ?? false);

/** ロールのポリシーで、モゴモゴできるか */
export const canMogomogo = computed(() => mogomogoEnabled.value && $i?.policies.mogomogoAvailability === 'available');

/** ロールのポリシーで、聞き耳を立てられるか（聞くだけの人もいる） */
export const canListen = computed(() => mogomogoEnabled.value && $i != null && $i.policies.mogomogoAvailability !== 'unavailable');

/** モゴモゴするときと聞き耳を立てるときに共通する、セッションの設定 */
export function sessionOptions(cfg: MogomogoClientConfig) {
	return {
		rtcConfiguration: { iceServers: cfg.iceServers, bundlePolicy: 'max-bundle' } satisfies RTCConfiguration,
		keepAliveInterval: cfg.keepAliveIntervalSec * 1000,
	};
}
