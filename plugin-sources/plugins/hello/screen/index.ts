/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The smallest screen: what the plugin shows and does is declared once (hello.ts), and drawn at each place

import { h } from 'vue';
import { definePlugin, SurfaceForm, SurfaceView, useSurface } from 'honiplug-kit';
import { hello } from './hello.js';
import Greeting from './Greeting.vue';

export default definePlugin(host => {
	const surface = useSurface(hello(host), host);

	return {
		pages: { '/hello': () => h(SurfaceView, { surface, only: ['greeting', 'again'] }) },
		widgets: { greeting: () => h(Greeting, { surface }) },
		settings: () => h(SurfaceForm, { surface, form: surface.form('setCheerful')!, immediate: true }),
	};
});
