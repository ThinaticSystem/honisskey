/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { afterAll, beforeAll, describe, test, vi } from 'vitest';
import { castAsError, initTestDb, signup } from '../utils.js';
import { approvePlugin, call, listedPlugin, updatePlugin } from '../resources/honiplug/api.js';
import type * as misskey from 'misskey-js';

describe('HoniPlug: approval, settings and data', () => {
	let root: misskey.entities.SignupResponse;
	let alice: misskey.entities.SignupResponse;
	let db: Awaited<ReturnType<typeof initTestDb>>;

	beforeAll(async () => {
		root = await signup({ username: 'root' });
		alice = await signup({ username: 'alice' });
		db = await initTestDb(true);
	}, 1000 * 60 * 2);

	afterAll(async () => {
		await db.destroy();
	});

	const run = (op: string, target?: string) => call('probe/run', { op, target }, alice);
	const errorOf = async (request: Promise<{ body: Record<string, unknown> }>) => castAsError((await request).body).error.code;

	test('承認するまで、何も動かず、クライアントにも出ない', async () => {
		const listed = await listedPlugin(root, 'probe');
		assert.strictEqual(listed.state, 'unapproved');
		assert.deepStrictEqual(listed.manifest.server.upstreams[0].baseUrl, '{url}');

		assert.strictEqual(await errorOf(run('hello')), 'HONIPLUG_UNAVAILABLE');
		assert.strictEqual(await errorOf(call('probe/clean-up', {}, alice)), 'HONIPLUG_UNAVAILABLE');
		assert.deepStrictEqual((await call('meta', {})).body.honiPlugClients, []);

		// 有効にするだけでは、承認したことにならない
		await updatePlugin(root, 'probe', { enabled: true });
		assert.strictEqual((await listedPlugin(root, 'probe')).state, 'unapproved');
		assert.strictEqual(await errorOf(run('hello')), 'HONIPLUG_UNAVAILABLE');
	});

	test('読めないプラグインは、理由と一緒に一覧に出る', async () => {
		const listed = await listedPlugin(root, 'broken');
		assert.strictEqual(listed.state, 'invalid');
		assert.match(listed.reason, /admin\/broken\/wipe/);
		assert.strictEqual(await errorOf(updatePlugin(root, 'broken', { enabled: true })), 'NO_SUCH_PLUGIN');
	});

	test('見た物と違うダイジェストでは承認できず、管理者でない人やほかの権限のトークンでは何も変えられない', async () => {
		assert.strictEqual(await errorOf(updatePlugin(root, 'probe', { approvedDigest: '0'.repeat(64) })), 'DIGEST_MISMATCH');

		const { digest } = await listedPlugin(root, 'probe');
		assert.strictEqual((await call('admin/honiplug/update', { id: 'probe', approvedDigest: digest }, alice)).status, 403);

		const { token } = (await call('miauth/gen-token', { session: null, permission: ['write:admin:meta'] }, root)).body;
		assert.strictEqual((await call('admin/honiplug/update', { id: 'probe', approvedDigest: digest }, { token, bearer: true })).status, 403);
		assert.strictEqual((await listedPlugin(root, 'probe')).state, 'unapproved');
	});

	test('承認して有効にすると動き、無効にすると、宣言した後片付けだけが動く', async () => {
		assert.strictEqual((await approvePlugin(root, 'probe')).status, 204);
		assert.strictEqual((await listedPlugin(root, 'probe')).state, 'active');
		assert.deepStrictEqual((await run('hello')).body, { ok: true, value: 'hello' });

		await updatePlugin(root, 'probe', { enabled: false });
		assert.strictEqual((await listedPlugin(root, 'probe')).state, 'disabled');
		assert.strictEqual(await errorOf(run('hello')), 'HONIPLUG_UNAVAILABLE');
		assert.strictEqual((await call('probe/clean-up', {}, alice)).status, 200);

		await updatePlugin(root, 'probe', { enabled: true });
		assert.strictEqual((await run('hello')).status, 200);
	});

	test('中身が変わると、もう一度承認するまで動かない', async () => {
		await db.query('UPDATE "honiplug_state" SET "approvedDigest" = repeat(\'0\', 64) WHERE "id" = \'probe\'');
		assert.strictEqual((await listedPlugin(root, 'probe')).state, 'changed');
		assert.strictEqual(await errorOf(call('probe/clean-up', {}, alice)), 'HONIPLUG_UNAVAILABLE');

		await approvePlugin(root, 'probe');
		assert.strictEqual((await run('hello')).status, 200);
	});

	test('承認を取り消すと、すぐ止まり、承認しただけでは動き出さない', async () => {
		await updatePlugin(root, 'probe', { approvedDigest: null });
		assert.strictEqual(await errorOf(call('probe/clean-up', {}, alice)), 'HONIPLUG_UNAVAILABLE');

		await updatePlugin(root, 'probe', { approvedDigest: (await listedPlugin(root, 'probe')).digest });
		assert.strictEqual((await listedPlugin(root, 'probe')).state, 'disabled');
		await updatePlugin(root, 'probe', { enabled: true });
	});

	test('起動に失敗したプラグインは使えず、理由が一覧に出る', async () => {
		for (const [id, reason] of [['initfail', /init refused/], ['sockets', /./]] as const) {
			assert.strictEqual((await approvePlugin(root, id)).status, 204);
			await vi.waitFor(async () => assert.strictEqual((await listedPlugin(root, id)).state, 'failed'), { timeout: 10000 });
			assert.match((await listedPlugin(root, id)).reason, reason);
		}
		assert.strictEqual(await errorOf(call('initfail/run', {}, alice)), 'HONIPLUG_UNAVAILABLE');
	});

	describe('設定', () => {
		const SECRET = process.env.HONIPLUG_PLUGIN_PROBE__TOKEN!;

		test('既定の値に、管理者の値を重ねて渡す', async () => {
			await updatePlugin(root, 'probe', { config: { greeting: 'hi' } });
			const { value } = (await run('config')).body;
			assert.strictEqual(value.greeting, 'hi');
			assert.strictEqual(value.failInit, false);
		});

		test('秘密の値は、読んでよいと宣言した項目だけがプラグインに渡り、どこにも残らない', async () => {
			const reference = { env: 'HONIPLUG_PLUGIN_PROBE__TOKEN' };
			await updatePlugin(root, 'probe', { config: { servers: [{ password: reference }] } });
			const { value } = (await run('config')).body;
			assert.deepStrictEqual(value.token, reference);
			assert.deepStrictEqual(value.servers, [{ password: SECRET }]);

			const stored = await db.query('SELECT * FROM "honiplug_state"');
			const logs = (await call('admin/show-moderation-logs', { limit: 100 }, root)).body;
			assert.ok(logs.some((log: misskey.entities.ModerationLog) => log.type === 'updateHoniPlug'));
			assert.ok(!JSON.stringify([stored, logs, await listedPlugin(root, 'probe')]).includes(SECRET));
		});

		test.each([
			['秘密の値そのもの', { token: 'typed' }],
			['ほかのプラグインやサーバーの変数', { token: { env: 'PATH' } }],
			['宣言していない項目', { other: 1 }],
			['型が違う値', { greeting: 1 }],
		])('保存できない: %s', async (_, config) => {
			const res = await updatePlugin(root, 'probe', { config });
			assert.strictEqual(res.body.error.code, 'INVALID_CONFIG');
			assert.ok(!JSON.stringify(res.body).includes('typed'));
		});

		test('要る設定が無い間は使えない', async () => {
			await updatePlugin(root, 'probe', { config: { token: { env: 'HONIPLUG_PLUGIN_PROBE__UNSET' } } });
			const listed = await listedPlugin(root, 'probe');
			assert.deepStrictEqual([listed.state, listed.reason], ['unconfigured', 'Not set: token']);
			assert.strictEqual(await errorOf(run('hello')), 'HONIPLUG_UNAVAILABLE');

			await updatePlugin(root, 'probe', { config: {} });
			assert.strictEqual((await run('hello')).status, 200);
		});
	});

	test('ロールのポリシーは、本体のものと同じ所に出て、宣言したとおりにまとまる', async () => {
		assert.strictEqual((await call('admin/meta', {}, root)).body.policies['probe:limit'], 3);
		for (const value of [5, 7]) {
			const role = (await call('admin/roles/create', {
				name: 'limit', description: '', color: null, iconUrl: null, displayOrder: 0, target: 'manual', condFormula: {},
				isPublic: false, isModerator: false, isAdministrator: false, asBadge: false, canEditMembersByModerator: false,
				policies: { 'probe:limit': { useDefault: false, priority: 0, value } },
			}, root)).body;
			assert.strictEqual((await call('admin/roles/assign', { roleId: role.id, userId: alice.id }, root)).status, 204);
		}
		await vi.waitFor(async () => assert.strictEqual((await run('policy')).body.value, 7));
	});

	describe('データの削除', () => {
		test('承認も設定も保存した値も消え、承認し直しても戻らない', async () => {
			await updatePlugin(root, 'probe', { config: { greeting: 'hi' } });
			await run('set', 'kept');
			assert.strictEqual((await run('get')).body.value, 'kept');

			assert.strictEqual((await call('admin/honiplug/delete-data', { id: 'probe' }, root)).status, 204);
			const listed = await listedPlugin(root, 'probe');
			assert.deepStrictEqual([listed.state, listed.enabled, listed.config], ['unapproved', false, {}]);

			await approvePlugin(root, 'probe');
			assert.strictEqual((await run('get')).body.value, null);
		});

		test('ファイルが無いプラグインも一覧に出て、消せる', async () => {
			await db.query('INSERT INTO "honiplug_state" ("id", "dataId") VALUES (\'gone\', \'x\')');
			assert.strictEqual((await listedPlugin(root, 'gone')).state, 'missing');

			assert.strictEqual((await call('admin/honiplug/delete-data', { id: 'gone' }, root)).status, 204);
			assert.strictEqual(await listedPlugin(root, 'gone'), undefined);
			assert.strictEqual(await errorOf(call('admin/honiplug/delete-data', { id: 'gone' }, root)), 'NO_SUCH_PLUGIN');
		});
	});
});
