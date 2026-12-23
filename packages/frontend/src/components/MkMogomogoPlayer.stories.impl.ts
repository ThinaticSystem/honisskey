/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
 
import { onBeforeUnmount } from 'vue';
import { userLite } from '../../.storybook/fakes.js';
import MkMogomogoPlayer from './MkMogomogoPlayer.vue';
import type { StoryObj } from '@storybook/vue3';
import type { PrickedEar } from '@/utility/mogomogo/ears.js';
import { prickedEars } from '@/utility/mogomogo/ears.js';

const hosts = [userLite('host1', 'honi', null, 'ほに'), userLite('host2', 'popo', null, 'ぽぽ')];

/** 聞き耳を立てている状態を置く（ストーリーを離れたら戻す） */
function withEars(overrides: Partial<PrickedEar>[]) {
	return () => ({
		setup() {
			overrides.forEach((override, i) => {
				const host = hosts[i];
				prickedEars.set(host.id, { host, status: 'live', listenersCount: 2, volume: 1, needsUserGesture: false, backendReachable: true, reconnecting: false, ...override });
			});
			onBeforeUnmount(() => prickedEars.clear());
		},
		template: '<story/>',
	});
}

export const Listening = {
	render() {
		return {
			components: {
				MkMogomogoPlayer,
			},
			template: '<MkMogomogoPlayer />',
		};
	},
	decorators: [withEars([{}, { listenersCount: 12 }])],
	parameters: {
		layout: 'fullscreen',
	},
} satisfies StoryObj<typeof MkMogomogoPlayer>;
export const Connecting = {
	...Listening,
	decorators: [withEars([{ status: 'connecting' }])],
} satisfies StoryObj<typeof MkMogomogoPlayer>;
// 回線が切り替わってつなぎ直しているとき（耳の角度を変更しています…）
export const Reconnecting = {
	...Listening,
	decorators: [withEars([{ reconnecting: true }])],
} satisfies StoryObj<typeof MkMogomogoPlayer>;
// サーバーとの通信が途切れているとき
export const BackendUnreachable = {
	...Listening,
	decorators: [withEars([{ backendReachable: false }])],
} satisfies StoryObj<typeof MkMogomogoPlayer>;
// ブラウザの自動再生制限で再生できていないとき
export const PlaybackBlocked = {
	...Listening,
	decorators: [withEars([{ needsUserGesture: true }])],
} satisfies StoryObj<typeof MkMogomogoPlayer>;
