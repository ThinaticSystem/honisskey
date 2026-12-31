/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineConfig } from '@playwright/test';
import base from './playwright.config.js';

// The tests in a browser that each plugin has. `plugin-sources/honiplug/test.ts` builds the plugins, and names the files
export default defineConfig(base, {
	testDir: '../../plugin-sources/honiplug/plugins',
	testMatch: '*/test/browser/*.spec.ts',
	tsconfig: '../../plugin-sources/honiplug/tsconfig.screen.json',
	outputDir: './test/e2e-honiplug/artifacts',
	use: {
		launchOptions: {
			args: [
				'--use-fake-device-for-media-stream',
				'--use-fake-ui-for-media-stream',
				'--autoplay-policy=no-user-gesture-required',
				// The two ends are on this machine
				'--disable-features=WebRtcHideLocalIpsWithMdns',
			],
		},
	},
});
