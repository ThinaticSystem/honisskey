/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * Values over the input budget are refused by every way in, before they are checked against a schema. Run with
 * MISSKEY_PLUGINS_DIR as for zz-plugin-host.ts (the `probe` plugin). The budgets themselves, what a plugin
 * returns included, are in test/unit/plugin-budget.ts.
 */
process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { beforeAll, describe, test } from 'vitest';
import { api, signup } from '../utils.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (path: string, params: any, me?: any) => api(path as never, params as never, me) as Promise<{ status: number; body: any }>;
const items = (count: number) => Array.from({ length: count }, () => 'a');

describe('plugin host: budgets of values', () => {
	let root: any;
	let alice: any;

	beforeAll(async () => {
		root = await signup({ username: 'root' });
		alice = await signup({ username: 'budget_alice' });
		const declarationDigest = (await call('admin/plugins/list', {}, root)).body.find((p: any) => p.name === 'probe').declarationDigest;
		assert.strictEqual((await call('admin/plugins/update', { name: 'probe', enabled: true, declarationDigest }, root)).status, 204);
	}, 120_000);

	test('a request body, the fields the endpoint does not declare included', async () => {
		assert.strictEqual((await call('probe/run', { op: 'greeting', more: items(1024) }, alice)).status, 200);
		for (const more of [items(1025), 'x'.repeat(128 * 1024), JSON.parse('['.repeat(20) + ']'.repeat(20))]) {
			const res = await call('probe/run', { op: 'greeting', more }, alice);
			assert.strictEqual(res.body?.error?.code, 'INVALID_PARAM');
			assert.ok(res.body.error.info.reason);
		}
	});

	test('the settings of a user', async () => {
		const save = (value: unknown) => call('i/plugin-settings/update', { name: 'probe', value }, alice);
		assert.strictEqual((await save({ color: 'x'.repeat(128 * 1024) })).body?.error?.info?.reason, 'more than 131072 characters');
		assert.strictEqual((await save({ color: 'green' })).status, 204);
	});

	test('the values of an admin', async () => {
		const save = (config: unknown) => call('admin/plugins/update', { name: 'probe', config }, root);
		const res = await save({ greeting: 'x'.repeat(128 * 1024) });
		assert.strictEqual(res.body?.error?.code, 'INVALID_CONFIG');
		assert.strictEqual(res.body.error.info.reason, 'more than 131072 characters');
		assert.strictEqual((await save({ greeting: 'hello' })).status, 204);
	});
});
