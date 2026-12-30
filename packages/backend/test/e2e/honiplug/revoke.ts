/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * Requests that overlap a revocation. That none of them can undo it, in either order, is in
 * test/unit/honiplug/revocation.ts. Run with HONIPLUG_PLUGINS_DIR holding the `probe` plugin (as for limits.ts).
 */
process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { beforeAll, describe, test } from 'vitest';
import { signup } from '../../utils.js';
import { approvePlugin, call, listedPlugin, updatePlugin } from '../../resources/honiplug/api.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

describe('HoniPlug: revoking an approval', () => {
	let root: any;
	let alice: any;

	beforeAll(async () => {
		root = await signup({ username: 'root' });
		alice = await signup({ username: 'revoke_alice' });
	}, 120_000);

	const listed = () => listedPlugin(root, 'probe');
	const update = (changes: Record<string, unknown>) => updatePlugin(root, 'probe', changes);
	const approve = () => approvePlugin(root, 'probe');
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

	/** Each prepares a request, and gives back what sends it */
	test.each([
		['saving the config', async () => () => update({ config: { greeting: 'overlapping' } })],
		['approving what was reviewed', async () => {
			const { declarationDigest } = await listed();
			return () => update({ enabled: true, declarationDigest });
		}],
		['turning it off', async () => () => update({ enabled: false })],
		['a user saving settings', async () => () => call('i/plugin-settings/update', { name: 'probe', value: { color: 'overlapping' } }, alice)],
	])('%s while it is revoked: the revocation holds', async (_, prepare) => {
		assert.strictEqual((await approve()).status, 204);
		const send = await prepare();

		const [revoked] = await Promise.all([revoke(), send()]);

		assert.strictEqual(revoked.status, 204);
		assert.strictEqual((await listed()).approval.status, 'none');
	});
});
