/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What clients are told of the plugins (`pluginClients` of `meta`), and which plugin has a page path. The state service is
// the real one over rows kept here; two services over the same rows stand for two processes

import * as assert from 'node:assert';
import { createHash } from 'node:crypto';
import { describe, test } from 'vitest';
import { listPlugins } from '@/core/honiplug/admin-list.js';
import { listedScreens, pluginClientsMeta } from '@/core/honiplug/client-meta.js';
import { approvalSubject } from '@/core/honiplug/manifest/approval.js';
import { assetServers } from '../../resources/honiplug/asset-server.js';
import { pluginDirectories, statesOver } from '../../resources/honiplug/host.js';
import { put, putServerOnly } from '../../resources/honiplug/package.js';

const directories = pluginDirectories();
const host = assetServers(directories);

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

describe('plugin boot list (pluginClients)', () => {
	test('one entry of an approved plugin, with no words and no list of files', async () => {
		const root = directories.make();
		put(root, 'full', { 'locale.en-US.json': JSON.stringify({ _manifest: { title: 'Title' }, b: 'en b' }) }, { icon: 'ti ti-star' }, { pages: [{ path: '/full', replace: true }], uses: ['page'], coreApi: ['i'] });
		put(root, 'bare');
		const server = await host(root);
		server.set('full');
		server.set('bare');
		assert.deepStrictEqual(await server.boot(), [
			{ id: 'bare', version: '1.0.0', digest: server.digestOf('bare'), state: 'on', icon: null, apiVersion: 1, entry: 'client/index.js', pages: [], uses: [], coreApi: [] },
			{ id: 'full', version: '1.0.0', digest: server.digestOf('full'), state: 'on', icon: 'ti ti-star', apiVersion: 1, entry: 'client/index.js', pages: [{ path: '/full', replace: true }], uses: ['page'], coreApi: ['i'] },
		]);
	});

	test('turned off, not configured or failed: off; starting: on', async () => {
		const root = directories.make();
		for (const id of ['disabled', 'failed', 'starting']) put(root, id);
		put(root, 'unset', { 'plugin.component.wasm': 'not run' }, { component: 'plugin.component.wasm', config: { type: 'object', properties: { key: { type: 'string' } } }, requires: ['key'] });
		const server = await host(root);
		for (const id of ['failed', 'starting', 'unset']) server.set(id);
		server.set('disabled', { enabled: false });
		server.states.runStates.setFailure('failed', 'no');
		server.states.runStates.setPreparing('starting', true);
		assert.deepStrictEqual((await server.boot())!.map(entry => [entry.id, entry.state]), [['disabled', 'off'], ['failed', 'off'], ['starting', 'on'], ['unset', 'off']]);
	});

	test('not approved, changed, broken or without a screen: not named', async () => {
		const root = directories.make();
		put(root, 'approved');
		put(root, 'never');
		put(root, 'changed');
		put(root, 'broken', { 'client/x.exe': '' });
		putServerOnly(root, 'server-only');
		const server = await host(root);
		server.set('approved');
		server.set('server-only');
		server.set('changed', { approvedDigest: sha256('before') });
		assert.deepStrictEqual((await server.boot())!.map(entry => entry.id), ['approved']);
	});

	test('nothing to list: no field at all', async () => {
		const root = directories.make();
		put(root, 'never');
		const server = await host(root);
		assert.deepStrictEqual(await pluginClientsMeta(server.states), {});
		assert.deepStrictEqual(await pluginClientsMeta((await host(directories.make())).states), {});
	});

	test('a server that does not allow screen code lists none', async () => {
		const root = directories.make();
		put(root, 'sample');
		const server = await host(root, { closed: true });
		server.set('sample');
		assert.deepStrictEqual(await pluginClientsMeta(server.states), {});
	});
});

describe('plugin pages: two plugins with the same path', () => {
	/** `id` with these pages, all approved unless `approved` says otherwise */
	async function screens(pages: Record<string, string[]>, approved = Object.keys(pages), root = directories.make()) {
		for (const [id, paths] of Object.entries(pages)) put(root, id, {}, {}, { pages: paths.map(path => ({ path })) });
		const server = await host(root);
		for (const id of approved) server.set(id);
		return server;
	}

	const listedPages = async (server: Awaited<ReturnType<typeof host>>) =>
		Object.fromEntries((await server.boot() ?? []).map(entry => [entry.id, entry.pages.map(page => page.path)]));
	const problems = async (server: Awaited<ReturnType<typeof host>>) =>
		Object.fromEntries((await listPlugins(server.states)).map(plugin => [plugin.name, plugin.problems]));
	const taken = (path: string, by: string) => ({ kind: 'pagePathTaken', path, by });

	test('the earlier directory name keeps the path; the later one loses that page only', async () => {
		// Made in the other order: the names decide
		const server = await screens({ 'b-second': ['/b-only', '/shared'], 'a-first': ['/shared', '/a-only'] });
		assert.deepStrictEqual(await listedPages(server), { 'a-first': ['/shared', '/a-only'], 'b-second': ['/b-only'] });
		assert.deepStrictEqual(await problems(server), { 'a-first': [], 'b-second': [taken('/shared', 'a-first')] });
		const entry = (await server.boot())![1];
		assert.deepStrictEqual([entry.id, entry.entry, entry.state, entry.digest], ['b-second', 'client/index.js', 'on', server.digestOf('b-second')]);
		assert.strictEqual(await server.status('b-second', 'client/index.js'), 200);
	});

	test('a page that was taken holds nothing: the next plugin is held back by the first only', async () => {
		const server = await screens({ a: ['/x'], b: ['/x', '/y'], c: ['/x', '/y', '/z'] });
		assert.deepStrictEqual(await listedPages(server), { a: ['/x'], b: ['/y'], c: ['/z'] });
		assert.deepStrictEqual((await problems(server)).c, [taken('/x', 'a'), taken('/y', 'b')]);
	});

	test('only the same text is the same path', async () => {
		const server = await screens({ a: ['/p', '/:name'], b: ['/P', '/p?x', '/%70', '/other'] });
		assert.deepStrictEqual(await listedPages(server), { a: ['/p', '/:name'], b: ['/P', '/p?x', '/%70', '/other'] });
		assert.deepStrictEqual(await problems(server), { a: [], b: [] });
	});

	test('a plugin that is not approved takes nothing', async () => {
		const root = directories.make();
		const server = await screens({ a: ['/shared'], b: ['/shared'] }, ['b'], root);
		assert.deepStrictEqual(await listedPages(server), { b: ['/shared'] });
		assert.deepStrictEqual(await problems(server), { a: [], b: [] });
		// Changed since its approval: not listed, so it takes nothing either
		server.set('a', { approvedDigest: sha256('before') });
		assert.deepStrictEqual(await listedPages(server), { b: ['/shared'] });
	});

	test('revoking the earlier one gives the page back, approving it again takes it again', async () => {
		const server = await screens({ a: ['/shared'], b: ['/shared'] });
		const digests = [server.digestOf('a'), server.digestOf('b')];
		assert.deepStrictEqual(await listedPages(server), { a: ['/shared'], b: [] });
		server.rows.delete('a');
		assert.deepStrictEqual(await listedPages(server), { b: ['/shared'] });
		assert.deepStrictEqual((await problems(server)).b, []);
		server.set('a', { revocations: 1 });
		assert.deepStrictEqual(await listedPages(server), { a: ['/shared'], b: [] });
		assert.deepStrictEqual([server.digestOf('a'), server.digestOf('b')], digests);
	});

	test('a plugin that is turned off or failed keeps its pages: processes agree', async () => {
		const root = directories.make();
		const server = await screens({ a: ['/shared'], b: ['/shared'], c: ['/other'], d: ['/other'] }, undefined, root);
		server.set('a', { enabled: false });
		server.states.runStates.setFailure('c', 'could not start here');
		const expected = { a: ['/shared'], b: [], c: ['/other'], d: [] };
		assert.deepStrictEqual(await listedPages(server), expected);
		assert.deepStrictEqual((await problems(server)).b, [taken('/shared', 'a')]);
		// Another process over the same directory and rows, in which nothing failed
		const other = await host(root);
		for (const [id, row] of server.rows) other.rows.set(id, row);
		assert.deepStrictEqual(await listedPages(other), expected);
	});

	test('a server that does not allow screen code lists none and takes nothing', async () => {
		const root = directories.make();
		for (const id of ['a', 'b']) put(root, id, {}, {}, { pages: [{ path: '/shared' }] });
		const server = await host(root, { closed: true });
		for (const id of ['a', 'b']) server.set(id);
		assert.strictEqual(await server.boot(), undefined);
		assert.deepStrictEqual(await problems(server), { a: [{ kind: 'clientCodeNotAllowed' }], b: [{ kind: 'clientCodeNotAllowed' }] });
	});
});

type Row = { enabled: boolean; approvedDigest: string; config: Record<string, unknown>; placement: Record<string, unknown>; revocations: number };

describe('plugin screens: paths as an admin chose them', () => {
	const rows = new Map<string, Row>();

	/** A process over the rows */
	const service = () => statesOver(name => rows.get(name));

	/** `a`, `b`, `c`, `d`, each approved, with the stored choice of each */
	function screens(chosen: Record<string, Record<string, string>>) {
		const root = directories.make();
		put(root, 'a', {}, {}, { pages: [{ path: '/x', alternatives: ['/a2'] }] });
		put(root, 'b', {}, {}, { pages: [{ path: '/x', alternatives: ['/b2', '/y'] }] });
		put(root, 'c', {}, {}, { pages: [{ path: '/y' }] });
		put(root, 'd', {}, {}, { pages: [{ path: '/x', alternatives: ['/a2', '/d2'] }] });
		const plugins = directories.load(root, { clientCode: '1' });
		rows.clear();
		for (const [id, plugin] of Object.entries(plugins)) rows.set(id, { enabled: true, approvedDigest: approvalSubject(plugin.manifest!).digest, config: {}, placement: chosen[id] === undefined ? {} : { pages: chosen[id] }, revocations: 0 });
	}

	const opened = async () => Object.fromEntries((await listedScreens(service())).map(screen => [screen.manifest.id, { pages: screen.pages.map(page => page.path), taken: screen.taken }]));
	const meta = async () => Object.fromEntries((await pluginClientsMeta(service())).pluginClients!.map(entry => [entry.id, entry.pages]));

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
