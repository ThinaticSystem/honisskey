/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The smallest screen: what the plugin shows and does is declared (hello.ts), and here is where

import { definePlugin } from 'honiplug-kit';
import { hello } from './hello.js';

export default definePlugin(host => {
	const greeting = { state: 'greeting', operations: ['again'] };

	return {
		app: hello(host),
		pages: { '/hello': [greeting] },
		widgets: { greeting: [greeting] },
		settings: ['setCheerful'],
	};
});
