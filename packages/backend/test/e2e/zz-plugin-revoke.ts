/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * A revocation is never undone by a write that overlaps it. Run with MISSKEY_PLUGINS_DIR pointing at a directory
 * with the `probe` plugin of plugin-sources/plugins (the one of zz-plugin-host.ts works).
 */
process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { beforeAll, describe, test } from 'vitest';
import { api, signup } from '../utils.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (path: string, params: any, me?: any) => api(path as never, params as never, me) as Promise<{ status: number; body: any }>;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const ROUNDS = 40;
/** `sets` runs of `ROUNDS` with no gap, then one with the other request sent this long after the revocation */
const TIMINGS = [{ gapMs: 0, sets: 3 }, { gapMs: 10, sets: 1 }, { gapMs: 25, sets: 1 }];

describe('plugin host: revoking an approval', () => {
	let root: any;
	let alice: any;

	beforeAll(async () => {
		root = await signup({ username: 'root' });
		alice = await signup({ username: 'revoke_alice' });
	}, 120_000);

	const listed = async () => (await call('admin/plugins/list', {}, root)).body.find((p: any) => p.name === 'probe');
	const update = (params: Record<string, unknown>) => call('admin/plugins/update', { name: 'probe', ...params }, root);
	const approve = async () => update({ enabled: true, declarationDigest: (await listed()).declarationDigest });
	const revoke = () => update({ revoke: true });

	test('a review made before a revocation approves nothing, a new one does', async () => {
		const early = (await listed()).declarationDigest;
		assert.strictEqual((await revoke()).status, 204);
		const refused = await update({ enabled: true, declarationDigest: early });
		assert.strictEqual(refused.body?.error?.code, 'DECLARATION_CHANGED', 'a plugin that was never approved');
		assert.strictEqual((await approve()).status, 204);
		const reviewed = (await listed()).declarationDigest;
		assert.strictEqual((await revoke()).status, 204);
		assert.strictEqual((await update({ enabled: true, declarationDigest: reviewed })).body?.error?.code, 'DECLARATION_CHANGED');
		assert.strictEqual((await listed()).approval.status, 'none');
		assert.strictEqual((await approve()).status, 204);
		assert.strictEqual((await listed()).approval.status, 'approved');
	});

	/** Each returns how to send the request that overlaps, prepared before the revocation is sent */
	const others: Record<string, (round: number) => Promise<() => Promise<{ status: number }>>> = {
		'saving the config': async round => () => update({ config: { greeting: `n${round}` } }),
		'approving what was reviewed': async () => {
			const declarationDigest = (await listed()).declarationDigest;
			return () => update({ enabled: true, declarationDigest });
		},
		'turning it off': async () => () => update({ enabled: false }),
		'a user saving settings': async round => () => call('i/plugin-settings/update', { name: 'probe', value: { color: `c${round}` } }, alice),
	};

	for (const [what, prepare] of Object.entries(others)) {
		for (const { gapMs, sets } of TIMINGS) {
			test(`revoking and ${what}, ${gapMs} ms apart: the revocation holds`, async () => {
				const undone: number[] = [];
				for (let set = 0; set < sets; set++) {
					let count = 0;
					for (let round = 0; round < ROUNDS; round++) {
						assert.strictEqual((await approve()).status, 204);
						const other = await prepare(round);
						// Without a gap, the two sets differ in which request leaves first
						const otherFirst = gapMs === 0 && set % 2 === 1;
						const first = otherFirst ? other() : revoke();
						if (gapMs > 0) await sleep(gapMs);
						const second = otherFirst ? revoke() : other();
						const [a, b] = await Promise.all([first, second]);
						assert.strictEqual((otherFirst ? b : a).status, 204, 'the revocation itself succeeds');
						if ((await listed()).approval.status !== 'none') count++;
					}
					undone.push(count);
				}
				console.log(`[revoke] ${what}, gap ${gapMs} ms: undone per ${ROUNDS} rounds = ${undone.join(', ')}`);
				assert.deepStrictEqual(undone, undone.map(() => 0));
			}, 300_000);
		}
	}
});
