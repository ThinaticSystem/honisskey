/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as assert from 'node:assert';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, test, vi } from 'vitest';
import { loadConfig } from '@/config.js';
import Logger from '@/logger.js';
import { HoniPlugNotRun } from '@/core/honiplug/runner.js';
import { HoniPlugEndpointService } from '@/server/api/HoniPlugEndpointService.js';
import { RateLimiterService } from '@/server/api/RateLimiterService.js';

describe('HoniPlugEndpointService', () => {
	const loggerService = { getLogger: () => new Logger('test') } as never;
	const name = `a/${process.pid}`;
	const limit = { duration: 60000, max: 2 };
	const me = { id: 'me' };
	let redis: Redis;

	beforeAll(() => {
		redis = new Redis(loadConfig().redis);
	});

	afterAll(async () => {
		await redis.del(`limit:me:${name}`);
		redis.disconnect();
	});

	test('混雑で動かなかった呼び出しは、回数の制限に数えない', async () => {
		const rateLimiterService = new RateLimiterService(redis, loggerService);
		// 本番のほかでは働かない
		rateLimiterService['disabled'] = false;

		const plugin = { id: 'a', manifest: { server: { endpoints: { [name]: { params: { type: 'object' }, limit } } } } };
		const handleRequest = vi.fn();
		const [endpoint] = new HoniPlugEndpointService(
			{ plugins: new Map([['a', plugin]]), getStatus: async () => ({ approved: true, usable: true }) } as never,
			{ handleRequest } as never,
			{} as never,
			rateLimiterService,
			loggerService,
		).getEndpoints();

		const call = async () => {
			if (await rateLimiterService.limit({ ...limit, key: name }, me.id) != null) return 'limited';
			return await endpoint.exec({}, me as never, null).then(() => 'ran', err => err.code);
		};

		handleRequest.mockRejectedValue(new HoniPlugNotRun('busy', ''));
		for (let i = 0; i < 5; i++) assert.strictEqual(await call(), 'HONIPLUG_BUSY');

		handleRequest.mockResolvedValue({ ok: true, value: 'null' });
		assert.deepStrictEqual([await call(), await call(), await call()], ['ran', 'ran', 'limited']);
	});
});
