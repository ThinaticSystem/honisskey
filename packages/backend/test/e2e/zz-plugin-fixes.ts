/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * Regression tests of what HoniPlug refuses and keeps apart: what a plugin that was never enabled does, a `.cache`
 * shipped with it, blocks, the reach of users, upstream paths, sockets and the limits of the host functions.
 * Run with HONIPLUG_PLUGINS_DIR pointing at the output of `hosttest/make-fix-plugins.mjs` and
 * HONIPLUG_PLUGIN_RPROBE__TOKEN set. Booting with a plugin that never starts, private addresses, the proxy,
 * timers and re-approval need a restart or a production build: see `hosttest/fix-prod-check.mjs`.
 */
process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { api, connectStream, role, signup } from '../utils.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (path: string, params: any, me?: any) => api(path as never, params as never, me) as Promise<{ status: number; body: any }>;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

describe('HoniPlug: review findings', () => {
	let root: any, alice: any, bob: any, carol: any;
	const requests: string[] = [];
	const upstream = createServer((request, response) => {
		request.resume();
		request.on('end', () => { requests.push(request.url!); response.end('{}'); });
	});
	let rawConnections = 0;
	const raw = createServer((_, response) => response.end('{}'));
	raw.on('connection', () => rawConnections++);

	beforeAll(async () => {
		await new Promise<void>(resolve => upstream.listen(18999, '127.0.0.1', resolve));
		await new Promise<void>(resolve => raw.listen(18998, '127.0.0.1', resolve));
		root = await signup({ username: 'root' });
		[alice, bob, carol] = await Promise.all(['f_alice', 'f_bob', 'f_carol'].map(username => signup({ username })));
	}, 120_000);

	afterAll(() => {
		for (const server of [upstream, raw]) { server.closeAllConnections(); server.close(); }
	});

	const list = async () => Object.fromEntries((await call('admin/plugins/list', {}, root)).body.map((p: any) => [p.name, p]));
	/** Turns a plugin on the way an admin screen does: with the digest of the declaration it showed */
	const enable = async (name: string) => {
		const declarationDigest = (await list())[name]?.declarationDigest;
		return call('admin/plugins/update', { name, enabled: true, declarationDigest }, root);
	};
	const disable = (name: string) => call('admin/plugins/update', { name, enabled: false }, root);
	const run = async (params: any, me: any, path = 'rprobe/run') => (await call(path, params, me)).body;
	const colonKeys = (policies: Record<string, unknown> | undefined) => Object.keys(policies ?? {}).filter(key => key.includes(':')).sort();
	const exposed = async () => {
		const i = (await call('i', {}, alice)).body;
		const roleId = (await role(root, {}, {})).id;
		return {
			pluginSettings: i.pluginSettings,
			i: colonKeys(i.policies),
			meta: colonKeys((await call('meta', {})).body.policies),
			adminMeta: colonKeys((await call('admin/meta', {}, root)).body.policies),
			role: colonKeys((await call('admin/roles/show', { roleId }, root)).body.policies),
		};
	};
	const nothing = { pluginSettings: undefined, i: [], meta: [], adminMeta: [], role: [] };

	test('a plugin that was never enabled shows no settings and no policies', async () => {
		assert.deepStrictEqual(await exposed(), nothing);
		assert.strictEqual((await call('i/plugin-settings/show', { name: 'rprobe' }, alice)).body?.error?.code, 'NO_SUCH_PLUGIN');
	});

	test('a plugin that was never enabled serves nothing and hears nothing', async () => {
		assert.strictEqual((await call('rprobe/off', { op: 'me' }, alice)).body?.error?.code, 'PLUGIN_UNAVAILABLE');
		const dave = await signup({ username: 'f_dave' });
		await call('admin/suspend-user', { userId: dave.id }, root);
		await sleep(2000);
		assert.deepStrictEqual(requests, []);
	});

	test('the list shows the declaration, and enabling is bound to its digest', async () => {
		const listed = (await list()).rprobe;
		assert.strictEqual(listed.approval?.status, 'none');
		assert.match(listed.declarationDigest, /^[0-9a-f]{64}$/);
		assert.deepStrictEqual(listed.declaration.upstreams.map((u: any) => u.baseUrl), ['http://127.0.0.1:18999/up']);
		assert.deepStrictEqual(listed.declaration.policies.map((p: any) => p.name), ['flag']);
		assert.ok(listed.declaration.endpoints.some((e: any) => e.name === 'rprobe/hello' && e.reachableForSec === 3600));
		const stale = await call('admin/plugins/update', { name: 'rprobe', enabled: true, declarationDigest: '0'.repeat(64) }, root);
		assert.strictEqual(stale.body?.error?.code, 'DECLARATION_CHANGED');
		assert.strictEqual((await enable('rprobe')).status, 204);
		assert.strictEqual((await list()).rprobe.approval.status, 'approved');
	});

	test('an enabled plugin shows its settings and policies, meta included', async () => {
		await enable('rprobe');
		assert.deepStrictEqual(await exposed(), { pluginSettings: { rprobe: { color: 'blue' } }, i: ['rprobe:flag'], meta: ['rprobe:flag'], adminMeta: ['rprobe:flag'], role: ['rprobe:flag'] });
		assert.strictEqual((await call('meta', {})).body.policies['rprobe:flag'], true);
	});

	test('after disabling, only the declared cleanup still runs, and nothing shows', async () => {
		await enable('rprobe');
		assert.strictEqual((await disable('rprobe')).status, 204);
		assert.deepStrictEqual(await exposed(), nothing);
		assert.strictEqual((await call('rprobe/run', { op: 'me' }, alice)).body?.error?.code, 'PLUGIN_UNAVAILABLE');
		assert.strictEqual((await call('rprobe/off', { op: 'me' }, alice)).body?.value, alice.id);
		assert.strictEqual((await enable('rprobe')).status, 204);
	});

	test('a `.cache` shipped with a plugin is never run, and nothing is written into the plugin directory', async () => {
		await enable('rprobe');
		await enable('shipscache');
		const res = await call('shipscache/run', { op: 'me' }, alice);
		assert.strictEqual(res.body?.canReadServerConfig, undefined, JSON.stringify(res.body));
		assert.notStrictEqual(res.status, 200);
		assert.strictEqual((await list()).shipscache.usable, false);
		assert.strictEqual((await call('rprobe/run', { op: 'me' }, alice)).status, 200);
		assert.strictEqual(existsSync(`${process.env.HONIPLUG_PLUGINS_DIR}/rprobe/.cache`), false);
	});

	test('a failing `init`, a core name as id and a mistyped policy are listed as unusable', async () => {
		await enable('initfail');
		// Not listed as usable while it is still being prepared either
		assert.strictEqual((await list()).initfail.usable, false);
		assert.notStrictEqual((await call('initfail/run', { op: 'me' }, alice)).status, 200);
		const plugins = await list();
		assert.deepStrictEqual([plugins.initfail.usable, plugins.notes.usable, plugins.badpolicy.usable], [false, false, false]);
		assert.match(plugins.initfail.error, /init/);
		assert.match(plugins.notes.error, /reserved/);
		assert.match(plugins.badpolicy.error, /default/);
		const meta = (await call('meta', { detail: true })).body;
		assert.ok(!meta.plugins.includes('initfail') && !meta.plugins.includes('notes'));
	});

	test('an event to another user is dropped when either side blocks the other', async () => {
		await enable('rprobe');
		await run({ op: 'me' }, bob, 'rprobe/hello');
		const messages: any[] = [];
		const ws = await connectStream(bob, 'main', message => messages.push(message));
		const received = () => messages.filter(m => m.type === 'rprobe:ping').length;
		assert.strictEqual((await run({ op: 'send', target: bob.id }, alice)).ok, true);
		await sleep(500);
		assert.strictEqual(received(), 1);
		await call('blocking/create', { userId: alice.id }, bob);
		// The plugin is not told: otherwise it would learn who blocks whom
		assert.strictEqual((await run({ op: 'send', target: bob.id }, alice)).ok, true);
		await sleep(500);
		assert.strictEqual(received(), 1);
		await call('blocking/delete', { userId: alice.id }, bob);
		await call('blocking/create', { userId: bob.id }, alice);
		await run({ op: 'send', target: bob.id }, alice);
		await sleep(500);
		assert.strictEqual(received(), 1);
		await call('blocking/delete', { userId: bob.id }, alice);
		ws.close();
	});

	test('the reach scope is limited to signed-in writes, for at most an hour', async () => {
		const wide = (await list()).wide;
		assert.strictEqual(wide.usable, false);
		assert.match(wide.error, /reachableForSec/);
	});

	test('an encoded path separator does not leave the upstream path', async () => {
		await enable('rprobe');
		requests.length = 0;
		for (const path of ['up/..%2fother', 'up/..%2Fother', 'up/..%5cother', 'up/..%252fother']) {
			const res = await run({ op: 'http', url: `http://127.0.0.1:18999/${path}` }, alice);
			assert.strictEqual(res.ok, false, path);
		}
		assert.strictEqual((await run({ op: 'http', url: 'http://127.0.0.1:18999/up/x' }, alice)).ok, true);
		assert.deepStrictEqual(requests, ['/up/x']);
	});

	test('a component cannot open a socket of its own', async () => {
		await enable('netraw');
		const res = await call('netraw/run', { port: 18998 }, alice);
		await sleep(500);
		assert.strictEqual(rawConnections, 0, JSON.stringify(res.body));
		assert.strictEqual((await list()).netraw.usable, false);
	});

	test('reachable users, channel subjects and the moderation log stay inside their limits', async () => {
		// carol never called an endpoint that makes its caller reachable; bob does here
		await enable('rprobe');
		await run({ op: 'me' }, bob, 'rprobe/hello');
		assert.strictEqual((await run({ op: 'send', target: carol.id }, alice)).ok, false);
		assert.strictEqual((await run({ op: 'publish-subject', target: carol.id }, alice)).ok, false);
		assert.strictEqual((await run({ op: 'send-caller-only', target: bob.id }, alice)).ok, false);
		assert.strictEqual((await run({ op: 'publish-subject', target: bob.id }, alice)).ok, true);
		assert.strictEqual((await run({ op: 'modlog', target: bob.id }, root)).ok, false);
		assert.strictEqual((await run({ op: 'modlog', target: bob.id }, root, 'admin/rprobe/log')).ok, true);
	});
});
