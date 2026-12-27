/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * A plugin that keeps failing. Run with HONIPLUG_PLUGINS_DIR pointing at `initfail` (its `init` fails while the
 * config value `failInit` is on), `rprobe` of `hosttest/make-fix-plugins.mjs` and `probe`, and HONIPLUG_PLUGIN_RPROBE__TOKEN set.
 */
process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { Redis } from 'ioredis';
import { beforeAll, describe, test } from 'vitest';
import { api, signup } from '../utils.js';
import { loadConfig } from '@/config.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (path: string, params: any, me?: any) => api(path as never, params as never, me) as Promise<{ status: number; body: any }>;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

describe('HoniPlug: a plugin that keeps failing', () => {
	let root: any, alice: any;

	beforeAll(async () => {
		// That administrators were told is remembered in Redis for an hour, which a reset of the server does not
		// clear: a run before this one, of this file or of another that halts `initfail`, would leave it
		const config = loadConfig();
		const redis = new Redis(config.redis);
		await redis.del('plugin:initfail:halt-notified');
		redis.disconnect();

		root = await signup({ username: 'root' });
		alice = await signup({ username: 'h_alice' });
	}, 120_000);

	const listed = async (name = 'initfail') => (await call('admin/plugins/list', {}, root)).body.find((p: any) => p.name === name);
	const update = async (name: string, more: Record<string, unknown>, me = root) => call('admin/plugins/update', { name, ...more }, me);
	const enable = async (name: string) => update(name, { enabled: true, declarationDigest: (await listed(name)).declarationDigest });
	const notices = async (me: any) => (await call('i/notifications', { includeTypes: ['app'], markAsRead: false }, me)).body as any[];
	const until = async (what: (plugin: any) => boolean) => {
		for (let i = 0; i < 200; i++) {
			const plugin = await listed();
			if (what(plugin)) return plugin;
			await sleep(100);
		}
		assert.fail(`not reached: ${JSON.stringify((await listed()).runtime)}`);
	};

	test('it is halted, its reason is listed, and administrators are told once', async () => {
		assert.strictEqual((await enable('initfail')).status, 204);
		const plugin = await until(p => p.runtime.state === 'halted');
		assert.match(plugin.error, /^halted after repeated failures: 3 failures within 60s: init failed/);
		assert.strictEqual(plugin.runtime.reason, plugin.error.slice('halted after repeated failures: '.length));
		assert.ok(Date.now() - Date.parse(plugin.runtime.since) < 60_000, plugin.runtime.since);
		assert.deepStrictEqual([plugin.usable, plugin.enabled, plugin.approval.status], [false, true, 'approved']);
		assert.ok(!(await call('meta', { detail: true })).body.plugins.includes('initfail'));
		await sleep(1_000);
		const told = await notices(root);
		assert.deepStrictEqual(told.map(n => n.header), ['プラグインを止めました']);
		assert.match(told[0].body, /「initfail」.*<plain>3 failures within 60s: init failed/);
		assert.deepStrictEqual(await notices(alice), []);
	}, 60_000);

	test('while it is halted it is not started again, and the other plugins and the server work', async () => {
		const before = await listed();
		for (let i = 0; i < 5; i++) assert.strictEqual((await call('initfail/run', { op: 'me' }, alice)).body?.error?.code, 'PLUGIN_UNAVAILABLE');
		await sleep(3_000);
		assert.deepStrictEqual((await listed()).runtime, before.runtime);
		assert.strictEqual((await enable('rprobe')).status, 204);
		assert.strictEqual((await call('rprobe/run', { op: 'me' }, alice)).status, 200);
		assert.strictEqual((await listed('rprobe')).runtime.state, 'running');
		assert.strictEqual((await call('i', {}, alice)).status, 200);
	}, 60_000);

	test('`retry` tries it again, changes neither approval nor settings, is logged, and tells nobody again within the hour', async () => {
		const before = await listed();
		assert.strictEqual((await update('initfail', { retry: true }, alice)).status, 403);
		assert.strictEqual((await update('nothing-here', { retry: true })).body?.error?.code, 'NO_SUCH_PLUGIN');
		assert.strictEqual((await update('initfail', { retry: true })).status, 204);
		// It still fails: halted again, anew
		const after = await until(p => p.runtime.state === 'halted' && p.runtime.since !== before.runtime.since);
		assert.deepStrictEqual([after.approval, after.config, after.enabled], [before.approval, before.config, before.enabled]);
		await sleep(1_000);
		assert.strictEqual((await notices(root)).length, 1);
		const logged = (await call('admin/show-moderation-logs', { type: 'updatePlugin' }, root)).body.map((log: any) => log.info.changes);
		assert.deepStrictEqual(logged.filter((changes: string[]) => changes.includes('retry')), [['retry']]);
	}, 60_000);

	test('odd requests to a plugin that is right only fail: it is not halted', async () => {
		assert.strictEqual((await enable('probe')).status, 204);
		const odd = [
			// More in a row than the failures without a success that halt; each is cut at its time limit (30 s)
			...Array.from({ length: 6 }, () => ({ op: 'spin' })),
			{ op: 'nothing-of-the-kind' }, { op: 'kv', target: 'x'.repeat(100_000) },
		];
		for (const params of odd) await call('probe/run', params, alice);
		await sleep(1_000);
		assert.strictEqual((await listed('probe')).runtime.state, 'running');
		assert.strictEqual((await call('probe/run', { op: 'me' }, alice)).body?.ok, true);
		assert.strictEqual((await notices(root)).length, 1);
	}, 260_000);

	test('once what made it fail is gone, saving the settings brings it back', async () => {
		assert.strictEqual((await update('initfail', { config: { failInit: false } })).status, 204);
		const plugin = await until(p => p.runtime.state === 'running' && p.usable);
		assert.strictEqual(plugin.error, null);
		assert.strictEqual((await call('initfail/run', { op: 'me' }, alice)).status, 200);
	}, 60_000);
});
