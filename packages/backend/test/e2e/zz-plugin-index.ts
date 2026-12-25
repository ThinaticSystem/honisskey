/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * What one read of an index gives a plugin is bounded in size, not only in count. Run with MISSKEY_PLUGINS_DIR
 * holding the `ixprobe` plugin (plugin-sources/plugins/ixprobe).
 */
process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { beforeAll, describe, test } from 'vitest';
import { api, signup } from '../utils.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (path: string, params: any, me?: any) => api(path as never, params as never, me) as Promise<{ status: number; body: any }>;

/** BUDGET.indexRange.bytes */
const BYTES = 1024 * 1024;
const REFUSED = new RegExp(`longer than ${BYTES} bytes`);

describe('plugin host: what one read of an index gives', () => {
	let root: any;
	let alice: any;

	beforeAll(async () => {
		root = await signup({ username: 'root' });
		alice = await signup({ username: 'index_alice' });
		const declarationDigest = (await call('admin/plugins/list', {}, root)).body.find((p: any) => p.name === 'ixprobe').declarationDigest;
		assert.strictEqual((await call('admin/plugins/update', { name: 'ixprobe', enabled: true, declarationDigest }, root)).status, 204);
	}, 120_000);

	const fill = async (index: string, from: number, count: number, size: number, char = 'x') => {
		const res = await call('ixprobe/fill', { index, from, count, size, char }, alice);
		assert.strictEqual(res.status, 200, JSON.stringify(res.body));
	};
	const range = async (index: string, more: Record<string, unknown> = {}) => {
		const res = await call('ixprobe/range', { index, ...more }, alice);
		assert.strictEqual(res.status, 200, JSON.stringify(res.body));
		return res.body as { ok: boolean; count?: number; chars?: number; error?: string };
	};

	test('members that are together as long as the limit are all given', async () => {
		await fill('full', 0, 16, BYTES / 16);
		assert.deepStrictEqual(await range('full'), { ok: true, count: 16, chars: BYTES });
	});

	test('a little more and the call fails with the reason: nothing is cut off, a smaller read still works', async () => {
		await fill('over', 0, 16, BYTES / 16);
		await fill('over', 16, 1, 8);
		const all = await range('over');
		assert.strictEqual(all.ok, false);
		assert.match(all.error!, REFUSED);
		assert.deepStrictEqual(await range('over', { limit: 16 }), { ok: true, count: 16, chars: BYTES });
		assert.deepStrictEqual(await range('over', { offset: 16 }), { ok: true, count: 1, chars: 8 });
	});

	test('long members are refused in either order', async () => {
		await fill('long', 0, 8, 200_000);
		for (const descending of [false, true]) assert.match((await range('long', { descending })).error ?? '', REFUSED);
		assert.deepStrictEqual(await range('long', { limit: 5, descending: true }), { ok: true, count: 5, chars: 1_000_000 });
	});

	test('bytes count, not characters', async () => {
		// 400,000 characters of three bytes each
		await fill('wide', 0, 4, 100_000, 'あ');
		assert.match((await range('wide')).error ?? '', REFUSED);
		assert.strictEqual((await range('wide', { limit: 3 })).count, 3);
	});
});
