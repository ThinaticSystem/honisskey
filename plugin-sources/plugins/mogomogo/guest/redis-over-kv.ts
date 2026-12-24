import { get, set, delete as remove, expire } from "honi:plugin-host/kv@0.2.0";
import * as index from "honi:plugin-host/scored-index@0.2.0";
import type { RedisClient } from "../../lib/src/server/storage-provider/provider/redis/provider.ts";

type Bound = { tag: "unbounded" } | { tag: "inclusive" | "exclusive"; val: number };

const bound = (value: number | string): Bound => {
	if (typeof value === "number") return { tag: "inclusive", val: value };
	if (value === "-inf" || value === "+inf") return { tag: "unbounded" };
	if (value.startsWith("(")) return { tag: "exclusive", val: Number(value.slice(1)) };
	return { tag: "inclusive", val: Number(value) };
};

/** The library's `RedisClient` on top of the two generic host interfaces, so `RedisStorageProvider` is used unchanged */
export const createHostRedisClient = (prefix = ""): RedisClient => {
	const k = (key: string) => prefix + key;
	const client = {
		get: async (key: string) => get(k(key)) ?? null,
		set: async (key: string, value: string, _px: "PX", ms: number, condition?: "NX") =>
			set(k(key), value, BigInt(ms), condition === "NX") ? "OK" : null,
		del: async (...keys: string[]) => remove(keys.map(k)),
		pexpire: async (key: string, ms: number) => (expire(k(key), BigInt(ms)) ? 1 : 0),
		zadd: async (key: string, score: number, member: string) => index.add(k(key), score, member),
		zrem: async (key: string, ...members: string[]) => index.remove(k(key), members),
		zcount: async (key: string, min: number | string, max: number | string) =>
			index.count(k(key), bound(min), bound(max)),
		zremrangebyscore: async (key: string, min: number | string, max: number | string) =>
			index.removeRange(k(key), bound(min), bound(max)),
		zrangebyscore: async (key: string, min: number | string, max: number | string) =>
			index.range(k(key), bound(min), bound(max), false, 0, undefined),
		zrevrangebyscore: async (
			key: string,
			max: number | string,
			min: number | string,
			_limit: "LIMIT",
			offset: number,
			count: number,
		) => index.range(k(key), bound(min), bound(max), true, offset, count),
	};
	return client as RedisClient;
};
