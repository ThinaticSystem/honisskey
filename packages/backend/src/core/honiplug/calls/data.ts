/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What Valkey holds of one plugin. Every key of it is `plugin:<id>:…`, and an id holds no `:`, so the keys of one
// plugin are never those of another, also not of one whose id begins the same.
//
// A deletion leaves one key beside them, `plugin-deleted:<id>`: the number of revocations it was made at. A call
// that runs under an approval from before writes nothing any more, in any process and whether or not that process
// has heard of the revocation.

import type * as Redis from 'ioredis';

/** How long the mark of a deletion stays. No call runs nearly this long */
const DELETED_MARK_SEC = 60 * 60;

export const pluginKey = (pluginId: string, ...parts: string[]): string => ['plugin', pluginId, ...parts].join(':');
const deletedMarkKey = (pluginId: string) => `plugin-deleted:${pluginId}`;

// Looking and writing are one step, as a script is not interrupted
const WRITE_UNLESS_DELETED = `
if tonumber(redis.call('GET', KEYS[1]) or '0') > tonumber(ARGV[1]) then return false end
return redis.call(ARGV[2], KEYS[2], unpack(ARGV, 3))
`;

/**
 * One write of a call that runs under the approval of `revocations`. Answers as the command does, or null when
 * nothing was written because the data was deleted since
 */
export async function writePluginData(
	redis: Redis.Redis,
	pluginId: string,
	revocations: number,
	command: 'SET' | 'ZADD',
	key: string,
	...args: (string | number)[]
): Promise<unknown> {
	return await redis.eval(WRITE_UNLESS_DELETED, 2, deletedMarkKey(pluginId), key, revocations, command, ...args);
}

/**
 * At an approval: a mark that is left takes the approval's number of revocations. Calls of before the deletion stay
 * refused, and those of this approval write, also where the database was put back to fewer revocations since
 */
export async function followDeletedMark(redis: Redis.Redis, pluginId: string, revocations: number): Promise<void> {
	await redis.set(deletedMarkKey(pluginId), revocations, 'KEEPTTL', 'XX');
}

/** Deletes every key of the plugin. `revocations`: of the revocation that the deletion follows */
export async function deletePluginKeys(redis: Redis.Redis, pluginId: string, revocations: number): Promise<void> {
	// Before the keys are looked for: what was written by then is found, and nothing older is written after it
	await redis.set(deletedMarkKey(pluginId), revocations, 'EX', DELETED_MARK_SEC);

	// Neither `SCAN` nor its answer takes the prefix of the client into account, and a prefix may hold `[`
	const prefix = redis.options.keyPrefix ?? '';
	const match = `${prefix.replace(/[*?[\]\\]/g, '\\$&')}${pluginKey(pluginId, '*')}`;

	let cursor = '0';
	do {
		const [next, keys] = await redis.scan(cursor, 'MATCH', match, 'COUNT', 1_000);
		if (keys.length > 0) await redis.unlink(...keys.map(key => key.slice(prefix.length)));
		cursor = next;
	} while (cursor !== '0');
}
