/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as assert from 'node:assert';
import { approvePlugin, call, signup, test } from 'honiplug-test/server';

test('greets who is signed in, once an admin has approved it', async () => {
	const admin = await signup({ username: 'admin' });
	assert.notStrictEqual((await call('hello/greet', {}, admin)).status, 200);

	await approvePlugin(admin, 'hello');
	assert.deepStrictEqual((await call('hello/greet', {}, admin)).body, { greeting: 'こんにちは' });
});
