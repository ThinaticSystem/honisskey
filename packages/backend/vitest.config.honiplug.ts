/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineConfig, mergeConfig } from 'vitest/config';
import e2eConfig from './vitest.config.e2e.js';

// The e2e tests that need built plugins. `scripts/test_honiplug.mjs` runs them, and names the files
export default mergeConfig(
	e2eConfig,
	defineConfig({
		test: {
			include: ['./test/honiplug/*/*.ts'],
		},
	}),
);
