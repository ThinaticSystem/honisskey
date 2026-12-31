/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { afterAll, beforeAll, describe, test, vi } from 'vitest';
import { signup } from '../../utils.js';
import { approvePlugin, call, listedPlugin, updatePlugin } from '../../resources/honiplug/api.js';
import { startSecondServer } from '../../resources/honiplug/second-server.js';
import type * as misskey from 'misskey-js';

describe('HoniPlug: a server of two processes', () => {
	let root: misskey.entities.SignupResponse;
	let second: Awaited<ReturnType<typeof startSecondServer>>;

	beforeAll(async () => {
		root = await signup({ username: 'root' });
		second = await startSecondServer();
	}, 1000 * 60 * 2);

	afterAll(async () => {
		await second.stop();
	});

	const runInSecond = async (op: string) => await second.call('probe/run', { op }, root);

	test('片方で承認や取り消しをすると、もう片方にもすぐ効く', async () => {
		assert.strictEqual((await runInSecond('hello')).body.error.code, 'HONIPLUG_UNAVAILABLE');
		await approvePlugin(root, 'probe');
		assert.strictEqual((await runInSecond('hello')).body.value, 'hello');

		// 動いている途中の呼び出しも終わる
		const spinning = runInSecond('spin');
		await new Promise(resolve => setTimeout(resolve, 500));
		await updatePlugin(root, 'probe', { approvedDigest: null });
		assert.strictEqual((await spinning).status, 500);
		assert.strictEqual((await runInSecond('hello')).body.error.code, 'HONIPLUG_UNAVAILABLE');
	});

	test('起動に失敗したプラグインの設定を片方で直すと、もう片方でも動く', async () => {
		await approvePlugin(root, 'initfail');
		await vi.waitFor(async () => {
			assert.strictEqual((await listedPlugin(root, 'initfail')).state, 'failed');
			assert.strictEqual((await second.call('initfail/run', {}, root)).body.error.code, 'HONIPLUG_UNAVAILABLE');
		}, { timeout: 10000 });

		await updatePlugin(root, 'initfail', { config: { failInit: false } });
		await vi.waitFor(async () => {
			assert.strictEqual((await call('initfail/run', {}, root)).status, 200);
			assert.strictEqual((await second.call('initfail/run', {}, root)).status, 200);
		}, { timeout: 10000 });
	});

	test('本体のイベントは、どちらかの 1 つだけが受け取る', async () => {
		await approvePlugin(root, 'probe');
		const user = await signup({ username: 'suspended' });
		await call('admin/suspend-user', { userId: user.id }, root);
		await new Promise(resolve => setTimeout(resolve, 2000));

		const told: string[] = (await runInSecond('told')).body.value;
		assert.strictEqual(told.filter(json => json.includes(user.id)).length, 1);
	});
});
