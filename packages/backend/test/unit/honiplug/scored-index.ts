/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Reading a range of a plugin's index against the Valkey of the test configuration

import * as assert from 'node:assert';
import * as Redis from 'ioredis';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { loadConfig } from '@/config.js';
import { rangeWithin } from '@/core/honiplug/calls/scored-index.js';

describe('plugin index: what a range gives the server', () => {
	const key = `plugin-test:range:${process.pid}`;
	let redis: Redis.Redis;

	beforeAll(async () => {
		redis = new Redis.Redis(loadConfig().redis);
		await redis.del(key);
		await redis.zadd(key, ...Array.from({ length: 40 }, (_, i) => [i, `m${String(i).padStart(2, '0')}`]).flat());
	});

	afterAll(async () => {
		await redis.del(key);
		redis.disconnect();
	});

	const range = (count: number) => ({ command: 'zrangebyscore' as const, from: '-inf', to: '+inf', offset: 0, count });

	test('the members while there are no more of them than allowed', async () => {
		assert.strictEqual((await rangeWithin(redis, key, range(20), 1_000, 20) as string[]).length, 20);
		assert.strictEqual((await rangeWithin(redis, key, range(41), 1_000, 40) as string[]).length, 40);
	});

	test('none of them when there are more, or when they are longer than allowed', async () => {
		assert.strictEqual(await rangeWithin(redis, key, range(21), 1_000, 20), 'members');
		assert.strictEqual(await rangeWithin(redis, key, range(40), 100, 40), 'bytes');
	});
});
