/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
 
import { onBeforeUnmount } from 'vue';
import { userLite } from '../../.storybook/fakes.js';
import MkMogomogoUserRow from './MkMogomogoUserRow.vue';
import type { StoryObj } from '@storybook/vue3';
import type { EarsStatus } from '@/utility/mogomogo/ears.js';
import { prickedEars } from '@/utility/mogomogo/ears.js';

const user = userLite();

/** 聞き耳の状態を置く（ストーリーを離れたら戻す） */
function withEars(status: EarsStatus | null) {
	return () => ({
		setup() {
			if (status != null) {
				prickedEars.set(user.id, { host: user, status, listenersCount: 3, volume: 1, needsUserGesture: false, backendReachable: true, reconnecting: false });
			}
			onBeforeUnmount(() => prickedEars.delete(user.id));
		},
		template: '<div style="width:400px"><story/></div>',
	});
}

export const Default = {
	render(args) {
		return {
			components: {
				MkMogomogoUserRow,
			},
			setup() {
				return {
					args,
				};
			},
			template: '<MkMogomogoUserRow v-bind="args" />',
		};
	},
	args: {
		user,
	},
	decorators: [withEars(null)],
	parameters: {
		layout: 'centered',
	},
} satisfies StoryObj<typeof MkMogomogoUserRow>;
export const Connecting = {
	...Default,
	decorators: [withEars('connecting')],
} satisfies StoryObj<typeof MkMogomogoUserRow>;
export const Listening = {
	...Default,
	decorators: [withEars('live')],
} satisfies StoryObj<typeof MkMogomogoUserRow>;
