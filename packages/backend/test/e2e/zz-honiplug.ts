/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * Checks of HoniPlug's own limits. Needs HONIPLUG_PLUGINS_DIR holding the `probe` and `herald` plugins of
 * plugin-sources/plugins and two deliberately broken plugin directories (`broken`, `badadmin`): scripts/test_plugins.mjs
 * makes it.
 */
process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, test, vi } from 'vitest';
import { api, connectStream, createAppToken, signup } from '../utils.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (path: string, params: any, me?: any) => api(path as never, params as never, me) as Promise<{ status: number; body: any }>;

describe('HoniPlug', () => {
	let root: any;
	let alice: any;
	let bob: any;
	/** The upstream of `herald` */
	const bell = createServer((_, response) => response.end('{}'));
	let bellUrl: string;

	beforeAll(async () => {
		root = await signup({ username: 'root' });
		alice = await signup({ username: 'host_alice' });
		bob = await signup({ username: 'host_bob' });
		await new Promise<void>(resolve => bell.listen(0, '127.0.0.1', resolve));
		bellUrl = `http://127.0.0.1:${(bell.address() as AddressInfo).port}/v1`;
	}, 1000 * 60 * 2);

	afterAll(() => {
		bell.closeAllConnections();
		bell.close();
	});

	/** Turns a plugin on the way an admin screen does: with the digest of what it showed */
	const enable = async (name: string, config?: Record<string, unknown>) => {
		const declarationDigest = (await call('admin/plugins/list', {}, root)).body.find((p: any) => p.name === name).declarationDigest;
		return call('admin/plugins/update', { name, enabled: true, declarationDigest, ...(config === undefined ? {} : { config }) }, root);
	};

	const probe = async (op: string, me: any, target?: string) => {
		const res = await call('probe/run', { op, ...(target === undefined ? {} : { target }) }, me);
		assert.strictEqual(res.status, 200, JSON.stringify(res.body));
		return res.body as { ok: boolean; value?: any; error?: string };
	};

	test('a broken plugin is listed with its reason, and the server runs without it', async () => {
		const res = await call('admin/plugins/list', {}, root);
		assert.strictEqual(res.status, 200);
		const byName = Object.fromEntries(res.body.map((p: any) => [p.name, p]));
		assert.match(byName.broken.error, /invalid manifest/);
		assert.match(byName.badadmin.error, /must require a moderator/);
		assert.strictEqual(byName.broken.usable, false);
		assert.strictEqual((await call('admin/badadmin/wipe', {}, root)).status, 404);
		assert.strictEqual((await call('i', {}, root)).status, 200);
	});

	test('a plugin is off until an admin turns it on, and only an admin can', async () => {
		const off = await call('probe/run', { op: 'greeting' }, alice);
		assert.strictEqual(off.body.error.code, 'PLUGIN_UNAVAILABLE');
		assert.strictEqual((await call('admin/plugins/update', { name: 'probe', enabled: true }, alice)).status, 403);
		assert.strictEqual((await call('admin/plugins/list', {}, alice)).status, 403);
		assert.strictEqual((await enable('probe')).status, 204);
		assert.deepStrictEqual(await probe('greeting', alice), { ok: true, value: 'hello' });
	});

	test('admin values are layered on the defaults; a secret is only a reference to this plugin\'s variables', async () => {
		for (const config of [{ token: 'literal-value' }, { token: { env: 'PATH' } }, { token: { env: 'HONIPLUG_PLUGIN_HERALD__TOKEN' } }, { greeting: 1 }, { unknown: true }]) {
			const res = await call('admin/plugins/update', { name: 'probe', config }, root);
			assert.strictEqual(res.body?.error?.code, 'INVALID_CONFIG', JSON.stringify(config));
		}
		assert.strictEqual((await call('admin/plugins/update', { name: 'probe', config: { greeting: 'hi' } }, root)).status, 204);
		assert.deepStrictEqual(await probe('greeting', alice), { ok: true, value: 'hi' });
	});

	test('the component cannot name users outside the request', async () => {
		assert.strictEqual((await probe('send-to-caller', alice)).ok, true);
		assert.match((await probe('send-to-target', alice, bob.id)).error!, /outside the declared scope/);
		assert.deepStrictEqual(await probe('lite-of-target', alice, bob.id), { ok: true, value: 0 });
		assert.deepStrictEqual(await probe('visible-target', alice, bob.id), { ok: true, value: 0 });
		assert.deepStrictEqual(await probe('exists-target', alice, bob.id), { ok: true, value: false });
		assert.match((await probe('settings-of-target', alice, bob.id)).error!, /outside the scope/);
		// bob has used the plugin, but it declared no endpoint that makes its callers reachable
		await probe('greeting', bob);
		assert.strictEqual((await probe('send-to-target', alice, bob.id)).ok, false);
	});

	test('no moderation log, no undeclared upstream, no Node globals', async () => {
		assert.match((await probe('moderation-log', root, alice.id)).error!, /undeclared moderation log type/);
		assert.match((await probe('http-undeclared', alice)).error!, /not an upstream declared/);
		assert.deepStrictEqual((await probe('sandbox', alice)).value, { process: 'undefined', require: 'undefined', webSocket: 'undefined' });
		assert.deepStrictEqual(await probe('kv', alice, 'stored'), { ok: true, value: 'stored' });
	});

	test('an app token needs the plugin\'s own permission', async () => {
		const without = await createAppToken(alice, ['write:account']);
		assert.strictEqual((await call('probe/run', { op: 'greeting' }, { token: without })).status, 403);
		const withPermission = await createAppToken(alice, ['write:plugin:probe'] as never);
		assert.strictEqual((await call('probe/run', { op: 'greeting' }, { token: withPermission })).status, 200);
	});

	test('per-user settings are stored by the host and appear in `i`', async () => {
		const before = await call('i', {}, alice);
		assert.deepStrictEqual(before.body.pluginSettings.probe, { color: 'blue' });
		assert.strictEqual((await call('i/plugin-settings/update', { name: 'probe', value: { color: 'red' } }, alice)).status, 204);
		assert.deepStrictEqual((await call('i/plugin-settings/show', { name: 'probe' }, alice)).body, { color: 'red' });
		assert.deepStrictEqual((await call('i', {}, alice)).body.pluginSettings.probe, { color: 'red' });
		assert.deepStrictEqual((await call('i', {}, bob)).body.pluginSettings.probe, { color: 'blue' });
		assert.deepStrictEqual(await probe('settings-of-caller', alice), { ok: true, value: { color: 'red' } });
		assert.strictEqual((await call('i/plugin-settings/update', { name: 'probe', value: { junk: 'x' } }, alice)).body.error.code, 'INVALID_SETTINGS');
		// The settings of a plugin that is not turned on cannot be reached
		const invalid = () => call('i/plugin-settings/update', { name: 'herald', value: { every: 0 } }, alice);
		assert.strictEqual((await invalid()).body.error.code, 'NO_SUCH_PLUGIN');
		assert.strictEqual((await enable('herald')).status, 204);
		assert.strictEqual((await invalid()).body.error.code, 'INVALID_SETTINGS');
	});

	/** A new user who has joined `herald`, and what everyone is told of users who are gone */
	const joinedAndWatched = async (username: string) => {
		await enable('herald', { baseUrl: bellUrl });
		const user = await signup({ username });
		assert.strictEqual((await call('herald/join', {}, user)).status, 200);
		const messages: any[] = [];
		const ws = await connectStream(root, 'herald:news' as never, message => messages.push(message));
		const told = () => messages.filter(message => message.type === 'gone' && message.body.userId === user.id).length;
		const toldOnce = async () => {
			await vi.waitFor(() => assert.ok(told() > 0));
			await new Promise(resolve => setTimeout(resolve, 1500));
			assert.strictEqual(told(), 1);
			ws.close();
		};
		return { user, toldOnce };
	};

	test('a suspension reaches the plugin once', async () => {
		const { user, toldOnce } = await joinedAndWatched('host_carol');
		await call('admin/suspend-user', { userId: user.id }, root);
		await toldOnce();
	});

	test('an unreachable upstream is reported as the declared error, not as an internal one', async () => {
		await call('admin/plugins/update', { name: 'herald', config: { baseUrl: 'http://127.0.0.1:1/v1' } }, root);
		const res = await call('herald/join', {}, alice);
		assert.strictEqual(res.status, 400, JSON.stringify(res.body));
		assert.strictEqual(res.body.error.code, 'HERALD_UNAVAILABLE');
	});

	test('an account deletion reaches the plugin once', async () => {
		const { user, toldOnce } = await joinedAndWatched('host_dave');
		assert.strictEqual((await call('admin/accounts/delete', { userId: user.id }, root)).status, 204);
		await toldOnce();
	});

	test('a revocation ends the subscriptions of the plugin\'s channels; one made after a new approval gets its events', async () => {
		await enable('herald', { baseUrl: bellUrl });
		const before: any[] = [];
		const old = await connectStream(root, 'herald:news' as never, message => before.push(message));
		assert.strictEqual((await call('admin/plugins/update', { name: 'herald', revoke: true }, root)).status, 204);
		const { user, toldOnce } = await joinedAndWatched('host_erin');
		await call('admin/suspend-user', { userId: user.id }, root);
		await toldOnce();
		assert.deepStrictEqual(before.filter(message => message.body.userId === user.id), []);
		old.close();
	});

	test('an instance that stops answering is replaced, and the next calls work', async () => {
		const stuck = await call('probe/run', { op: 'spin' }, alice);
		assert.strictEqual(stuck.status, 500);
		for (let i = 0; i < 8; i++) assert.strictEqual((await probe('greeting', alice)).value, 'hi');
	}, 90_000);
});
