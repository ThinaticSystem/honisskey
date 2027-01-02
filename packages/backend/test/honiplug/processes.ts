/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { signup } from '../utils.js';
import { approvePlugin, call, updatePlugin } from '../resources/honiplug/api.js';
import { startSecondServer } from '../resources/honiplug/second-server.js';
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

	test('本体のイベントは、どちらかの 1 つだけが受け取る', async () => {
		await approvePlugin(root, 'probe');
		const user = await signup({ username: 'suspended' });
		await call('admin/suspend-user', { userId: user.id }, root);
		await new Promise(resolve => setTimeout(resolve, 2000));

		const told: string[] = (await runInSecond('told')).body.value;
		assert.strictEqual(told.filter(json => json.includes(user.id)).length, 1);
	});
});
