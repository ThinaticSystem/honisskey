/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What Valkey holds of one plugin. Every key of it is `plugin:<id>:…`, and an id holds no `:`, so the keys of one
// plugin are never those of another, also not of one whose id begins the same.

import type * as Redis from 'ioredis';

export async function deletePluginKeys(redis: Redis.Redis, pluginId: string): Promise<void> {
	// Neither `SCAN` nor its answer takes the prefix of the client into account, and a prefix may hold `[`
	const prefix = redis.options.keyPrefix ?? '';
	const match = `${prefix.replace(/[*?[\]\\]/g, '\\$&')}plugin:${pluginId}:*`;
	let cursor = '0';
	do {
		const [next, keys] = await redis.scan(cursor, 'MATCH', match, 'COUNT', 1_000);
		if (keys.length > 0) await redis.unlink(...keys.map(key => key.slice(prefix.length)));
		cursor = next;
	} while (cursor !== '0');
}
