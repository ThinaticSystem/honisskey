/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What the runtime of worker threads rejects a call with, without a component that could be run. With workers that really
// run: worker-threads.ts

import * as assert from 'node:assert';
import * as fs from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'vitest';
import { PluginNotRun } from '@/core/honiplug/runtime/runner.js';
import { PluginRuntime, type RuntimeHost } from '@/core/honiplug/runtime/runtime.js';
import { pluginDirectories } from '../../resources/honiplug/host.js';

const directories = pluginDirectories();

describe('plugin runner: what the runtime of worker threads rejects with', () => {
	/** A server that has nothing to give and takes no note of what it is told */
	const idleHost: RuntimeHost<unknown> = {
		systemContext: async () => null,
		hostCall: async () => null,
		log: () => {},
		onFailure: () => {},
		onPreparing: () => {},
		onHostFailure: () => {},
		readPermit: async () => null,
		serverTrouble: async () => false,
		onTrouble: () => {},
	};

	/** A runtime that cannot be prepared: the component is not the one the manifest was loaded with */
	function runtime(): PluginRuntime<unknown> {
		const places = { componentPath: fileURLToPath(import.meta.url), componentSha256: 'other', cacheRoot: '/nonexistent/cache', pluginsDir: '/nonexistent/plugins' };
		return new PluginRuntime<unknown>(places, { prepareTimeoutMs: 5000, initTimeoutMs: 5000, memoryBytes: 1 }, idleHost);
	}

	test('a preparation that was stopped is not handed to the next approval', async () => {
		const root = directories.make();
		const componentPath = join(root, 'component.wasm');
		fs.writeFileSync(componentPath, 'one');
		const places = { componentPath, componentSha256: createHash('sha256').update('two').digest('hex'), cacheRoot: join(root, 'cache'), pluginsDir: join(root, 'plugins') };
		const made = new PluginRuntime<unknown>(places, { prepareTimeoutMs: 5000, initTimeoutMs: 5000, memoryBytes: 1 }, idleHost);
		await assert.rejects(made.call('onTimer', ['tick'], null), /changed on disk/);
		made.stop();
		fs.writeFileSync(componentPath, 'two');
		// Prepared anew: these bytes are no component, which the transpiler says
		await assert.rejects(made.call('onTimer', ['tick'], null), (err: unknown) => err instanceof PluginNotRun && !/changed on disk/.test(err.message));
		await made.close();
	}, 30_000);

	test('`unavailable` when the instances cannot be started', async () => {
		await assert.rejects(runtime().call('onTimer', ['tick'], null), (err: unknown) => err instanceof PluginNotRun && err.why === 'unavailable' && /changed on disk/.test(err.message));
	});

	test('`unavailable` after `close`, instead of waiting for an instance that nobody frees', async () => {
		const closed = runtime();
		(closed as unknown as { starting: Promise<void> }).starting = Promise.resolve();
		await closed.close();
		await assert.rejects(closed.call('onTimer', ['tick'], null), (err: unknown) => err instanceof PluginNotRun && err.why === 'unavailable' && /closing/.test(err.message));
	}, 2000);

	test('`revoked` when it is stopped meanwhile', async () => {
		const stopped = runtime();
		const call = stopped.call('onTimer', ['tick'], null);
		stopped.stop();
		await assert.rejects(call, (err: unknown) => err instanceof PluginNotRun && err.why === 'revoked');
	});
});
