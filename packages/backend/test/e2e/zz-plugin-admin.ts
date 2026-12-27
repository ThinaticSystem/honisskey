/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * What an admin's screen of plugins needs of the server: which settings are asked for and set, a save that does
 * not undo another admin's, and the moderation log. Run with HONIPLUG_PLUGINS_DIR naming an empty directory,
 * which this fills, K1_WASM_PLUGIN naming the built `probe` plugin (the one of zz-honiplug.ts),
 * HONIPLUG_PLUGIN_PROBE__PRESENT holding any value and HONIPLUG_PLUGIN_PROBE__ABSENT not set.
 */
process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { Redis } from 'ioredis';
import { beforeAll, describe, test } from 'vitest';
import { api, initTestDb, sendEnvResetRequest, signup } from '../utils.js';
import { write } from '../resources/plugin-package.js';
import { loadConfig } from '@/config.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (path: string, params: any, me?: any) => api(path as never, params as never, me) as Promise<{ status: number; body: any }>;

const secretField = (env?: string) => ({ type: 'object', secret: true, ...(env === undefined ? {} : { default: { env } }) });

const CONFIG = {
	type: 'object',
	additionalProperties: false,
	properties: {
		greeting: { type: 'string', default: 'hello' },
		service: {
			type: 'object',
			additionalProperties: false,
			properties: {
				appId: { type: 'string' },
				appToken: secretField('HONIPLUG_PLUGIN_PROBE__PRESENT'),
			},
		},
		token: secretField(),
		spare: secretField('HONIPLUG_PLUGIN_PROBE__ABSENT'),
		baseUrl: { type: 'string', default: 'https://example.invalid/api' },
	},
};

describe('HoniPlug: settings and records of the admin', () => {
	const root = process.env.HONIPLUG_PLUGINS_DIR!;
	const secret = process.env.HONIPLUG_PLUGIN_PROBE__PRESENT!;
	/** Every body an admin's request about plugins was answered with */
	const answers: string[] = [];
	let admin: any;
	let user: any;
	let db: Awaited<ReturnType<typeof initTestDb>>;

	const build = (id: string, change: (manifest: any) => any) => {
		const dir = join(root, id);
		fs.cpSync(process.env.K1_WASM_PLUGIN!, dir, { recursive: true });
		const manifest = JSON.parse(fs.readFileSync(join(dir, 'manifest.json'), 'utf8'));
		write(dir, 'manifest.json', JSON.stringify(change({ ...manifest, id })));
	};
	/** Without what is under the plugin's own name, so that the directory can have any id */
	const bare = (manifest: any) => ({ apiVersion: manifest.apiVersion, id: manifest.id, version: manifest.version, component: manifest.component });

	beforeAll(async () => {
		assert.ok(secret, 'set HONIPLUG_PLUGIN_PROBE__PRESENT');
		assert.deepStrictEqual(fs.readdirSync(root), [], 'give an empty directory');
		build('probe', manifest => ({ ...manifest, config: CONFIG, requires: ['service.appId', 'service.appToken'] }));
		build('broken', manifest => ({ ...bare(manifest), unknown: true }));
		// A directory whose name would match the keys of others in Valkey: listed as broken
		build('p*', manifest => bare(manifest));
		// What the database cannot store (G-03): in a value, and half of a surrogate pair in a name of a field
		build('nul', manifest => ({ ...bare(manifest), config: { type: 'object', properties: { a: { type: 'string', default: 'x\u0000y' } } } }));
		build('half', manifest => ({ ...bare(manifest), config: { type: 'object', properties: { ['a\ud800']: { type: 'string' } } } }));
		await sendEnvResetRequest();
		admin = await signup({ username: 'root' });
		user = await signup({ username: 'admin_user' });
		db = await initTestDb(true);
	}, 1000 * 60 * 2);

	const list = async () => {
		const res = await call('admin/plugins/list', {}, admin);
		assert.strictEqual(res.status, 200, JSON.stringify(res.body));
		answers.push(JSON.stringify(res.body));
		return res.body as any[];
	};
	const listed = async (name = 'probe') => (await list()).find(plugin => plugin.name === name);
	const update = async (params: Record<string, unknown>, me = admin) => {
		const res = await call('admin/plugins/update', { name: 'probe', ...params }, me);
		answers.push(JSON.stringify(res.body));
		return { status: res.status, code: res.body?.error?.code as string | undefined };
	};
	const review = async () => (await listed()).declarationDigest as string;
	const stored = async (): Promise<any> => (await db.query('SELECT "config" FROM "plugin_state" WHERE "name" = $1', ['probe']))[0]?.config;

	/** The rows of the moderation log about plugins, oldest first */
	const logged = async () => {
		const res = await call('admin/show-moderation-logs', { type: 'updatePlugin', limit: 100 }, admin);
		assert.strictEqual(res.status, 200, JSON.stringify(res.body));
		return (res.body as any[]).reverse().map(row => ({ userId: row.userId as string, info: row.info }));
	};
	/** Runs `work` and returns what it added to the moderation log */
	const added = async (work: () => Promise<unknown>) => {
		const before = (await logged()).length;
		await work();
		const rows = (await logged()).slice(before);
		for (const row of rows) assert.strictEqual(row.userId, admin.id);
		return rows.map(row => row.info);
	};
	const row = (changes: string[], configPaths?: string[], name = 'probe') =>
		[{ pluginName: name, version: '0.1.0', changes, ...(configPaths === undefined ? {} : { configPaths }) }];

	const need = (appId: boolean, token: { env: string | null; isSet: boolean }) => [
		{ path: 'service.appId', required: true, isSet: appId, env: null },
		{ path: 'service.appToken', required: true, isSet: true, env: 'HONIPLUG_PLUGIN_PROBE__PRESENT' },
		{ path: 'token', required: false, ...token },
		{ path: 'spare', required: false, isSet: false, env: 'HONIPLUG_PLUGIN_PROBE__ABSENT' },
	];
	const noToken = { env: null, isSet: false };

	test('before approval the list says which settings are asked for and which of them are set', async () => {
		const plugin = await listed();
		assert.strictEqual(plugin.approval.status, 'none');
		assert.deepStrictEqual(plugin.requirements, need(false, noToken));
		assert.match(plugin.configDigest, /^[0-9a-f]{64}$/);
		const broken = await listed('broken');
		assert.deepStrictEqual([broken.requirements, broken.configDigest], [null, null]);
	});

	test('a manifest with what the database cannot store is not loaded, and approving it is no server error', async () => {
		for (const name of ['nul', 'half']) {
			const plugin = await listed(name);
			const res = await call('admin/plugins/update', { name, enabled: true, declarationDigest: plugin.declarationDigest ?? 'none' }, admin);
			assert.strictEqual(res.body?.error?.code, 'NO_SUCH_PLUGIN', `${name}: ${res.status}`);
			assert.match(plugin.error ?? 'loaded', /NUL or half of a surrogate pair/, name);
		}
		const res = await update({ config: { greeting: 'x\u0000' } });
		assert.strictEqual(res.code, 'INVALID_CONFIG', String(res.status));
		assert.strictEqual(await stored(), undefined);
	});

	test('nothing is recorded for requests that are refused, change nothing or are not an administrator\'s', async () => {
		assert.deepStrictEqual(await added(async () => {
			assert.strictEqual((await update({ enabled: false })).status, 204);
			assert.strictEqual((await update({ config: {} })).status, 204);
			assert.strictEqual((await update({ revoke: true })).status, 204);
			assert.strictEqual((await update({ enabled: true })).code, 'REVIEW_REQUIRED');
			assert.strictEqual((await update({ enabled: true, declarationDigest: 'old' })).code, 'DECLARATION_CHANGED');
			assert.strictEqual((await update({ config: { unknown: 1 } })).code, 'INVALID_CONFIG');
			assert.strictEqual((await update({ config: { greeting: 'x' }, configDigest: 'old' })).code, 'CONFIG_CHANGED');
			assert.strictEqual((await update({ enabled: true, declarationDigest: await review() }, user)).status, 403);
			assert.strictEqual((await update({ config: { greeting: 'x' } }, user)).status, 403);
		}), []);
		assert.deepStrictEqual(await stored() ?? {}, {});
		assert.strictEqual((await listed()).approval.status, 'none');
	});

	test('approving and turning on, off and on again are each recorded once, and only when something changes', async () => {
		const digest = await review();
		assert.deepStrictEqual(await added(() => update({ enabled: true, declarationDigest: digest })), row(['approve', 'enable']));
		assert.deepStrictEqual(await added(() => update({ enabled: true, declarationDigest: digest })), []);
		assert.deepStrictEqual((await listed()).requirements, need(false, noToken));
		assert.deepStrictEqual(await added(() => update({ enabled: false })), row(['disable']));
		assert.deepStrictEqual(await added(() => update({ enabled: false })), []);
		assert.deepStrictEqual((await listed()).requirements, need(false, noToken));
		assert.deepStrictEqual(await added(() => update({ enabled: true, declarationDigest: digest })), row(['enable']));
	});

	test('a saved setting is recorded by its name, never by its value, and shows in the list', async () => {
		const config = { greeting: 'a value of the admin', service: { appId: 'app-of-the-admin' } };
		const before = (await listed()).configDigest;
		assert.deepStrictEqual(await added(() => update({ config, configDigest: before })), row(['config'], ['greeting', 'service.appId']));
		const after = await listed();
		assert.deepStrictEqual(after.requirements, need(true, noToken));
		assert.notStrictEqual(after.configDigest, before);
		assert.deepStrictEqual(after.config, config);
		// The same values in another order are the same
		assert.deepStrictEqual(await added(() => update({ config: { service: config.service, greeting: config.greeting }, configDigest: after.configDigest })), []);
		assert.strictEqual((await listed()).configDigest, after.configDigest);
		const token = { env: 'HONIPLUG_PLUGIN_PROBE__PRESENT' };
		assert.deepStrictEqual(await added(() => update({ config: { ...config, token }, enabled: false })), row(['disable', 'config'], ['token']));
		assert.deepStrictEqual((await listed()).requirements, need(true, { env: 'HONIPLUG_PLUGIN_PROBE__PRESENT', isSet: true }));
		assert.deepStrictEqual(await added(() => update({ config: {} })), row(['config'], ['greeting', 'service.appId', 'token']));
	});

	test('a save over what another admin saved meanwhile is refused and writes nothing', async () => {
		const old = (await listed()).configDigest;
		assert.strictEqual((await update({ config: { greeting: 'first' }, configDigest: old })).status, 204);
		assert.deepStrictEqual(await added(async () => {
			assert.strictEqual((await update({ config: { greeting: 'second' }, configDigest: old })).code, 'CONFIG_CHANGED');
			assert.strictEqual((await update({ enabled: true, declarationDigest: await review(), configDigest: old })).code, 'CONFIG_CHANGED');
			assert.strictEqual((await update({ revoke: true, configDigest: old })).code, 'CONFIG_CHANGED');
		}), []);
		assert.deepStrictEqual(await stored(), { greeting: 'first' });
		const plugin = await listed();
		assert.deepStrictEqual([plugin.enabled, plugin.approval.status], [false, 'approved']);
	});

	test('of two saves over the same settings sent at once, one is written, twenty times in a row', async () => {
		for (let i = 0; i < 20; i++) {
			const configDigest = (await listed()).configDigest;
			const values = [`left ${i}`, `right ${i}`];
			const before = (await logged()).length;
			const results = await Promise.all(values.map(greeting => update({ config: { greeting }, configDigest })));
			assert.deepStrictEqual(results.map(result => result.code ?? result.status).sort(), [204, 'CONFIG_CHANGED'], `round ${i}`);
			assert.deepStrictEqual(await stored(), { greeting: values[results.findIndex(result => result.status === 204)] }, `round ${i}`);
			assert.deepStrictEqual((await logged()).slice(before).map(entry => entry.info), row(['config'], ['greeting']), `round ${i}`);
		}
	}, 1000 * 60);

	test('of two requests sent at once that turn the plugin on, one is recorded', async () => {
		for (let i = 0; i < 10; i++) {
			assert.strictEqual((await update({ enabled: false })).status, 204);
			const declarationDigest = await review();
			assert.deepStrictEqual(await added(() => Promise.all([0, 1].map(() => update({ enabled: true, declarationDigest })))), row(['enable']), `round ${i}`);
		}
	}, 1000 * 60);

	test('a revocation is recorded once, also when what came with it is refused', async () => {
		assert.deepStrictEqual(await added(() => update({ revoke: true })), row(['revoke']));
		assert.deepStrictEqual(await added(() => update({ revoke: true })), []);
		assert.strictEqual((await update({ enabled: true, declarationDigest: await review() })).status, 204);
		assert.deepStrictEqual(await added(() => update({ revoke: true, config: { greeting: 'with it' } })), row(['revoke', 'config'], ['greeting']));
		assert.strictEqual((await update({ enabled: true, declarationDigest: await review() })).status, 204);
		assert.deepStrictEqual(await added(async () => assert.strictEqual((await update({ revoke: true, config: { unknown: 1 } })).code, 'INVALID_CONFIG')), row(['revoke']));
	});

	test('the value of a secret is in no answer and in no record', async () => {
		await list();
		const records = await db.query('SELECT * FROM "moderation_log"');
		const state = await db.query('SELECT * FROM "plugin_state"');
		assert.ok(answers.length > 20 && records.length > 0);
		for (const text of [...answers, JSON.stringify(records), JSON.stringify(state)]) assert.ok(!text.includes(secret));
		// Nor is any value of a setting in the records
		for (const value of ['a value of the admin', 'app-of-the-admin', 'left 0', 'with it']) assert.ok(!JSON.stringify(records).includes(value), value);
	});

	test('approving again what changed while the plugin was on is recorded as an approval only', async () => {
		assert.strictEqual((await update({ enabled: true, declarationDigest: await review() })).status, 204);
		const file = join(root, 'probe/manifest.json');
		write(join(root, 'probe'), 'manifest.json', JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), version: '0.2.0' }));
		// The test server drops its database when it starts: puts back what a real one keeps
		const kept: Record<string, unknown>[] = await db.query('SELECT * FROM "plugin_state"');
		await sendEnvResetRequest();
		for (const state of kept) {
			const columns = Object.keys(state);
			const values = columns.map(column => typeof state[column] === 'object' && state[column] !== null ? JSON.stringify(state[column]) : state[column]);
			await db.query(`INSERT INTO "plugin_state" (${columns.map(column => `"${column}"`).join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`, values);
		}
		admin = await signup({ username: 'root' });
		const plugin = await listed();
		assert.deepStrictEqual([plugin.enabled, plugin.approval.status], [true, 'changed']);
		const rows = await added(() => update({ enabled: true, declarationDigest: plugin.declarationDigest }));
		assert.deepStrictEqual(rows, [{ pluginName: 'probe', version: '0.2.0', changes: ['approve'] }]);
	}, 1000 * 60 * 2);

	test('a setting of a user that the database cannot store is refused with the reason, not a server error', async () => {
		assert.strictEqual((await update({ config: { service: { appId: 'a' } }, enabled: true, declarationDigest: await review() })).status, 204);
		// The test before dropped the database: the earlier accounts are gone
		const saver = await signup({ username: 'settings_user' });
		const save = (value: unknown) => call('i/plugin-settings/update', { name: 'probe', value }, saver);
		assert.strictEqual((await save({ color: 'green' })).status, 204);
		for (const color of ['x\u0000y', 'a\ud800']) {
			const res = await save({ color });
			assert.deepStrictEqual([res.status, res.body?.error?.code], [400, 'INVALID_SETTINGS'], JSON.stringify(color));
			assert.match(res.body.error.info.reason, /NUL or half of a surrogate pair/);
		}
	}, 1000 * 60);

	test('a token needs the permissions of its own for plugins: those for the settings of the server are not enough', async () => {
		const tokenFor = async (...permission: string[]) => {
			const res = await call('miauth/gen-token', { session: null, permission }, admin);
			assert.strictEqual(res.status, 200, JSON.stringify(res.body));
			return { token: res.body.token as string };
		};
		const asked = async (me: { token: string }) => {
			const listed = await call('admin/plugins/list', {}, me);
			const updated = await call('admin/plugins/update', { name: 'probe' }, me);
			return [listed, updated].map(res => res.body?.error?.code ?? res.status);
		};
		assert.deepStrictEqual(await asked(await tokenFor('read:admin:meta', 'write:admin:meta')), ['PERMISSION_DENIED', 'PERMISSION_DENIED']);
		assert.deepStrictEqual(await asked(await tokenFor('read:admin:plugins')), [200, 'PERMISSION_DENIED']);
		assert.deepStrictEqual(await asked(await tokenFor('write:admin:plugins')), ['PERMISSION_DENIED', 204]);
		assert.deepStrictEqual(await asked(admin), [200, 204]);
	}, 1000 * 60);

	const deleteData = async (name: string, me = admin) => {
		const res = await call('admin/plugins/delete-data', { name }, me);
		return res.body?.error?.code as string | undefined ?? res.status;
	};

	test('the data of a plugin is not deleted while it is turned on, nor by another than an administrator, nor of none', async () => {
		assert.strictEqual((await update({ enabled: true, declarationDigest: await review() })).status, 204);
		const writer = await signup({ username: 'delete_writer' });
		assert.strictEqual((await call('probe/run', { op: 'kv', target: 'kept' }, writer)).status, 200);
		const redis = new Redis(loadConfig().redis);
		const keys = async () => (await redis.keys(`${redis.options.keyPrefix}plugin:probe:*`)).length;
		const rows = await added(async () => {
			assert.strictEqual(await deleteData('probe'), 'PLUGIN_ENABLED');
			assert.strictEqual(await deleteData('probe', writer), 'ROLE_PERMISSION_DENIED');
			for (const name of ['nothing-here', 'p*', 'plugin:probe', 'x'.repeat(100)]) assert.strictEqual(await deleteData(name), 'NO_SUCH_PLUGIN', name);
		});
		assert.deepStrictEqual(rows, []);
		assert.ok(await keys() > 0);
		redis.disconnect();
		assert.strictEqual((await listed()).approval.status, 'approved');
	}, 1000 * 60);

	test('the data of a plugin that is turned off is deleted, its approval with it, and it is recorded', async () => {
		assert.strictEqual((await update({ config: { greeting: 'kept until deleted' } })).status, 204);
		assert.strictEqual((await update({ enabled: false })).status, 204);
		const stored = async () => (await db.query('SELECT (SELECT count(*)::int FROM "plugin_user_setting" WHERE "plugin" = \'probe\') AS "users", "config", "approvedDigest" FROM "plugin_state" WHERE "name" = \'probe\''))[0];
		const before = await stored();
		assert.deepStrictEqual([before.users, before.config, before.approvedDigest === null], [1, { greeting: 'kept until deleted' }, false]);
		const rows = await added(async () => assert.strictEqual(await deleteData('probe'), 204));
		assert.deepStrictEqual(rows, [{ pluginName: 'probe', version: '0.2.0', changes: ['revoke', 'deleteData'] }]);
		assert.deepStrictEqual(await stored(), { users: 0, config: {}, approvedDigest: null });
		const plugin = await listed();
		assert.deepStrictEqual([plugin.installed, plugin.approval.status, plugin.enabled, plugin.config], [true, 'none', false, {}]);
		assert.strictEqual((await call('probe/run', { op: 'me' }, admin)).body?.error?.code, 'PLUGIN_UNAVAILABLE');
		// Approved again in the same process, which has seen the revocations: it runs
		assert.strictEqual((await update({ config: { service: { appId: 'a' } }, enabled: true, declarationDigest: await review() })).status, 204);
		assert.strictEqual((await call('probe/run', { op: 'me' }, admin)).status, 200);
	}, 1000 * 60);
});
