/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What `admin/plugins/update` records and tries again

import * as assert from 'node:assert';
import { describe, test } from 'vitest';
import { approvalSubject } from '@/core/honiplug/manifest/approval.js';
import UpdateEndpoint from '@/server/api/endpoints/admin/plugins/update.js';
import { pluginDirectories } from '../../resources/honiplug/host.js';
import { put } from '../../resources/honiplug/package.js';

const directories = pluginDirectories();

describe('admin/plugins/update: a choice alone', () => {
	async function run(params: Record<string, unknown>) {
		const root = directories.make();
		put(root, 'p', {}, {}, { pages: [{ path: '/p', alternatives: ['/p2'] }] });
		const manifest = directories.load(root).p.manifest!;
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
