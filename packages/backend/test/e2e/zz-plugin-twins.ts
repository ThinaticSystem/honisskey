/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * Two plugins that would take the same page path, and have widgets of the same name, on a running server. Run with
 * HONIPLUG_PLUGINS_DIR holding `twin-a` and `twin-b` of `hosttest/fixtures` and HONIPLUG_ALLOW_CLIENT_CODE=1.
 */
process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { beforeAll, describe, test } from 'vitest';
import { api, initTestDb, sendEnvResetRequest, signup } from '../utils.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (path: string, params: any, me?: any) => api(path as never, params as never, me) as Promise<{ status: number; body: any }>;

const CHOICE = { pages: { '/twin': '/twin-b' }, titles: { 'page:/twin': 'page.twinLong', 'widget:clock': 'widget.clockLong' } };

describe('HoniPlug: two plugins with the same page path and widget name', () => {
	let admin: any;
	let user: any;
	let db: Awaited<ReturnType<typeof initTestDb>>;

	const signUp = async () => {
		admin = await signup({ username: 'root' });
		user = await signup({ username: 'twin_user' });
	};

	beforeAll(async () => {
		await sendEnvResetRequest();
		await signUp();
		db = await initTestDb(true);
	}, 1000 * 60 * 2);

	/** The test server drops its database when it starts (NODE_ENV=test): puts back what a real one keeps */
	const restart = async () => {
		const kept: Record<string, unknown>[] = await db.query('SELECT * FROM "plugin_state"');
		await sendEnvResetRequest();
		for (const row of kept) {
			const columns = Object.keys(row);
			const values = columns.map(column => typeof row[column] === 'object' && row[column] !== null ? JSON.stringify(row[column]) : row[column]);
			await db.query(`INSERT INTO "plugin_state" (${columns.map(column => `"${column}"`).join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`, values);
		}
		await signUp();
	};

	const listed = async (name: string) => {
		const res = await call('admin/plugins/list', {}, admin);
		assert.strictEqual(res.status, 200, JSON.stringify(res.body));
		return (res.body as any[]).find(plugin => plugin.name === name);
	};
	const update = async (name: string, params: Record<string, unknown>, me = admin) => {
		const res = await call('admin/plugins/update', { name, ...params }, me);
		return { status: res.status, code: res.body?.error?.code as string | undefined };
	};
	const approve = async (name: string) => update(name, { enabled: true, declarationDigest: (await listed(name)).declarationDigest });
	/** As a visitor: without a token */
	const clients = async () => (await call('meta', { detail: true })).body.pluginClients as any[];
	const boot = async () => Object.fromEntries((await clients()).map(entry => [entry.id, { pages: entry.pages, widgets: entry.widgets }]));
	const logged = async () => ((await call('admin/show-moderation-logs', { type: 'updatePlugin', limit: 100 }, admin)).body as any[]).reverse().map(row => row.info);

	const NAVIGATION = { a: { before: 'games', policies: ['canTwin'] }, b: { before: 'games' } };
	const page = (twin: 'a' | 'b', as: string, title = 'page.twin') => [{ path: '/twin', as, title, navigation: NAVIGATION[twin] }];
	const widgets = (twin: 'a' | 'b', title = 'widget.clock') => [{ name: 'clock', title, page: '/twin', ...(twin === 'a' ? { policies: ['canTwin'] } : {}) }];
	const taken = { kind: 'pagePathTaken', path: '/twin', by: 'twin-a', as: '/twin', free: ['/twin-b'] };
	const defaults = { 'twin-a': { pages: page('a', '/twin'), widgets: widgets('a') }, 'twin-b': { pages: [], widgets: widgets('b') } };
	const chosen = { 'twin-a': defaults['twin-a'], 'twin-b': { pages: page('b', '/twin-b', 'page.twinLong'), widgets: widgets('b', 'widget.clockLong') } };

	test('both approved: the overlap and the free choices are listed', async () => {
		assert.strictEqual((await approve('twin-a')).status, 204);
		assert.strictEqual((await approve('twin-b')).status, 204);
		const [a, b] = [await listed('twin-a'), await listed('twin-b')];
		assert.deepStrictEqual([a.problems, b.problems], [[], [taken]]);
		assert.deepStrictEqual(b.client.pages, [{ path: '/twin', alternatives: ['/twin-b'], titles: ['page.twin', 'page.twinLong'], navigation: NAVIGATION.b }]);
		assert.deepStrictEqual(b.client.widgets, [{ name: 'clock', titles: ['widget.clock', 'widget.clockLong'], page: '/twin' }]);
		assert.strictEqual(b.texts['en-US'].names['widget.clockLong'], 'Clock (twin B)');
		assert.deepStrictEqual(b.placement, {});
		assert.match(b.placementDigest, /^[0-9a-f]{64}$/);
		assert.deepStrictEqual(await boot(), defaults);
	});

	test('choosing another path lists both, each at its own, without approving again', async () => {
		const before = await listed('twin-b');
		const logs = (await logged()).length;
		assert.strictEqual((await update('twin-b', { placement: CHOICE, placementDigest: before.placementDigest })).status, 204);
		assert.deepStrictEqual(await boot(), chosen);
		const after = await listed('twin-b');
		assert.deepStrictEqual([after.problems, after.placement, after.approval.status, after.declarationDigest], [[], CHOICE, 'approved', before.declarationDigest]);
		assert.notStrictEqual(after.placementDigest, before.placementDigest);
		assert.deepStrictEqual((await logged()).slice(logs), [{ pluginName: 'twin-b', version: '1.0.0', changes: ['placement'], placement: { before: {}, after: CHOICE } }]);
		// The same choice again changes nothing
		assert.strictEqual((await update('twin-b', { placement: CHOICE })).status, 204);
		assert.strictEqual((await logged()).length, logs + 1);
	});

	test('a server started again opens them at the same paths', async () => {
		await restart();
		assert.deepStrictEqual(await boot(), chosen);
		assert.deepStrictEqual((await listed('twin-b')).placement, CHOICE);
	}, 1000 * 60 * 2);

	test('refused: what is not offered, an old mark, and someone who is not an administrator', async () => {
		const { placementDigest } = await listed('twin-b');
		for (const placement of [
			{ pages: { '/twin': '/elsewhere' } },
			{ pages: { '/twin': '/twin-a' } },
			{ pages: { '/other': '/twin-b' } },
			{ titles: { 'widget:clock': 'page.twin' } },
			{ titles: { 'widget:other': 'widget.clock' } },
		]) {
			assert.deepStrictEqual(await update('twin-b', { placement }), { status: 400, code: 'INVALID_PLACEMENT' }, JSON.stringify(placement));
		}
		assert.strictEqual((await update('twin-b', { placement: { order: 1 } })).code, 'INVALID_PARAM');
		assert.deepStrictEqual(await update('twin-b', { placement: {}, placementDigest: 'old' }), { status: 400, code: 'PLACEMENT_CHANGED' });
		assert.strictEqual((await update('twin-b', { placement: {}, placementDigest }, user)).status, 403);
		assert.deepStrictEqual(await boot(), chosen);
		assert.deepStrictEqual((await listed('twin-b')).placement, CHOICE);
	});

	test('of saves made over the same mark, one is written', async () => {
		const { placementDigest } = await listed('twin-a');
		const results = await Promise.all(['page.twin', 'page.twinLong'].map(title =>
			update('twin-a', { placement: { titles: { 'page:/twin': title } }, placementDigest })));
		assert.deepStrictEqual(results.map(result => result.status).sort(), [204, 400]);
		assert.strictEqual(results.find(result => result.status === 400)!.code, 'PLACEMENT_CHANGED');
		assert.strictEqual((await update('twin-a', { placement: {} })).status, 204);
	});

	test('a stored value that is no longer offered is treated as not chosen', async () => {
		await db.query('UPDATE "plugin_state" SET "placement" = $1 WHERE "name" = $2', [JSON.stringify({ pages: { '/twin': '/gone' }, titles: { 'widget:clock': 'widget.clockLong' } }), 'twin-b']);
		const b = await listed('twin-b');
		assert.deepStrictEqual([b.placement, b.problems], [{ titles: { 'widget:clock': 'widget.clockLong' } }, [taken]]);
		assert.deepStrictEqual((await boot())['twin-b'], { pages: [], widgets: widgets('b', 'widget.clockLong') });
		// The mark is of what is stored, so a save over it goes through
		assert.strictEqual((await update('twin-b', { placement: CHOICE, placementDigest: b.placementDigest })).status, 204);
		assert.deepStrictEqual(await boot(), chosen);
	});

	test('a plugin that is turned off keeps its choices and can be chosen for', async () => {
		assert.strictEqual((await update('twin-b', { enabled: false })).status, 204);
		assert.deepStrictEqual(await boot(), chosen);
		assert.strictEqual((await update('twin-b', { placement: {} })).status, 204);
		assert.deepStrictEqual(await boot(), defaults);
		assert.strictEqual((await update('twin-b', { placement: CHOICE, enabled: true, declarationDigest: (await listed('twin-b')).declarationDigest })).status, 204);
		assert.deepStrictEqual(await boot(), chosen);
	});

	test('refused for a plugin that is not approved, and an old mark never keeps one from being revoked', async () => {
		assert.strictEqual((await update('twin-a', { revoke: true, placementDigest: 'old' })).status, 204);
		assert.deepStrictEqual(await update('twin-a', { placement: {} }), { status: 400, code: 'PLUGIN_NOT_APPROVED' });
		assert.deepStrictEqual(await boot(), { 'twin-b': chosen['twin-b'] });
		// Approving and choosing in one request
		assert.strictEqual((await update('twin-a', { placement: { pages: { '/twin': '/twin-a' } }, enabled: true, declarationDigest: (await listed('twin-a')).declarationDigest })).status, 204);
		assert.deepStrictEqual((await boot())['twin-a'].pages, page('a', '/twin-a'));
	});

	/** By plugin, the `order` of `pluginClients`; a plugin that has none is left out */
	const orders = async () => Object.fromEntries((await clients()).flatMap(entry => 'order' in entry ? [[entry.id, entry.order]] : []));
	/** The mark of the order, which every entry of the list carries */
	const orderDigest = async (): Promise<string> => {
		const res = await call('admin/plugins/list', {}, admin);
		const marks = [...new Set((res.body as any[]).map(plugin => plugin.orderDigest))];
		assert.strictEqual(marks.length, 1);
		assert.match(marks[0], /^[0-9a-f]{64}$/);
		return marks[0];
	};
	const reorder = async (ids: string[], mark: string, me = admin) => {
		const res = await call('admin/plugins/reorder', { ids, orderDigest: mark }, me);
		return { status: res.status, code: res.body?.error?.code as string | undefined };
	};

	test('no order until an admin gives one', async () => {
		assert.deepStrictEqual(await orders(), {});
		assert.ok(!('order' in (await listed('twin-a')).placement));
		await orderDigest();
	});

	test('an order is written for every plugin at once, told to clients, and recorded', async () => {
		const before = await orderDigest();
		const logs = (await logged()).length;
		const marks = [(await listed('twin-a')).placementDigest, (await listed('twin-b')).placementDigest];
		assert.strictEqual((await reorder(['twin-b', 'twin-a'], before)).status, 204);
		assert.deepStrictEqual(await orders(), { 'twin-a': 1, 'twin-b': 0 });
		assert.deepStrictEqual([(await listed('twin-a')).placement.order, (await listed('twin-b')).placement], [1, { ...CHOICE, order: 0 }]);
		assert.notStrictEqual(await orderDigest(), before);
		// It is no part of the choices of one plugin, so their marks stay
		assert.deepStrictEqual([(await listed('twin-a')).placementDigest, (await listed('twin-b')).placementDigest], marks);
		assert.deepStrictEqual((await logged()).slice(logs), [
			{ pluginName: 'twin-b', version: '1.0.0', changes: ['placement'], placement: { before: {}, after: { order: 0 } } },
			{ pluginName: 'twin-a', version: '1.0.0', changes: ['placement'], placement: { before: {}, after: { order: 1 } } },
		]);
		// The same order again writes and records nothing
		assert.strictEqual((await reorder(['twin-b', 'twin-a'], await orderDigest())).status, 204);
		assert.strictEqual((await logged()).length, logs + 2);
	});

	test('saving the choices of a plugin keeps the order, also over a mark read before the reorder', async () => {
		const { placementDigest } = await listed('twin-b');
		assert.strictEqual((await reorder(['twin-a', 'twin-b'], await orderDigest())).status, 204);
		const logs = (await logged()).length;
		assert.strictEqual((await update('twin-b', { placement: {}, placementDigest })).status, 204);
		assert.deepStrictEqual(await orders(), { 'twin-a': 0, 'twin-b': 1 });
		assert.strictEqual((await update('twin-b', { placement: CHOICE, placementDigest: (await listed('twin-b')).placementDigest })).status, 204);
		assert.deepStrictEqual(await orders(), { 'twin-a': 0, 'twin-b': 1 });
		assert.deepStrictEqual((await logged()).slice(logs).map(entry => entry.placement), [{ before: CHOICE, after: {} }, { before: {}, after: CHOICE }]);
	});

	test('of two admins who reorder over one mark, one is refused and nothing of it is written', async () => {
		const mark = await orderDigest();
		const results = await Promise.all([reorder(['twin-b', 'twin-a'], mark), reorder(['twin-b', 'twin-a'], mark)]);
		assert.deepStrictEqual(results.map(result => result.status).sort(), [204, 400]);
		assert.strictEqual(results.find(result => result.status === 400)!.code, 'ORDER_CHANGED');
		assert.deepStrictEqual(await reorder(['twin-a', 'twin-b'], mark), { status: 400, code: 'ORDER_CHANGED' });
		assert.deepStrictEqual(await orders(), { 'twin-a': 1, 'twin-b': 0 });
	});

	test('refused: not every plugin once, not an administrator, and a token without the permission', async () => {
		const mark = await orderDigest();
		for (const ids of [[], ['twin-a'], ['twin-a', 'twin-a'], ['twin-a', 'twin-b', 'other'], ['twin-a', 'other']]) {
			assert.deepStrictEqual(await reorder(ids, mark), { status: 400, code: 'INVALID_ORDER' }, JSON.stringify(ids));
		}
		assert.strictEqual((await reorder(['twin-a', 'twin-b'], mark, user)).status, 403);
		const token = await call('miauth/gen-token', { session: null, name: 'reader', permission: ['read:admin:plugins'] }, admin);
		assert.strictEqual((await reorder(['twin-a', 'twin-b'], mark, { token: token.body.token })).status, 403);
		assert.deepStrictEqual(await orders(), { 'twin-a': 1, 'twin-b': 0 });
	});

	test('a plugin that is revoked leaves the order, and the mark of before is refused', async () => {
		const mark = await orderDigest();
		assert.strictEqual((await update('twin-a', { revoke: true })).status, 204);
		assert.notStrictEqual(await orderDigest(), mark);
		assert.deepStrictEqual(await reorder(['twin-b'], mark), { status: 400, code: 'ORDER_CHANGED' });
		assert.strictEqual((await reorder(['twin-b'], await orderDigest())).status, 204);
		assert.deepStrictEqual(await orders(), { 'twin-b': 0 });
	});
});
