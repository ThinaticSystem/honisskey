/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// A revocation is never undone by a write that overlaps it, against the PostgreSQL of the test configuration. Both
// are made to wait for the same row, so that each order of the two happens in every run

import * as assert from 'node:assert';
import { afterAll, beforeAll, beforeEach, describe, test, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import { loadConfig } from '@/config.js';
import { approvalSubject } from '@/core/honiplug/manifest/approval.js';
import type { PluginManifest } from '@/core/honiplug/manifest/manifest.js';
import { HoniPlugStateService, type StateWritten } from '@/core/honiplug/HoniPlugStateService.js';
import { MiHoniPlugState } from '@/models/HoniPlugState.js';
import { createPostgresDataSource } from '@/postgres.js';
import { install } from '../../resources/honiplug/package.js';
import { pluginDirectories } from '../../resources/honiplug/host.js';

const directories = pluginDirectories();

describe('plugin revocation: a write that overlaps it', () => {
	let db: DataSource;
	let states: HoniPlugStateService;
	let manifest: PluginManifest;

	beforeAll(async () => {
		const root = directories.make();
		install(root, 'p');
		manifest = directories.load(root).p.manifest!;
		db = await createPostgresDataSource(loadConfig()).initialize();
		states = new HoniPlugStateService(loadConfig(), db.getRepository(MiHoniPlugState) as never);
	}, 60_000);

	afterAll(async () => {
		await db.destroy();
	});

	const approve = async (revocations: number) => states.update('p', { enabled: true, approve: { ...approvalSubject(manifest), revocations } });

	beforeEach(async () => {
		assert.ok((await approve(await states.revocations('p'))).ok);
	});

	/** Resolves once `count` statements wait for a row */
	const waiting = (count: number) => vi.waitFor(async () => {
		const [{ found }] = await db.query('SELECT count(*)::int AS "found" FROM "pg_stat_activity" WHERE "datname" = current_database() AND "wait_event_type" = \'Lock\'');
		assert.strictEqual(found, count);
	}, { timeout: 5_000, interval: 5 });

	/** Lets both run at once: each waits for the row, `first` before `second` */
	async function overlapping<TFirst, TSecond>(first: () => Promise<TFirst>, second: () => Promise<TSecond>): Promise<[TFirst, TSecond]> {
		const holder = db.createQueryRunner();
		try {
			await holder.startTransaction();
			await holder.query('SELECT 1 FROM "plugin_state" WHERE "name" = \'p\' FOR UPDATE');

			const firstDone = first();
			await waiting(1);
			const secondDone = second();
			await waiting(2);
			await holder.commitTransaction();
			return await Promise.all([firstDone, secondDone]);
		} finally {
			await holder.release();
		}
	}

	const writes = [
		{ what: 'saving the config', write: () => states.update('p', { config: { a: 1 } }), after: { ok: true } },
		{ what: 'turning it off', write: () => states.update('p', { enabled: false }), after: { ok: true } },
		{ what: 'approving what was reviewed', write: async (revocations: number) => approve(revocations), after: { ok: false, why: 'revoked' } },
		{
			what: 'choosing where it appears',
			write: () => states.update('p', { placement: { value: {}, declared: approvalSubject(manifest).digest } }),
			after: { ok: false, why: 'unapproved' },
		},
	] satisfies { what: string; write: (revocations: number) => Promise<StateWritten>; after: { ok: boolean; why?: string } }[];

	const state = async () => {
		const { approval, enabled, revocations } = await states.status(manifest);
		return { approval, enabled, revocations };
	};

	test.each(writes)('$what just before the revocation', async ({ write }) => {
		const revocations = await states.revocations('p');

		const [written] = await overlapping(() => write(revocations), () => states.revoke('p'));

		assert.strictEqual(written.ok, true);
		assert.deepStrictEqual(await state(), { approval: 'none', enabled: false, revocations: revocations + 1 });
	});

	test.each(writes)('$what just after the revocation', async ({ write, after }) => {
		const revocations = await states.revocations('p');

		const [, { ok, ...rest }] = await overlapping(() => states.revoke('p'), () => write(revocations));

		assert.deepStrictEqual({ ok, ...('why' in rest ? { why: rest.why } : {}) }, after);
		assert.deepStrictEqual(await state(), { approval: 'none', enabled: false, revocations: revocations + 1 });
	});
});
