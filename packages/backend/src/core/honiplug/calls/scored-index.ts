/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Reading a range of a plugin's index. An index grows over many calls, so what one call stores says nothing about
// what one read returns: the range is measured inside Valkey, and none of it is sent to the server when it is over.

import type * as Redis from 'ioredis';

/**
 * Members are taken from the set this many at a time, which is all that the script holds beyond the limit.
 * Returns -1 as soon as the members are longer than the limit together, and -2 as soon as there are too many.
 */
const RANGE_WITHIN = `
local offset, count, maxBytes, maxMembers = tonumber(ARGV[4]), tonumber(ARGV[5]), tonumber(ARGV[6]), tonumber(ARGV[7])
local found, bytes = {}, 0
while #found < count do
	local take = math.min(16, count - #found)
	local page = redis.call(ARGV[1], KEYS[1], ARGV[2], ARGV[3], 'LIMIT', offset + #found, take)
	for i = 1, #page do
		bytes = bytes + #page[i]
		if bytes > maxBytes then return -1 end
		found[#found + 1] = page[i]
		if #found > maxMembers then return -2 end
	end
	if #page < take then break end
end
return found
`;

type Score = string | number;

/** `from` and `to` in the order the command takes them */
export type IndexRange = { command: 'zrangebyscore' | 'zrevrangebyscore'; from: Score; to: Score; offset: number; count: number };

/**
 * The members in the range; `bytes` when they are longer than `maxBytes` together, `members` when there are more than
 * `maxMembers`. None of them is sent to the server then
 */
export async function rangeWithin(
	redis: Redis.Redis,
	key: string,
	range: IndexRange,
	maxBytes: number,
	maxMembers: number,
): Promise<string[] | 'bytes' | 'members'> {
	const found = await redis.eval(
		RANGE_WITHIN, 1, key,
		range.command, range.from, range.to, range.offset, range.count, maxBytes, maxMembers,
	) as string[] | number;
	if (Array.isArray(found)) return found;
	return found === -1 ? 'bytes' : 'members';
}
