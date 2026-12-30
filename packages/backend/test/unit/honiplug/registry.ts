/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What the environment of the server says about where plugins lie and whether their screens are served

import * as assert from 'node:assert';
import { describe, test, vi } from 'vitest';
import { clientCodeAllowed, pluginCacheRoot } from '@/core/honiplug/registry.js';
import { pluginDirectories } from '../../resources/honiplug/host.js';

const directories = pluginDirectories();

describe('HoniPlug: the directory of the cache', () => {
	test('an empty `HONIPLUG_CACHE_DIR` names nothing', () => {
		vi.stubEnv('HONIPLUG_CACHE_DIR', '');

		assert.strictEqual(pluginCacheRoot('/a/plugins'), '/a/.plugin-cache');
	});
});

describe('HoniPlug: the switch for the code of screens', () => {
	test.each([
		['1', true],
		['true', true],
		['0', false],
		['', false],
		['yes', false],
	])('HONIPLUG_ALLOW_CLIENT_CODE=%s: open is %s', (clientCode, open) => {
		directories.load(directories.make(), { clientCode });

		assert.strictEqual(clientCodeAllowed(), open);
	});
});
