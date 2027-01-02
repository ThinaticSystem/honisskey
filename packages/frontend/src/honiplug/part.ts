/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineComponent, h, onErrorCaptured } from 'vue';
import type { Component, PropType } from 'vue';

/** Draws a component of a plugin. An error in it stays here */
export default defineComponent({
	inheritAttrs: false,
	props: {
		component: { type: [Object, Function] as PropType<Component>, required: true },
	},
	setup(props, { attrs }) {
		onErrorCaptured(err => {
			console.error('HoniPlug: an error in a component of a plugin:', err);
			return false;
		});

		return () => h(props.component, attrs);
	},
});
