/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * The package of a plugin on a running server. Run with MISSKEY_PLUGINS_DIR naming an empty directory, which
 * this fills, and K1_WASM_PLUGIN naming the built `probe` plugin (the one of zz-plugin-host.ts).
 */
process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, test } from 'vitest';
import { api, initTestDb, sendEnvResetRequest, signup } from '../utils.js';
import { BROKEN, install, write } from '../resources/plugin-package.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (path: string, params: any, me?: any) => api(path as never, params as never, me) as Promise<{ status: number; body: any }>;

const CHANGES: [string, (dir: string) => void, string][] = [
	['changed-module', dir => write(dir, 'client/index.js', fs.readFileSync(join(dir, 'client/index.js'), 'utf8').replace('launch', 'lounch')), 'client/index.js'],
	['changed-words', dir => write(dir, 'locale.en-US.json', fs.readFileSync(join(dir, 'locale.en-US.json'), 'utf8').replace('Hello', 'Hallo')), 'locale.en-US.json'],
	['added-file', dir => write(dir, 'client/new.js', ''), 'client/new.js'],
	['removed-file', dir => fs.renameSync(join(dir, 'client/old.js'), join(dir, 'old.js')), 'client/old.js'],
];

describe('plugin host: screen files and words', () => {
	const root = process.env.MISSKEY_PLUGINS_DIR!;
	let admin: any;
	let user: any;
	let db: Awaited<ReturnType<typeof initTestDb>>;

	beforeAll(async () => {
		assert.deepStrictEqual(fs.readdirSync(root), [], 'give an empty directory');
		for (const [shape, change] of BROKEN) install(root, shape, change);
		install(root, 'screen-only');
		for (const [id] of CHANGES) install(root, id, dir => write(dir, 'client/old.js', ''));
		// With a component and a screen: a built plugin with the sample's screen added
		const probe = join(root, 'probe');
		fs.cpSync(process.env.K1_WASM_PLUGIN!, probe, { recursive: true });
		write(probe, 'client/index.js', 'export function launch() {}\n');
		const manifest = JSON.parse(fs.readFileSync(join(probe, 'manifest.json'), 'utf8'));
		write(probe, 'manifest.json', JSON.stringify({ ...manifest, client: { apiVersion: 1, entry: 'client/index.js' } }));
		await sendEnvResetRequest();
		admin = await signup({ username: 'root' });
		user = await signup({ username: 'package_user' });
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
		user = await signup({ username: 'package_user' });
	};

	const list = async () => {
		const res = await call('admin/plugins/list', {}, admin);
		assert.strictEqual(res.status, 200, JSON.stringify(res.body));
		return res.body as any[];
	};
	const listed = async (name: string) => (await list()).find(plugin => plugin.name === name);
	const update = async (name: string, params: Record<string, unknown>) => (await call('admin/plugins/update', { name, ...params }, admin)).status;
	const approve = async (name: string) => update(name, { enabled: true, declarationDigest: (await listed(name)).declarationDigest });
	const usable = async (): Promise<string[]> => (await call('meta', { detail: true })).body.plugins;
	const approvedDigest = async (name: string): Promise<string | null> =>
		(await db.query('SELECT "approvedDigest" FROM "plugin_state" WHERE "name" = $1', [name]))[0]?.approvedDigest ?? null;
	const greeting = () => call('probe/run', { op: 'greeting' }, user);

	test('broken packages are listed with their reason; the server runs and the other plugins work', async () => {
		const plugins = await list();
		for (const [shape, , reason] of BROKEN) {
			const plugin = plugins.find(found => found.name === shape);
			assert.match(plugin.error ?? 'loaded', reason, shape);
			assert.strictEqual(plugin.client, null, shape);
			assert.strictEqual(await update(shape, { enabled: true }), 400, shape);
		}
		assert.strictEqual(await approve('probe'), 204);
		assert.deepStrictEqual((await greeting()).body, { ok: true, value: 'hello' });
		assert.strictEqual((await call('i', {}, admin)).status, 200);
	});

	test('the list shows the screen side before approval, without contents or server paths, to admins only', async () => {
		const plugin = await listed('screen-only');
		assert.strictEqual(plugin.approval.status, 'none');
		assert.strictEqual(plugin.icon, 'ti ti-star');
		assert.deepStrictEqual({ ...plugin.client, files: plugin.client.files.map((file: any) => file.name) }, {
			entry: 'client/index.js', pages: [{ path: '/screen-only' }], uses: ['page', 'navigation'], coreApi: ['i'],
			files: ['client/index.js'], fileCount: 1, totalBytes: fs.statSync(join(root, 'screen-only/client/index.js')).size,
		});
		assert.deepStrictEqual(plugin.texts, {
			'en-US': { title: 'Screen only', description: 'A test plugin with only a screen' },
			'ja-JP': { title: '画面だけ', description: '試験用の画面だけのプラグイン' },
		});
		assert.deepStrictEqual(plugin.changedFiles, []);
		const response = JSON.stringify(await list());
		for (const secret of [root, 'host.page(', 'こんにちは']) assert.ok(!response.includes(secret), secret);
		assert.strictEqual((await call('admin/plugins/list', {}, user)).status, 403);
	});

	test('a plugin without a component is approved, turned off, revoked and approved again with the same digest', async () => {
		assert.strictEqual(await approve('screen-only'), 204);
		assert.ok((await usable()).includes('screen-only'));
		const first = await approvedDigest('screen-only');
		assert.strictEqual(first, (await listed('screen-only')).declarationDigest);
		assert.strictEqual(await update('screen-only', { enabled: false }), 204);
		assert.ok(!(await usable()).includes('screen-only'));
		assert.strictEqual(await update('screen-only', { revoke: true }), 204);
		assert.strictEqual((await listed('screen-only')).approval.status, 'none');
		assert.strictEqual(await approve('screen-only'), 204);
		assert.strictEqual(await approvedDigest('screen-only'), first);
		assert.ok((await usable()).includes('screen-only'));
	});

	test('after a restart a changed, added or removed file needs a new approval, and is named', async () => {
		for (const [id] of CHANGES) assert.strictEqual(await approve(id), 204, id);
		for (const [id, change] of CHANGES) change(join(root, id));
		write(join(root, 'probe'), 'client/index.js', 'export function launch() { }\n');
		await restart();
		for (const [id, , name] of [...CHANGES, ['probe', null, 'client/index.js'] as const]) {
			const plugin = await listed(id);
			assert.deepStrictEqual(plugin.approval, { status: 'changed', changed: ['files'] }, id);
			assert.deepStrictEqual(plugin.changedFiles, [name], id);
			assert.ok(!(await usable()).includes(id), id);
		}
		assert.strictEqual((await greeting()).body.error.code, 'PLUGIN_UNAVAILABLE');
		assert.strictEqual(await approve('changed-module'), 204);
		assert.deepStrictEqual((await listed('changed-module')).changedFiles, []);
	}, 1000 * 60 * 2);
});
