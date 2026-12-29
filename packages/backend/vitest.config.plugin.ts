/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineConfig, mergeConfig } from 'vitest/config';
import { baseConfig } from './vitest.config.js';
import { PLUGIN_TESTS, testServerConfig } from './vitest.config.e2e.js';

// The e2e tests that need built plugins and variables of their own: `scripts/test_plugins.mjs` runs them
export default mergeConfig(
	baseConfig,
	defineConfig({
		test: {
			...testServerConfig,
			include: PLUGIN_TESTS,
		},
	}),
);
