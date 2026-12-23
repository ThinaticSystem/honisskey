/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
 
import MkMogomogoNotes from './MkMogomogoNotes.vue';
import type { StoryObj } from '@storybook/vue3';
export const Default = {
	render(args) {
		return {
			components: {
				MkMogomogoNotes,
			},
			setup() {
				return {
					args,
				};
			},
			template: '<MkMogomogoNotes v-bind="args" />',
		};
	},
	args: {
		count: 2,
	},
	decorators: [
		// アバターに重ねて使うので、アバターと同じ大きさの箱に置く
		() => ({
			template: '<div style="position:relative;width:64px;height:64px;margin:96px auto 0;border-radius:100%;background:var(--MI_THEME-panel);container-type:size"><story/></div>',
		}),
	],
	parameters: {
		layout: 'centered',
		chromatic: {
			// 音符はランダムに湧くので、見た目の比較はしない
			disableSnapshot: true,
		},
	},
} satisfies StoryObj<typeof MkMogomogoNotes>;
export const Many = {
	...Default,
	args: {
		count: 6,
	},
} satisfies StoryObj<typeof MkMogomogoNotes>;
