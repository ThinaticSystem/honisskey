/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * Two server processes over one database and one Valkey. Run with HONIPLUG_PLUGINS_DIR naming a directory with
 * `initfail` of `hosttest/make-fix-plugins.mjs` (its `init` fails while the config value `failInit` is on) and the
 * built `probe`. Needs the built server too (`pnpm build`), which is the second process.
 */
process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { api, signup } from '../utils.js';
import { startSecondServer } from '../resources/second-server.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (path: string, params: any, me?: any) => api(path as never, params as never, me) as Promise<{ status: number; body: any }>;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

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

	const listed = async (name: string) => (await call('admin/plugins/list', {}, root)).body.find((p: any) => p.name === name);
	const listedByOther = async (name: string) => (await other.call('admin/plugins/list', {}, root)).body.find((p: any) => p.name === name);
	const until = async (what: () => boolean | Promise<boolean>, or: () => string) => {
		for (let i = 0; i < 300; i++) {
			if (await what()) return;
			await sleep(100);
		}
		assert.fail(`not reached: ${or()}`);
	};
	const started = (log: string) => log.split('Plugin "initfail" 0.0.1 started in ').length - 1;

	test('what is fixed in one is tried again and started in the other, without a request to it', async () => {
		const { declarationDigest } = await listed('initfail');
		assert.strictEqual((await call('admin/plugins/update', { name: 'initfail', enabled: true, declarationDigest }, root)).status, 204);
		await until(async () => (await listed('initfail')).runtime.state === 'halted', other.output);
		assert.strictEqual(started(other.output()), 0, other.output());
		assert.strictEqual((await call('admin/plugins/update', { name: 'initfail', config: { failInit: false } }, root)).status, 204);
		await until(() => started(other.output()) > 0, () => other.output().slice(-4_000));
		assert.strictEqual((await listedByOther('initfail')).runtime.state, 'running');
		assert.strictEqual((await other.call('initfail/run', { op: 'me' }, root)).status, 200);
		assert.strictEqual((await call('initfail/run', { op: 'me' }, root)).status, 200);
	}, 1000 * 60 * 2);
});
