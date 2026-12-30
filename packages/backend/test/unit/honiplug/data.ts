/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What a call may still write after the data of its plugin was deleted, against the Valkey of the test configuration

import * as assert from 'node:assert';
import * as Redis from 'ioredis';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { loadConfig } from '@/config.js';
import { deletePluginKeys, followDeletedMark } from '@/core/honiplug/calls/data.js';
import type { Invocation } from '@/core/honiplug/calls/invocation.js';
import type { HoniPlugHostCallService } from '@/core/honiplug/calls/HoniPlugHostCallService.js';
import { makeHostCalls } from '../../resources/honiplug/host.js';

describe('plugin data: nothing is written back after it is deleted', () => {
	const id = `datatest${process.pid}`;
	let redis: Redis.Redis;
	let hostCalls: HoniPlugHostCallService;

	/** A call that runs under the approval of `revocations`, in whichever process */
	const running = (revocations: number) => ({ manifest: { id }, status: { revocations }, caller: null, subjects: new Set(), event: null, asModerator: false }) as unknown as Invocation;
	const set = (revocations: number, name: string, onlyIfAbsent = false, ttlMs?: bigint) => hostCalls.call(running(revocations), 'kv.set', [name, 'late', ttlMs, onlyIfAbsent]);
	const add = (revocations: number) => hostCalls.call(running(revocations), 'index.add', ['index', 1, 'member']);
	const keys = async () => (await redis.keys(`${redis.options.keyPrefix}plugin:${id}:*`)).map(key => key.slice(redis.options.keyPrefix!.length)).sort();

	beforeAll(() => {
		redis = new Redis.Redis(loadConfig().redis);
		hostCalls = makeHostCalls({ redisClient: redis });
	});

	afterAll(async () => {
		await deletePluginKeys(redis, id, 0);
		await redis.del(`plugin-deleted:${id}`);
		redis.disconnect();
	});

	test('a call of before the deletion writes while the data is there, and nothing once it is deleted', async () => {
		assert.strictEqual(await set(0, 'a'), true);
		assert.strictEqual(await set(0, 'a', true), false);
		assert.strictEqual(await set(0, 'b', true, 60_000n), true);
		assert.ok(await redis.pttl(`plugin:${id}:data:b`) > 0);

		await deletePluginKeys(redis, id, 1);

		assert.deepStrictEqual([await set(0, 'a'), await set(0, 'b', true, 60_000n)], [false, false]);
		await add(0);
		await hostCalls.markReachable(id, 'someone', 0, 60);
		assert.deepStrictEqual(await keys(), []);
	});

	test('a call of an approval given after the deletion writes', async () => {
		assert.strictEqual(await set(1, 'a'), true);
		await add(1);
		await hostCalls.markReachable(id, 'someone', 1, 60);
		assert.deepStrictEqual(await keys(), [`plugin:${id}:data:a`, `plugin:${id}:data:index`, `plugin:${id}:reachable:someone`]);
		assert.ok(await redis.ttl(`plugin-deleted:${id}`) > 0);
	});

	test('an approval over a database that was put back writes again, and one after a deletion keeps the older calls out', async () => {
		await deletePluginKeys(redis, id, 3);
		// The database says 0 revocations again, and the plugin is approved
		await followDeletedMark(redis, id, 0);
		assert.strictEqual(await set(0, 'a'), true);

		await deletePluginKeys(redis, id, 1);
		await followDeletedMark(redis, id, 1);
		assert.deepStrictEqual([await set(0, 'b'), await set(1, 'c')], [false, true]);
		assert.ok(await redis.ttl(`plugin-deleted:${id}`) > 0);
		await redis.del(`plugin-deleted:${id}`);
		// Without a deletion an approval leaves no mark
		await followDeletedMark(redis, id, 1);
		assert.strictEqual(await redis.exists(`plugin-deleted:${id}`), 0);
	});
});
