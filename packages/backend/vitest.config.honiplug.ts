/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { resolve } from 'node:path';
import { defineConfig, mergeConfig } from 'vitest/config';
import e2eConfig from './vitest.config.e2e.js';

// The e2e tests that need built plugins: those of the host, and those that each plugin has.
// `scripts/test_honiplug.ts` and `plugin-sources/honiplug/test.ts` build the plugins, and name the files
export default mergeConfig(
	{ ...e2eConfig, test: { ...e2eConfig.test, include: [] } },
	defineConfig({
		test: {
			dir: resolve(import.meta.dirname, '../..'),
			include: ['packages/backend/test/honiplug/*.ts', 'plugin-sources/honiplug/plugins/*/test/server/*.test.ts'],
		},
		resolve: {
			alias: { 'honiplug-test/server': resolve(import.meta.dirname, 'test/resources/honiplug/harness.ts') },
		},
	}),
);
