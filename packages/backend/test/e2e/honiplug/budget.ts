/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * Values over the input budget are refused by every way in, before they are checked against a schema. Run with
 * HONIPLUG_PLUGINS_DIR as for limits.ts (the `probe` plugin). The budgets themselves, what a plugin
 * returns included, are in test/unit/honiplug/budget.ts.
 */
process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { beforeAll, describe, test } from 'vitest';
import { signup } from '../../utils.js';
import { approvePlugin, call } from '../../resources/honiplug/api.js';
import { BUDGET } from '@/core/honiplug/misc/budget.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const { arrayItems, chars, depth } = BUDGET.input;
const items = (count: number) => Array.from({ length: count }, () => 'a');

describe('HoniPlug: budgets of values', () => {
	let root: any;
	let alice: any;

	beforeAll(async () => {
		root = await signup({ username: 'root' });
		alice = await signup({ username: 'budget_alice' });
		assert.strictEqual((await approvePlugin(root, 'probe')).status, 204);
	}, 120_000);

	test('a request body, the fields the endpoint does not declare included', async () => {
		assert.strictEqual((await call('probe/run', { op: 'greeting', more: items(arrayItems) }, alice)).status, 200);
	});

	test.each([
		['a longer list', items(arrayItems + 1)],
		['more characters', 'x'.repeat(chars)],
		['deeper nesting', JSON.parse('['.repeat(depth + 1) + ']'.repeat(depth + 1))],
	])('a request body with %s', async (_, more) => {
		const res = await call('probe/run', { op: 'greeting', more }, alice);

		assert.strictEqual(res.body?.error?.code, 'INVALID_PARAM');
		assert.ok(res.body.error.info.reason);
	});

	test('the settings of a user', async () => {
		const save = (value: unknown) => call('i/plugin-settings/update', { name: 'probe', value }, alice);
		assert.strictEqual((await save({ color: 'x'.repeat(chars) })).body?.error?.info?.reason, `more than ${chars} characters`);
		assert.strictEqual((await save({ color: 'green' })).status, 204);
	});

	test('the values of an admin', async () => {
		const save = (config: unknown) => call('admin/plugins/update', { name: 'probe', config }, root);
		const res = await save({ greeting: 'x'.repeat(chars) });
		assert.strictEqual(res.body?.error?.code, 'INVALID_CONFIG');
		assert.strictEqual(res.body.error.info.reason, `more than ${chars} characters`);
		assert.strictEqual((await save({ greeting: 'hello' })).status, 204);
	});
});
