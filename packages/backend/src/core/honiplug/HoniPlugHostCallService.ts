/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import fetch, { Headers } from 'node-fetch';
import { In } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { UsersRepository } from '@/models/_.js';
import type { MiMeta } from '@/models/Meta.js';
import type { Config } from '@/config.js';
import type Logger from '@/logger.js';
import { bindThis } from '@/decorators.js';
import { CacheService } from '@/core/CacheService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { RoleService } from '@/core/RoleService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { pluginDataKey } from './HoniPlugService.js';
import type { HoniPlugInvocation } from './runner.js';

const MAX_OUTPUT_LENGTH = 1024 * 1024;
const MAX_RESPONSE_SIZE = 4 * 1024 * 1024;
const MAX_INDEX_MEMBERS = 10000;
const MAX_LITE_USERS = 100;

type Bound = { tag: 'unbounded' } | { tag: 'inclusive' | 'exclusive'; val: number };
/** Who a plugin can name: who called it, who the parameters or the event name, and who used it lately */
type Range = 'caller' | 'subject' | 'reachable';

const min = (bound: Bound) => bound.tag === 'unbounded' ? '-inf' : bound.tag === 'exclusive' ? `(${bound.val}` : bound.val;
const max = (bound: Bound) => bound.tag === 'unbounded' ? '+inf' : bound.tag === 'exclusive' ? `(${bound.val}` : bound.val;

export function parseOutput(json: string): any {
	if (json.length > MAX_OUTPUT_LENGTH) throw new Error('The output of the plugin is too long');
	return JSON.parse(json);
}

/** The functions of `honiplug:host`, which plugins call (`honiplug/wit`) */
@Injectable()
export class HoniPlugHostCallService {
	private logger: Logger;

	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.redis)
		private redisClient: Redis.Redis,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		private cacheService: CacheService,
		private globalEventService: GlobalEventService,
		private httpRequestService: HttpRequestService,
		private moderationLogService: ModerationLogService,
		private roleService: RoleService,
		private userEntityService: UserEntityService,
		private loggerService: LoggerService,
	) {
		this.logger = this.loggerService.getLogger('honiplug');
	}

	@bindThis
	public async call(invocation: HoniPlugInvocation, name: string, args: any[]): Promise<unknown> {
		const { plugin, status, caller } = invocation;
		const key = (name: string) => pluginDataKey(plugin.id, status.dataId, `data:${name}`);

		switch (name) {
			case 'kv.get': return await this.redisClient.get(key(args[0])) ?? undefined;
			case 'kv.set': {
				const [name, value, ttl, onlyIfAbsent] = args;
				const options = [...(ttl != null ? ['PX', Number(ttl)] : []), ...(onlyIfAbsent ? ['NX'] : [])] as [];
				return await this.redisClient.set(key(name), value, ...options) != null;
			}
			case 'kv.delete': return args[0].length > 0 ? await this.redisClient.del(args[0].map(key)) : 0;
			case 'kv.expire': return await this.redisClient.pexpire(key(args[0]), Number(args[1])) === 1;

			case 'scored-index.add': await this.redisClient.zadd(key(args[0]), args[1], args[2]); return;
			case 'scored-index.remove': return args[1].length > 0 ? await this.redisClient.zrem(key(args[0]), args[1]) : 0;
			case 'scored-index.count': return await this.redisClient.zcount(key(args[0]), min(args[1]), max(args[2]));
			case 'scored-index.range': {
				const [name, from, to, descending, offset, limit] = args;
				const page = ['LIMIT', offset, Math.min(limit ?? MAX_INDEX_MEMBERS, MAX_INDEX_MEMBERS)] as const;
				return descending
					? await this.redisClient.zrevrangebyscore(key(name), max(to), min(from), ...page)
					: await this.redisClient.zrangebyscore(key(name), min(from), max(to), ...page);
			}
			case 'scored-index.removeRange': return await this.redisClient.zremrangebyscore(key(args[0]), min(args[1]), max(args[2]));

			case 'events.sendToUser': return await this.sendToUser(invocation, args[0], args[1], args[2]);
			case 'events.publish': return await this.publish(invocation, null, args[0], args[1], args[2], args[3]);
			case 'events.publishTo': return await this.publish(invocation, args[0], args[1], args[2], args[3], args[4]);

			case 'users.exists': return await this.usersRepository.existsBy({ id: In(await this.inRange(invocation, [args[0]], ['caller', 'subject', 'reachable'])) });
			case 'users.visibleToCaller': return await this.visibleToCaller(invocation, args[0], args[1]);
			case 'users.getLite': return await this.getLite(invocation, args[0]);

			case 'policies.getOfCaller': {
				if (!Object.hasOwn(plugin.manifest.policies ?? {}, args[0])) throw new Error(`Undeclared policy: ${args[0]}`);
				const policies = await this.roleService.getUserPolicies(caller?.id ?? null) as Record<string, any>;
				return JSON.stringify(policies[`${plugin.id}:${args[0]}`]);
			}

			case 'config.get': return JSON.stringify(status.config.value);
			case 'config.isSet': return ![undefined, null, ''].includes(status.config.get(args[0]));
			case 'config.isEnabled': return status.usable;

			case 'moderation.log': return await this.writeModerationLog(invocation, args[0], args[1], args[2]);

			case 'http-out.send': return await this.sendHttp(invocation, args[0], args[1], args[2], args[3]);

			case 'logger.write': {
				const [level, message, attributes] = args;
				this.logger.write({ level, message: `[${plugin.id}] ${message}`, attributes: attributes != null ? parseOutput(attributes) : undefined });
				return;
			}

			default: throw new Error(`Unknown function: ${name}`);
		}
	}

	//#region users

	/** From now on, for `sec` seconds, the plugin can reach the user */
	@bindThis
	public async setReachable({ plugin, status }: HoniPlugInvocation, userId: string, sec: number): Promise<void> {
		await this.redisClient.set(pluginDataKey(plugin.id, status.dataId, `reachable:${userId}`), '1', 'EX', sec);
	}

	private async inRange({ plugin, status, caller, subjects }: HoniPlugInvocation, userIds: string[], ranges: Range[]): Promise<string[]> {
		if (userIds.length === 0) return [];

		const reachable = ranges.includes('reachable')
			? await this.redisClient.mget(userIds.map(id => pluginDataKey(plugin.id, status.dataId, `reachable:${id}`)))
			: [];

		return userIds.filter((id, i) =>
			(ranges.includes('caller') && id === caller?.id) ||
			(ranges.includes('subject') && subjects.has(id)) ||
			reachable[i] != null);
	}

	private async visibleToCaller(invocation: HoniPlugInvocation, userIds: string[], excludeMuted: boolean): Promise<string[]> {
		const me = invocation.caller;
		const users = await this.findVisibleUsers(invocation, userIds);
		if (me == null) return users.map(user => user.id);

		const [blockers, mutees] = await Promise.all([
			this.cacheService.userBlockedCache.fetch(me.id),
			excludeMuted ? this.cacheService.userMutingsCache.fetch(me.id) : new Set<string>(),
		]);
		return users.map(user => user.id).filter(id => !blockers.has(id) && !mutees.has(id));
	}

	private async getLite(invocation: HoniPlugInvocation, userIds: string[]): Promise<string[]> {
		if (userIds.length > MAX_LITE_USERS) throw new Error(`At most ${MAX_LITE_USERS} users at once`);

		const users = await this.userEntityService.packMany(await this.findVisibleUsers(invocation, userIds), invocation.caller);
		return users.map(user => JSON.stringify(user));
	}

	/** In the order of `userIds` */
	private async findVisibleUsers(invocation: HoniPlugInvocation, userIds: string[]) {
		const ids = await this.inRange(invocation, userIds, ['caller', 'subject', 'reachable']);
		const users = new Map((await this.usersRepository.findBy({ id: In(ids), isSuspended: false })).map(user => [user.id, user]));

		const visibility = invocation.caller != null || invocation.isEvent ? 'all' : this.meta.ugcVisibilityForVisitor;
		return ids.flatMap(id => users.get(id) ?? [])
			.filter(user => visibility === 'all' || (visibility === 'local' && user.host == null));
	}

	//#endregion

	//#region events

	private async sendToUser(invocation: HoniPlugInvocation, userId: string, type: string, body: string): Promise<void> {
		const { plugin, caller, asModerator } = invocation;
		const declared = plugin.manifest.server?.userEvents?.[type];
		if (declared == null) throw new Error(`Undeclared user event: ${type}`);
		if ((await this.inRange(invocation, [userId], declared.to)).length === 0) throw new Error('The recipient is out of range');

		// The plugin is not told, or it would learn who blocks whom
		if (caller != null && !asModerator && await this.isBlockedBetween(userId, caller.id)) return;

		this.globalEventService.publishMainStream(userId, `${plugin.id}:${type}` as any, parseOutput(body));
	}

	private async isBlockedBetween(a: string, b: string): Promise<boolean> {
		const [blockedByA, blockedByB] = await Promise.all([
			this.cacheService.userBlockingCache.fetch(a),
			this.cacheService.userBlockingCache.fetch(b),
		]);
		return blockedByA.has(b) || blockedByB.has(a);
	}

	/** To everyone on the channel, or only to the user `to` */
	private async publish(invocation: HoniPlugInvocation, to: string | null, channel: string, type: string, body: string, subject: string | undefined): Promise<void> {
		const { plugin, caller, asModerator, isEvent } = invocation;
		const declared = plugin.manifest.server?.channels?.[channel]?.events[type];
		if (declared == null || (to != null && !declared.toOne)) throw new Error(`Undeclared channel event: ${channel}/${type}`);

		const isFiltered = declared.filter === 'subject';
		const named = [...(to != null ? [to] : []), ...(isFiltered ? [subject ?? ''] : [])];
		const ranges: Range[] = to != null && isEvent ? ['subject'] : ['caller', 'reachable'];
		if ((await this.inRange(invocation, named, ranges)).length < named.length) throw new Error('The recipient or the subject is out of range');

		const actor = asModerator ? null : caller?.id ?? null;
		this.globalEventService.publishHoniPlugStream(`${plugin.id}:${channel}${to != null ? `@${to}` : ''}`, type, {
			body: parseOutput(body),
			subject: isFiltered ? subject! : null,
			actor: to != null || (isFiltered && actor !== subject) ? actor : null,
		});
	}

	//#endregion

	private async writeModerationLog(invocation: HoniPlugInvocation, type: string, targetUserId: string | undefined, info: string): Promise<void> {
		const { plugin, caller, asModerator } = invocation;
		if (!plugin.manifest.server?.moderationLogTypes?.includes(type)) throw new Error(`Undeclared type of moderation log: ${type}`);
		if (caller == null || !asModerator) throw new Error('Only an endpoint for moderators can write the moderation log');

		const [targetId] = targetUserId != null ? await this.inRange(invocation, [targetUserId], ['caller', 'subject', 'reachable']) : [];
		const target = targetId != null ? await this.usersRepository.findOneByOrFail({ id: targetId }) : null;

		await this.moderationLogService.log(caller, `${plugin.id}:${type}` as any, {
			...parseOutput(info),
			...(target != null ? { userId: target.id, userUsername: target.username, userHost: target.host } : {}),
		} as any);
	}

	private async sendHttp({ plugin, status }: HoniPlugInvocation, method: string, url: string, headers: { name: string; value: string }[], body: string | undefined) {
		const fill = (template: string) => template.replace(/\{([\w.]+)\}/g, (_, path) => status.config.get(path) ?? '');

		// `href` differs where the URL has `..`, a user name or anything else that the upstream could read in another way
		const upstream = (plugin.manifest.server?.upstreams ?? []).find(({ baseUrl }) =>
			URL.canParse(fill(baseUrl)) && url.startsWith(`${new URL(fill(baseUrl)).href.replace(/\/$/, '')}/`));
		if (upstream == null || new URL(url).href !== url || /%(2e|2f|5c)/i.test(url.split('?')[0])) throw new Error('The URL is not below a declared upstream');

		const sentHeaders = new Headers({ 'User-Agent': this.config.userAgent });
		for (const { name, value } of headers) sentHeaders.set(name, value);
		for (const [name, value] of Object.entries(upstream.headers ?? {})) sentHeaders.set(name, fill(value));

		const response = await fetch(url, {
			method,
			headers: sentHeaders,
			body,
			// The headers of the upstream are for it alone
			redirect: 'manual',
			size: MAX_RESPONSE_SIZE,
			agent: url => this.httpRequestService.getAgentByUrl(url),
			signal: AbortSignal.timeout(upstream.timeoutMs),
		});
		return { status: response.status, body: await response.text() };
	}
}
