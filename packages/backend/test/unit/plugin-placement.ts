/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What a manifest offers where two plugins would take the same place, and what an admin's choice of it does. The
// state service is the real one; only the stored rows are kept here instead of in a database. Two services over
// the same rows stand for two processes.

import * as assert from 'node:assert';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, test } from 'vitest';
import { approvalSubject, reloadInstalledPlugins, type InstalledPlugin, type PluginManifest } from '@/core/honiplug/plugin-registry.js';
import { effectivePlacement, longestPlacement, placementProblem, type PluginPlacement } from '@/core/honiplug/plugin-placement.js';
import { PluginStateService } from '@/core/honiplug/PluginStateService.js';
import UpdateEndpoint from '@/server/api/endpoints/admin/plugins/update.js';
import { write } from '../resources/plugin-package.js';

const ENV = ['HONIPLUG_PLUGINS_DIR', 'HONIPLUG_ALLOW_CLIENT_CODE'] as const;
const before = ENV.map(name => [name, process.env[name]] as const);
const roots: string[] = [];

afterAll(() => {
	for (const [name, value] of before) {
		if (value === undefined) delete process.env[name];
		else process.env[name] = value;
	}
	for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

function newRoot(): string {
	const base = fs.mkdtempSync(join(tmpdir(), 'plugin-placement-'));
	roots.push(base);
	const root = join(base, 'plugins');
	fs.mkdirSync(root);
	return root;
}

const NAMES = { one: 'One', two: 'Two' };

/** A plugin with only a screen. `words` is `_manifest.names` of each locale file */
function put(root: string, id: string, client: Record<string, unknown>, words: Record<string, unknown> = { 'ja-JP': NAMES }): void {
	const dir = join(root, id);
	write(dir, 'client/index.js', 'export function launch() {}\n');
	for (const [language, names] of Object.entries(words)) write(dir, `locale.${language}.json`, JSON.stringify({ _manifest: { names } }));
	write(dir, 'manifest.json', JSON.stringify({ apiVersion: 1, id, version: '1.0.0', client: { apiVersion: 1, entry: 'client/index.js', ...client } }));
}

function load(root: string): Record<string, InstalledPlugin> {
	process.env.HONIPLUG_PLUGINS_DIR = root;
	process.env.HONIPLUG_ALLOW_CLIENT_CODE = '1';
	return Object.fromEntries(reloadInstalledPlugins().map(plugin => [plugin.id, plugin]));
}

const loaded = (client: Record<string, unknown>, words?: Record<string, unknown>): PluginManifest => {
	const root = newRoot();
	put(root, 'p', client, words);
	const plugin = load(root).p;
	assert.strictEqual(plugin.error, null);
	return plugin.manifest!;
};

const OFFER = {
	pages: [{ path: '/p', alternatives: ['/p2', '/p3'], titles: ['one', 'two'] }],
	widgets: [{ name: 'clock', titles: ['one', 'two'] }, { name: 'plain' }],
};

describe('plugin manifest: what it offers to choose from', () => {
	const many = (count: number) => Array.from({ length: count }, (_, i) => `/x${i}`);

	test.each([
		['an alternative that is another site', { pages: [{ path: '/a', alternatives: ['//b'] }] }, /"\/\/b" starts with "\/\/"/],
		['an alternative that ends with a slash', { pages: [{ path: '/a', alternatives: ['/b/'] }] }, /ends with "\/"/],
		['an alternative that is the path', { pages: [{ path: '/a', alternatives: ['/a'] }] }, /"\/a" is listed twice/],
		['an alternative that is another page', { pages: [{ path: '/a', alternatives: ['/b'] }, { path: '/b' }] }, /"\/b" is listed twice/],
		['too many alternatives', { pages: [{ path: '/a', alternatives: many(5) }] }, /alternatives must NOT have more than 4 items/],
		['no title in the list', { pages: [{ path: '/a', titles: [] }] }, /titles must NOT have fewer than 1 items/],
		['too many titles', { widgets: [{ name: 'w', titles: ['a', 'b', 'c', 'd', 'e'] }] }, /titles must NOT have more than 4 items/],
		['a title without words', { pages: [{ path: '/a', titles: ['one', 'three'] }] }, /"three" is not in _manifest\.names of locale\.ja-JP\.json/],
		['a title of the prototype', { widgets: [{ name: 'w', titles: ['constructor'] }] }, /"constructor" is not in _manifest\.names/],
		['a widget name a client cannot take', { widgets: [{ name: 'a b' }] }, /name must match pattern/],
		['a widget twice', { widgets: [{ name: 'w' }, { name: 'w' }] }, /client\.widgets: "w" is declared twice/],
		['too many widgets', { widgets: Array.from({ length: 17 }, (_, i) => ({ name: `w${i}` })) }, /widgets must NOT have more than 16 items/],
		['an unknown field of a widget', { widgets: [{ name: 'w', icon: 'x' }] }, /must NOT have additional properties/],
	])('%s is not loaded and says why', (_, client, reason) => {
		const root = newRoot();
		put(root, 'bad', client);
		assert.match(load(root).bad.error ?? 'loaded', reason);
	});

	test('the words are needed in the language the others fall back to', () => {
		const client = { widgets: [{ name: 'w', titles: ['one'] }] };
		const root = newRoot();
		put(root, 'english', client, { 'en-US': NAMES });
		put(root, 'half', client, { 'ja-JP': {}, 'en-US': NAMES });
		const plugins = load(root);
		assert.strictEqual(plugins.english.error, null);
		assert.match(plugins.half.error ?? 'loaded', /locale\.ja-JP\.json/);
	});

	test('a choice has to be offered', () => {
		const manifest = loaded(OFFER);
		assert.strictEqual(placementProblem(manifest, { pages: { '/p': '/p3' }, titles: { 'page:/p': 'two', 'widget:clock': 'one' } }), null);
		assert.strictEqual(placementProblem(manifest, {}), null);
		const refused: PluginPlacement[] = [
			{ pages: { '/p': '/p4' } }, { pages: { '/p2': '/p' } }, { pages: { constructor: '/p' } },
			{ titles: { 'page:/p': 'three' } }, { titles: { 'widget:plain': 'one' } }, { titles: { clock: 'one' } },
		];
		for (const placement of refused) assert.notStrictEqual(placementProblem(manifest, placement), null, JSON.stringify(placement));
	});

	test('of what is stored only what is offered counts', () => {
		const manifest = loaded(OFFER);
		assert.deepStrictEqual(effectivePlacement(manifest, { pages: { '/p': '/p2', '/gone': '/p3' }, titles: { 'widget:clock': 'gone' }, order: 1 }), { pages: { '/p': '/p2' } });
		for (const stored of [undefined, null, 'x', [], { pages: 'x', titles: [1] }, { pages: { '/p': 1 } }]) assert.deepStrictEqual(effectivePlacement(manifest, stored), {});
	});

	test('the budget of documents is counted with the longest of the choices', () => {
		const manifest = loaded({ pages: [{ path: '/a', alternatives: ['/a-much-longer'], titles: ['one'] }] });
		assert.deepStrictEqual(longestPlacement(manifest), { pages: { '/a': '/a-much-longer' }, titles: { 'page:/a': 'one' } });
	});
});

type Row = { enabled: boolean; approvedDigest: string; config: Record<string, unknown>; placement: Record<string, unknown>; revocations: number };

describe('plugin screens: paths as an admin chose them', () => {
	const rows = new Map<string, Row>();

	/** A process over the rows */
	const service = () => {
		const findOneBy = async ({ name }: { name: string }) => rows.get(name) ?? null;
		return new PluginStateService({
			findOneBy,
			manager: { connection: { createQueryRunner: () => ({ manager: { findOneBy: (_: unknown, where: { name: string }) => findOneBy(where) }, release: async () => {} }) } },
		} as never, {} as never);
	};

	/** `a`, `b`, `c`, `d`, each approved, with the stored choice of each */
	function screens(chosen: Record<string, Record<string, string>>) {
		const root = newRoot();
		put(root, 'a', { pages: [{ path: '/x', alternatives: ['/a2'] }] });
		put(root, 'b', { pages: [{ path: '/x', alternatives: ['/b2', '/y'] }] });
		put(root, 'c', { pages: [{ path: '/y' }] });
		put(root, 'd', { pages: [{ path: '/x', alternatives: ['/a2', '/d2'] }] });
		const plugins = load(root);
		rows.clear();
		for (const [id, plugin] of Object.entries(plugins)) rows.set(id, { enabled: true, approvedDigest: approvalSubject(plugin.manifest!).digest, config: {}, placement: chosen[id] === undefined ? {} : { pages: chosen[id] }, revocations: 0 });
	}

	const opened = async () => Object.fromEntries((await service().listedScreens()).map(screen => [screen.manifest.id, { pages: screen.pages.map(page => page.path), taken: screen.taken }]));
	const meta = async () => Object.fromEntries((await service().pluginClientsMeta()).pluginClients!.map(entry => [entry.id, entry.pages]));

	test('without a choice the first keeps the path, and the others are told what is free', async () => {
		screens({});
		assert.deepStrictEqual(await opened(), {
			a: { pages: ['/x'], taken: [] },
			// `/y` is held by a later one, so it is not free
			b: { pages: [], taken: [{ path: '/x', by: 'a', as: '/x', free: ['/b2'] }] },
			c: { pages: ['/y'], taken: [] },
			d: { pages: [], taken: [{ path: '/x', by: 'a', as: '/x', free: ['/a2', '/d2'] }] },
		});
	});

	test('choices are applied before paths are compared, the same in every process', async () => {
		screens({ a: { '/x': '/a2' }, b: { '/x': '/y' }, d: { '/x': '/a2' } });
		const expected = {
			a: { pages: ['/x'], taken: [] },
			b: { pages: ['/x'], taken: [] },
			// A path without alternatives can be taken by the choice of an earlier one
			c: { pages: [], taken: [{ path: '/y', by: 'b' }] },
			d: { pages: [], taken: [{ path: '/x', by: 'a', as: '/a2', free: ['/x', '/d2'] }] },
		};
		assert.deepStrictEqual(await opened(), expected);
		assert.deepStrictEqual(await opened(), expected);
		assert.deepStrictEqual(await meta(), { a: [{ path: '/x', as: '/a2' }], b: [{ path: '/x', as: '/y' }], c: [], d: [] });
	});

	test('a plugin that is not approved takes nothing, also with a choice', async () => {
		screens({ a: { '/x': '/a2' } });
		rows.get('a')!.approvedDigest = 'before';
		assert.deepStrictEqual((await meta()).b, [{ path: '/x', as: '/x' }]);
		assert.ok(!('a' in await meta()));
	});
});

describe('admin/plugins/update: a choice alone', () => {
	async function run(params: Record<string, unknown>) {
		const manifest = loaded(OFFER);
		const digest = approvalSubject(manifest).digest;
		const applied: string[] = [];
		const logged: unknown[] = [];
		const endpoint = new UpdateEndpoint(
			{ manifest: () => manifest, applyChanges: async (name: string) => { applied.push(name); } } as never,
			{
				revocations: async () => 0,
				update: async () => ({ ok: true, before: { enabled: true, approvedDigest: digest, config: {}, placement: {} } }),
			} as never,
			{ log: async (_: unknown, __: unknown, info: unknown) => { logged.push(info); } } as never,
		);
		await endpoint.exec({ name: 'p', ...params } as never, { id: 'admin' } as never, null);
		return { applied, logged };
	}

	test('does not try the plugin again, and records what was chosen', async () => {
		assert.deepStrictEqual(await run({ placement: { pages: { '/p': '/p2' }, titles: {} } }), {
			applied: [],
			logged: [{ pluginName: 'p', version: '1.0.0', changes: ['placement'], placement: { before: {}, after: { pages: { '/p': '/p2' } } } }],
		});
	});

	test('with a switch or `retry` it does, as before', async () => {
		assert.deepStrictEqual((await run({ placement: {}, retry: true })).applied, ['p']);
		assert.deepStrictEqual((await run({ enabled: false, placement: {} })).applied, ['p']);
		assert.deepStrictEqual((await run({})).applied, ['p']);
	});
});
