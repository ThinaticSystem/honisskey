/*
 * Checks of the plugin host's own limits. Needs `plugins/{mogomogo,probe}` built from results/plugins and
 * two deliberately broken plugin directories (`broken`, `badadmin`). Not part of the 22 mogomogo tests.
 */
process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { afterAll, beforeAll, describe, test, vi } from 'vitest';
import { api, connectStream, createAppToken, signup } from '../utils.js';
import { startFakeSfu } from '../resources/mogomogo-fake-sfu.mjs';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (path: string, params: any, me?: any) => api(path as never, params as never, me) as Promise<{ status: number; body: any }>;

describe('plugin host', () => {
	let root: any;
	let alice: any;
	let bob: any;
	let sfu: any;

	beforeAll(async () => {
		root = await signup({ username: 'root' });
		alice = await signup({ username: 'host_alice' });
		bob = await signup({ username: 'host_bob' });
		sfu = await startFakeSfu();
	}, 1000 * 60 * 2);

	afterAll(() => sfu.close());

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
		for (const config of [{ token: 'literal-value' }, { token: { env: 'PATH' } }, { token: { env: 'PLUGIN_MOGOMOGO__APP_TOKEN' } }, { greeting: 1 }, { unknown: true }]) {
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
		// The settings of a plugin that is not turned on cannot be reached (R-08)
		const invalid = () => call('i/plugin-settings/update', { name: 'mogomogo', value: { reminderIntervalMinutes: 0 } }, alice);
		assert.strictEqual((await invalid()).body.error.code, 'NO_SUCH_PLUGIN');
		assert.strictEqual((await enable('mogomogo')).status, 204);
		assert.strictEqual((await invalid()).body.error.code, 'INVALID_SETTINGS');
	});

	test('a suspension reaches the plugin once', async () => {
		await enable('mogomogo', { cloudflareRealtime: { appId: 'test-app', baseUrl: sfu.baseUrl } });
		const carol = await signup({ username: 'host_carol' });
		assert.strictEqual((await call('mogomogo/speak/start', { sdp: 'v=0\r\n', tracks: [{ trackName: 'audio', mid: '0' }] }, carol)).status, 200);
		const messages: any[] = [];
		const ws = await connectStream(root, 'mogomogo:mogomogoingUsers' as never, message => messages.push(message));
		await call('admin/suspend-user', { userId: carol.id }, root);
		await vi.waitFor(() => assert.ok(messages.some(message => message.type === 'stopped' && message.body.userId === carol.id)));
		await new Promise(resolve => setTimeout(resolve, 1500));
		assert.strictEqual(messages.filter(message => message.type === 'stopped').length, 1);
		ws.close();
	});

	test('an unreachable upstream is reported as the declared error, not as an internal one', async () => {
		await call('admin/plugins/update', { name: 'mogomogo', config: { cloudflareRealtime: { appId: 'test-app', baseUrl: 'http://127.0.0.1:1/v1' } } }, root);
		const res = await call('mogomogo/speak/start', { sdp: 'v=0\r\n', tracks: [{ trackName: 'audio', mid: '0' }] }, alice);
		assert.strictEqual(res.status, 400, JSON.stringify(res.body));
		assert.strictEqual(res.body.error.code, 'MOGOMOGO_UNAVAILABLE');
	});

	test('an account deletion reaches the plugin once', async () => {
		await enable('mogomogo', { cloudflareRealtime: { appId: 'test-app', baseUrl: sfu.baseUrl } });
		const dave = await signup({ username: 'host_dave' });
		assert.strictEqual((await call('mogomogo/speak/start', { sdp: 'v=0\r\n', tracks: [{ trackName: 'audio', mid: '0' }] }, dave)).status, 200);
		const messages: any[] = [];
		const ws = await connectStream(root, 'mogomogo:mogomogoingUsers' as never, message => messages.push(message));
		assert.strictEqual((await call('admin/accounts/delete', { userId: dave.id }, root)).status, 204);
		await vi.waitFor(() => assert.ok(messages.some(message => message.type === 'stopped' && message.body.userId === dave.id)));
		await new Promise(resolve => setTimeout(resolve, 1500));
		assert.strictEqual(messages.filter(message => message.type === 'stopped').length, 1);
		ws.close();
	});

	test('an instance that stops answering is replaced, and the next calls work', async () => {
		const stuck = await call('probe/run', { op: 'spin' }, alice);
		assert.strictEqual(stuck.status, 500);
		for (let i = 0; i < 8; i++) assert.strictEqual((await probe('greeting', alice)).value, 'hi');
	}, 90_000);
});
