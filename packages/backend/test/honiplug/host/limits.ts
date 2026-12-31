/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { createServer } from 'node:http';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { signup } from '../../utils.js';
import { approvePlugin, call } from '../../resources/honiplug/api.js';
import type * as misskey from 'misskey-js';

describe('HoniPlug: what the code of a plugin is kept from', () => {
	let root: misskey.entities.SignupResponse;
	let alice: misskey.entities.SignupResponse;
	let bob: misskey.entities.SignupResponse;
	let carol: misskey.entities.SignupResponse;

	const requests: { url?: string; authorization?: string }[] = [];
	const upstream = createServer((request, response) => {
		requests.push({ url: request.url, authorization: request.headers.authorization });
		if (request.url === '/up/moved') response.writeHead(302, { location: 'http://127.0.0.1:18999/elsewhere' });
		response.end(request.url === '/up/large' ? 'x'.repeat(5 * 1024 * 1024) : 'answer');
	});

	beforeAll(async () => {
		await new Promise<void>(resolve => upstream.listen(18999, '127.0.0.1', resolve));
		root = await signup({ username: 'root' });
		alice = await signup({ username: 'alice' });
		bob = await signup({ username: 'bob' });
		carol = await signup({ username: 'carol' });
		await approvePlugin(root, 'probe');
		await call('probe/join', {}, bob);
	}, 1000 * 60 * 2);

	afterAll(() => {
		upstream.close();
	});

	const run = async (params: Record<string, unknown>, me = alice, path = 'probe/run') => (await call(path, params, me)).body;

	test('通信できるのは宣言した先だけで、秘密のヘッダーはホストが付ける', async () => {
		const send = (path: string) => run({ op: 'http', url: `http://127.0.0.1:18999/${path}` });
		assert.deepStrictEqual((await send('up/x')).value, { status: 200, body: 'answer' });
		assert.strictEqual((await send('up/moved')).value.status, 302);
		assert.strictEqual((await send('up/large')).ok, false);

		for (const path of ['other', 'upper', 'up/../other', 'up/..%2fother', 'up/..%5cother', 'up/%2e%2e/other']) {
			assert.strictEqual((await send(path)).ok, false, path);
		}
		assert.strictEqual((await run({ op: 'http', url: 'http://127.0.0.1:18999@example.com/up/x' })).ok, false);

		assert.deepStrictEqual(requests, ['/up/x', '/up/moved', '/up/large'].map(url => ({ url, authorization: `Bearer ${process.env.HONIPLUG_PLUGIN_PROBE__TOKEN}` })));
	});

	test('サーバーや Node.js の物には触れない', async () => {
		assert.deepStrictEqual((await run({ op: 'globals' })).value, []);
	});

	test('指せる人は、呼んだ本人、引数に出た人、宣言した時間の内に使った人だけ', async () => {
		const seen = { exists: true, visible: 1, lite: 1 };
		const unseen = { exists: false, visible: 0, lite: 0 };
		assert.deepStrictEqual((await run({ op: 'users', target: alice.id })).value, seen);
		assert.deepStrictEqual((await run({ op: 'users', target: bob.id })).value, seen);
		assert.deepStrictEqual((await run({ op: 'users', target: carol.id })).value, unseen);
		assert.deepStrictEqual((await run({ op: 'users', target: carol.id }, alice, 'probe/about')).value, seen);
	});

	test('送れる人は、宣言した範囲の人だけ', async () => {
		const send = async (type: string, to: misskey.entities.SignupResponse) => (await run({ op: 'send-user-event', type, target: to.id })).ok;
		assert.strictEqual(await send('ping', bob), true);
		assert.strictEqual(await send('ping', carol), false);
		assert.strictEqual(await send('pingCaller', alice), true);
		assert.strictEqual(await send('pingCaller', bob), false);
		assert.strictEqual(await send('undeclared', alice), false);

		assert.strictEqual((await run({ op: 'publish', target: carol.id })).ok, false);
		assert.strictEqual((await run({ op: 'publish-to', to: carol.id, target: alice.id })).ok, false);
		assert.strictEqual((await run({ op: 'publish-to', to: bob.id, target: alice.id, type: 'plain' })).ok, false);
		assert.strictEqual((await run({ op: 'publish-much' })).ok, false);
	});

	test('モデログに書けるのは、モデレーター向けの API の中だけ', async () => {
		assert.strictEqual((await run({ op: 'moderation-log', target: bob.id }, root)).ok, false);
		assert.strictEqual((await run({ op: 'moderation-log', target: bob.id }, root, 'admin/probe/log')).ok, true);
		const [log] = (await call('admin/show-moderation-logs', { type: 'probe:checked' }, root)).body;
		assert.deepStrictEqual([log.userId, log.info.userId, log.info.userUsername], [root.id, bob.id, 'bob']);
	});

	test('メモリーは 256 MiB まで', async () => {
		const { value } = await run({ op: 'grow' });
		assert.ok(value > 0 && value < 256, `${value}`);
	});

	test('答えない呼び出しは終わらせ、混んでいる間は断り、また動く', async () => {
		const spinning = Array.from({ length: 4 }, () => call('probe/run', { op: 'spin' }, alice));
		await new Promise(resolve => setTimeout(resolve, 3000));
		const refused = await call('probe/run', { op: 'hello' }, bob);
		assert.deepStrictEqual([refused.status, refused.body.error.code], [503, 'HONIPLUG_BUSY']);

		for (const { status } of await Promise.all(spinning)) assert.strictEqual(status, 500);
		assert.strictEqual((await run({ op: 'hello' }, bob)).value, 'hello');
	}, 1000 * 60);
});
