/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */
 
import MkMogomogoIcon, { EMOJI } from './MkMogomogoIcon.vue';
import type { StoryObj } from '@storybook/vue3';
export const Default = {
	render(args) {
		return {
			components: {
				MkMogomogoIcon,
			},
			setup() {
				return {
					args,
				};
			},
			template: '<MkMogomogoIcon v-bind="args" />',
		};
	},
	args: {
		type: 'prickEars',
	},
	parameters: {
		layout: 'centered',
	},
} satisfies StoryObj<typeof MkMogomogoIcon>;
// 白いふち取りが、明るい背景でも暗い背景でも見えるか
export const AllTypes = {
	render() {
		return {
			components: {
				MkMogomogoIcon,
			},
			setup() {
				return {
					types: Object.keys(EMOJI),
				};
			},
			template: '<div style="display:flex;gap:16px;font-size:2em"><div v-for="type in types" :key="type" style="padding:8px;background:var(--MI_THEME-accent)"><MkMogomogoIcon :type="type" /></div></div>',
		};
	},
	parameters: {
		layout: 'centered',
	},
} satisfies StoryObj<typeof MkMogomogoIcon>;
