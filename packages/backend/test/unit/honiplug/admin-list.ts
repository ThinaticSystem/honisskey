/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The entries of `admin/plugins/list`

import * as assert from 'node:assert';
import { describe, test, vi } from 'vitest';
import { listPlugins } from '@/core/honiplug/admin-list.js';
import { assetServers } from '../../resources/honiplug/asset-server.js';
import { pluginDirectories } from '../../resources/honiplug/host.js';
import { put, putServerOnly } from '../../resources/honiplug/package.js';

const directories = pluginDirectories();
const host = assetServers(directories);

describe('plugin admin list: what keeps a screen from being served', () => {
	test.each([
		['closed', true, [{ kind: 'clientCodeNotAllowed' }]],
		['open', false, []],
	])('the admin list with the switch %s', async (_, closed, problems) => {
		const root = directories.make();
		put(root, 'screen');
		putServerOnly(root, 'server-only');
		put(root, 'broken', { 'client/x.exe': '' });
		const server = await host(root, { closed });

		assert.deepStrictEqual((await listPlugins(server.states)).map(plugin => [plugin.name, plugin.problems]), [
			['broken', []],
			['screen', problems],
			['server-only', []],
		]);
	});
});

describe('plugin admin list: one read of each state for one answer', () => {
	/** `ca` and `cb` with the same page, and a plugin without a screen, all approved */
	async function listing() {
		const root = directories.make();
		for (const id of ['ca', 'cb']) put(root, id, {}, {}, { pages: [{ path: '/shared' }] });
		putServerOnly(root, 'server-only');
		const server = await host(root);
		for (const id of ['ca', 'cb', 'server-only']) server.set(id);
		const read = server.rows.get.bind(server.rows);
		return { server, read };
	}

	test('each plugin is read once, with a screen or without', async () => {
		const { server, read } = await listing();
		const names: string[] = [];
		vi.spyOn(server.rows, 'get').mockImplementation(name => {
			names.push(name);
			return read(name);
		});
		await listPlugins(server.states);
		assert.deepStrictEqual(names.sort(), ['ca', 'cb', 'server-only']);
	});

	test('lists while the approval comes and goes: a plugin that is not approved takes nothing', async () => {
		const { server, read } = await listing();
		let reads = 0;
		// Another answer at every read of `ca`: approved, revoked, approved, ...
		vi.spyOn(server.rows, 'get').mockImplementation(name => name === 'ca' && reads++ % 2 === 1 ? undefined : read(name));

		const seen = new Set<string>();
		for (let i = 0; i < 4; i++) {
			const [ca, cb] = await listPlugins(server.states);
			const approval = ca.approval!.status;
			seen.add(approval);
			assert.deepStrictEqual(cb.problems, approval === 'approved' ? [{ kind: 'pagePathTaken', path: '/shared', by: 'ca' }] : [], `list ${i}: ca is ${approval}`);
		}

		assert.deepStrictEqual([...seen].sort(), ['approved', 'none']);
	});
});
