/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * What browsers get of an approved plugin, on a running server: `/plugin-assets` and `pluginClients` of the
 * public meta and document. Run with MISSKEY_PLUGINS_DIR naming an empty directory, which this fills,
 * K1_WASM_PLUGIN naming the built `probe` plugin and MISSKEY_PLUGIN_ALLOW_CLIENT_CODE=1.
 */
process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, test } from 'vitest';
import { api, initTestDb, relativeFetch, sendEnvResetRequest, signup } from '../utils.js';
import { install, write } from '../resources/plugin-package.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (path: string, params: any, me?: any) => api(path as never, params as never, me) as Promise<{ status: number; body: any }>;

const sha256 = (value: Buffer) => createHash('sha256').update(value).digest('hex');
const HOSTILE_ICON = '</script><script>alert(1)</script>';
const HOSTILE_PAGE = '/</script><!--';

describe('plugin host: what browsers get of a plugin', () => {
	const root = process.env.MISSKEY_PLUGINS_DIR!;
	let admin: any;
	let user: any;
	let db: Awaited<ReturnType<typeof initTestDb>>;

	beforeAll(async () => {
		assert.deepStrictEqual(fs.readdirSync(root), [], 'give an empty directory');
		assert.strictEqual(process.env.MISSKEY_PLUGIN_ALLOW_CLIENT_CODE, '1', 'run with the switch open');
		install(root, 'screen-only');
		install(root, 'restarted');
		install(root, 'markup', (_, manifest) => {
			manifest.icon = HOSTILE_ICON;
			manifest.client.pages = [{ path: HOSTILE_PAGE }];
		});
		const probe = join(root, 'probe');
		fs.cpSync(process.env.K1_WASM_PLUGIN!, probe, { recursive: true });
		write(probe, 'client/index.js', 'export function launch() {}\n');
		const manifest = JSON.parse(fs.readFileSync(join(probe, 'manifest.json'), 'utf8'));
		write(probe, 'manifest.json', JSON.stringify({ ...manifest, client: { apiVersion: 1, entry: 'client/index.js' } }));
		await sendEnvResetRequest();
		admin = await signup({ username: 'root' });
		user = await signup({ username: 'client_user' });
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
		admin = await signup({ username: 'root' });
		user = await signup({ username: 'client_user' });
	};

	const listed = async (name: string) => {
		const res = await call('admin/plugins/list', {}, admin);
		assert.strictEqual(res.status, 200, JSON.stringify(res.body));
		return (res.body as any[]).find(plugin => plugin.name === name);
	};
	const update = async (name: string, params: Record<string, unknown>) => (await call('admin/plugins/update', { name, ...params }, admin)).status;
	const approve = async (name: string) => update(name, { enabled: true, declarationDigest: (await listed(name)).declarationDigest });
	/** As a visitor: without a token */
	const meta = async () => (await call('meta', { detail: true })).body;
	const boot = async (id: string) => (await meta()).pluginClients?.find((entry: any) => entry.id === id);
	const document = async () => {
		const res = await relativeFetch('/', { headers: { accept: 'text/html' } });
		assert.strictEqual(res.status, 200);
		const html = await res.text();
		const embedded = /<script type="application\/json" id="misskey_meta"[^>]*>(.*?)<\/script>/s.exec(html)![1];
		return { html, meta: JSON.parse(embedded) };
	};
	const asset = async (id: string, digest: string, name: string) => {
		const res = await relativeFetch(`/plugin-assets/${id}/${digest}/${name}`);
		return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
	};
	const answers = async (id: string, digest: string) => [(await asset(id, digest, 'client/index.js')).status, (await asset(id, digest, 'locale/fr-FR.json')).status];
	/** The digest the admin would approve now, before any revocation was counted */
	const digestOf = async (id: string): Promise<string> => (await db.query('SELECT "approvedDigest" FROM "plugin_state" WHERE "name" = $1', [id]))[0].approvedDigest;

	let digest: string;

	test('before an approval nothing is sent or named', async () => {
		digest = (await listed('screen-only')).declarationDigest;
		assert.deepStrictEqual(await answers('screen-only', digest), [404, 404]);
		assert.strictEqual('pluginClients' in await meta(), false);
		const page = await document();
		assert.strictEqual('pluginClients' in page.meta, false);
		assert.ok(!page.html.includes('alert(1)'));
	});

	test('approved: the listed bytes, the words, and an entry in the meta and document of a visitor', async () => {
		assert.strictEqual(await approve('screen-only'), 204);
		assert.strictEqual(await digestOf('screen-only'), digest);
		const [file] = (await listed('screen-only')).client.files;
		const res = await asset('screen-only', digest, file.name);
		assert.strictEqual(res.status, 200);
		assert.strictEqual(sha256(res.body), file.sha256);
		assert.strictEqual(res.headers.get('cache-control'), 'private, max-age=31536000, immutable');
		assert.strictEqual(res.headers.get('content-type'), 'text/javascript; charset=utf-8');
		const words = await asset('screen-only', digest, 'locale/fr-FR.json');
		assert.deepStrictEqual(JSON.parse(words.body.toString()), { _manifest: { title: 'Screen only', description: 'A test plugin with only a screen' }, greeting: 'Hello' });
		const entry = { id: 'screen-only', version: '1.0.0', digest, state: 'on', icon: 'ti ti-star', apiVersion: 1, entry: 'client/index.js', pages: [{ path: '/screen-only' }], uses: ['page', 'navigation'], coreApi: ['i'] };
		assert.deepStrictEqual((await meta()).pluginClients, [entry]);
		assert.deepStrictEqual((await document()).meta.pluginClients, [entry]);
		assert.ok((await meta()).plugins.includes('screen-only'));
		assert.deepStrictEqual((await listed('screen-only')).problems, []);
	});

	test('a plugin with a component and a screen: its API and its files', async () => {
		assert.strictEqual(await approve('probe'), 204);
		assert.deepStrictEqual((await call('probe/run', { op: 'greeting' }, user)).body, { ok: true, value: 'hello' });
		// The body too: without the route, the client's page would answer this URL with 200
		assert.strictEqual((await asset('probe', await digestOf('probe'), 'client/index.js')).body.toString(), 'export function launch() {}\n');
		assert.strictEqual((await boot('probe')).state, 'on');
	});

	test('a request for the script of a service worker gets nothing', async () => {
		const url = `/plugin-assets/screen-only/${digest}/client/index.js`;
		assert.strictEqual((await relativeFetch(url, { headers: { 'service-worker': 'script' } })).status, 404);
		const res = await relativeFetch(url);
		assert.deepStrictEqual([res.status, res.headers.get('service-worker-allowed')], [200, null]);
	});

	test('turned off: off, no code, still the words; revoked: nothing; approved again: the same URL', async () => {
		assert.strictEqual(await update('screen-only', { enabled: false }), 204);
		assert.deepStrictEqual(await answers('screen-only', digest), [404, 200]);
		assert.strictEqual((await boot('screen-only')).state, 'off');
		assert.strictEqual(await update('screen-only', { revoke: true }), 204);
		assert.deepStrictEqual(await answers('screen-only', digest), [404, 404]);
		assert.strictEqual(await boot('screen-only'), undefined);
		assert.strictEqual(await approve('screen-only'), 204);
		assert.deepStrictEqual(await answers('screen-only', digest), [200, 200]);
		assert.strictEqual((await boot('screen-only')).state, 'on');
	});

	test('an icon or a page path cannot end the script element of the document', async () => {
		assert.strictEqual(await approve('markup'), 204);
		const page = await document();
		assert.ok(!page.html.includes(HOSTILE_ICON));
		assert.ok(!page.html.includes('<script>alert(1)'));
		assert.ok(!page.html.includes(HOSTILE_PAGE));
		const entry = page.meta.pluginClients.find((found: any) => found.id === 'markup');
		assert.strictEqual(entry.icon, HOSTILE_ICON);
		assert.deepStrictEqual(entry.pages, [{ path: HOSTILE_PAGE }]);
	});

	test('after a restart with a changed file neither the old nor the new digest is served', async () => {
		// Never revoked, so that the digest of the list is the one of the URL
		const before = (await listed('restarted')).declarationDigest;
		assert.strictEqual(await approve('restarted'), 204);
		assert.deepStrictEqual(await answers('restarted', before), [200, 200]);
		const changed = join(root, 'restarted/client/index.js');
		fs.writeFileSync(changed, fs.readFileSync(changed, 'utf8').replace('launch', 'lounch'));
		assert.ok(!(await asset('restarted', before, 'client/index.js')).body.includes('lounch'), 'still the approved bytes');
		await restart();
		const plugin = await listed('restarted');
		assert.strictEqual(plugin.approval.status, 'changed');
		assert.notStrictEqual(plugin.declarationDigest, before);
		assert.deepStrictEqual(await answers('restarted', before), [404, 404]);
		assert.deepStrictEqual(await answers('restarted', plugin.declarationDigest), [404, 404]);
		assert.strictEqual(await boot('restarted'), undefined);
		assert.strictEqual(await approve('restarted'), 204);
		assert.deepStrictEqual(await answers('restarted', plugin.declarationDigest), [200, 200]);
		assert.deepStrictEqual(await answers('restarted', before), [404, 404]);
		assert.deepStrictEqual((await asset('restarted', plugin.declarationDigest, 'client/index.js')).body, fs.readFileSync(changed));
	}, 1000 * 60 * 2);
});
