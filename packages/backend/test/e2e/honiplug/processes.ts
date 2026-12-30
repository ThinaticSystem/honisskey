/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * Two server processes over one database and one Valkey. Run with HONIPLUG_PLUGINS_DIR naming a directory with
 * `initfail` of `hosttest/make-isolation-plugins.mjs` (its `init` fails while the config value `failInit` is on) and the
 * built `probe`. Needs the built server too (`pnpm build`), which is the second process.
 */
process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, test, vi } from 'vitest';
import { initTestDb, signup } from '../../utils.js';
import { approvePlugin, call, listedPlugin, updatePlugin } from '../../resources/honiplug/api.js';
import { startSecondServer } from '../../resources/honiplug/second-server.js';
import { loadConfig } from '@/config.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

describe('HoniPlug: two server processes', () => {
	const plugins = process.env.HONIPLUG_PLUGINS_DIR!;
	let root: any;
	let other: Awaited<ReturnType<typeof startSecondServer>>;

	beforeAll(async () => {
		root = await signup({ username: 'root' });
		other = await startSecondServer(plugins);
	}, 1000 * 60 * 2);

	afterAll(async () => {
		await other?.stop();
	});

	const listed = (name: string) => listedPlugin(root, name);
	const listedByOther = async (name: string) => (await other.call('admin/plugins/list', {}, root)).body.find((p: any) => p.name === name);
	/** When it is not reached, the end of the other process's log is said */
	const until = (what: () => boolean | Promise<boolean>) =>
		vi.waitFor(async () => assert.ok(await what(), other.output().slice(-4_000)), { timeout: 30_000, interval: 100 });
	const started = (log: string) => log.split('Plugin "initfail" 0.0.1 started in ').length - 1;

	test('what is fixed in one is tried again and started in the other, without a request to it', async () => {
		assert.strictEqual((await approvePlugin(root, 'initfail')).status, 204);
		await until(async () => (await listed('initfail')).runtime.state === 'halted');
		assert.strictEqual(started(other.output()), 0, other.output());
		assert.strictEqual((await updatePlugin(root, 'initfail', { config: { failInit: false } })).status, 204);
		await until(() => started(other.output()) > 0);
		assert.strictEqual((await listedByOther('initfail')).runtime.state, 'running');
		assert.strictEqual((await other.call('initfail/run', { op: 'me' }, root)).status, 200);
		assert.strictEqual((await call('initfail/run', { op: 'me' }, root)).status, 200);
	}, 1000 * 60 * 2);

	test('where the files are gone the data is listed and deleted, and the same files then need a new approval', async () => {
		assert.strictEqual((await approvePlugin(root, 'probe')).status, 204);
		assert.strictEqual((await call('i/plugin-settings/update', { name: 'probe', value: { color: 'green' } }, root)).status, 204);
		assert.strictEqual((await call('probe/run', { op: 'kv', target: 'stored' }, root)).status, 200);

		const redis = new Redis(loadConfig().redis);
		const db = await initTestDb(true);
		// Of a plugin whose id begins the same, of one that was never installed here, and of the one that stays
		for (const id of ['probe-two', 'initfail']) await redis.set(`plugin:${id}:data:k`, 'of another');
		await db.query('INSERT INTO "plugin_user_setting" ("userId", "plugin", "value") VALUES ($1, \'probe-two\', \'{}\')', [root.id]);
		const keysOf = async (id: string) => (await redis.keys(`${redis.options.keyPrefix}plugin:${id}:*`)).length;
		const settingsOf = async (id: string) => Number((await db.query('SELECT count(*) AS "n" FROM "plugin_user_setting" WHERE "plugin" = $1', [id]))[0].n);
		assert.ok(await keysOf('probe') > 0);

		// The same server after its files of `probe` were removed: started again without them
		const without = fs.mkdtempSync(join(tmpdir(), 'plugins-without-'));
		fs.cpSync(join(plugins, 'initfail'), join(without, 'initfail'), { recursive: true });
		await other.stop();
		other = await startSecondServer(without);
		try {
			const names = async () => (await other.call('admin/plugins/list', {}, root)).body.map((p: any) => [p.name, p.installed]);
			assert.deepStrictEqual(await names(), [['initfail', true], ['probe', false], ['probe-two', false]]);
			assert.strictEqual((await other.call('admin/plugins/delete-data', { name: 'probe' }, root)).status, 204);
			assert.deepStrictEqual(await names(), [['initfail', true], ['probe-two', false]]);
			assert.deepStrictEqual([await keysOf('probe'), await settingsOf('probe')], [0, 0]);
			assert.ok(await keysOf('probe-two') === 1 && await keysOf('initfail') >= 1);
			assert.deepStrictEqual([await settingsOf('probe-two'), (await listed('initfail')).approval.status], [1, 'approved']);

			// Where the files are: nothing of it is approved, and nothing of it runs until it is
			const back = await listed('probe');
			assert.deepStrictEqual([back.installed, back.approval.status, back.enabled], [true, 'none', false]);
			assert.strictEqual((await call('probe/run', { op: 'me' }, root)).body?.error?.code, 'PLUGIN_UNAVAILABLE');
			// Also in the process that ran it, which has counted the revocation
			assert.strictEqual((await approvePlugin(root, 'probe')).status, 204);
			assert.strictEqual((await call('probe/run', { op: 'me' }, root)).status, 200);
		} finally {
			redis.disconnect();
			await db.destroy();
			fs.rmSync(without, { recursive: true, force: true });
		}
	}, 1000 * 60 * 3);
});
