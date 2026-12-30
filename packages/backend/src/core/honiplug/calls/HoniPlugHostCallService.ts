/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The host functions of HoniPlug (WIT `honiplug:host`): what the code of a plugin may ask of the server, and about
// whom. `HoniPlugService` runs the plugins; what they can do while running is here.
//
// Every host function that concerns a user is bound to the invocation: the component can only name the caller,
// user ids that came in as validated params or with a core event, and users who recently used the plugin.

import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { In } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { MiMeta } from '@/models/Meta.js';
import type { Config } from '@/config.js';
import type { MiUser } from '@/models/User.js';
import type { UsersRepository } from '@/models/_.js';
import { bindThis } from '@/decorators.js';
import { CacheService } from '@/core/CacheService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { RoleService } from '@/core/RoleService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { CORE_EVENTS } from '../core-events.js';
import type { PluginManifest } from '../manifest/manifest.js';
import { rangesFor, usersInRanges, type RangeContext } from '../manifest/user-ranges.js';
import { BUDGET } from '../misc/budget.js';
import { HoniPlugError } from '../misc/error.js';
import { admitOutput, inputProblem } from '../misc/measure.js';
import { HoniPlugLoggerService } from '../HoniPlugLoggerService.js';
import { HoniPlugStateService } from '../HoniPlugStateService.js';
import { HoniPlugUserSettingService } from '../HoniPlugUserSettingService.js';
import { pluginKey, writePluginData } from './data.js';
import { sendPluginHttp, type PluginHttpRequest } from './http.js';
import type { Invocation } from './invocation.js';
import { rangeWithin } from './scored-index.js';

type Bound = { tag: 'unbounded' } | { tag: 'inclusive' | 'exclusive'; val: number };

const redisBound = (bound: Bound, side: 'min' | 'max'): string | number =>
	bound.tag === 'unbounded' ? (side === 'min' ? '-inf' : '+inf') : bound.tag === 'exclusive' ? `(${bound.val}` : bound.val;

/** A JSON text a component passes to a host function: measured, then parsed */
const messageFrom = (text: unknown, as: 'message' | 'directMessage' = 'message'): unknown => {
	const admitted = admitOutput(as, text);
	if (!admitted.ok) throw new HoniPlugError(`refused: ${admitted.problem}`);
	return admitted.value;
};

/** Where a value or an index that the plugin calls `name` is kept */
const dataKey = (manifest: PluginManifest, name: string): string => pluginKey(manifest.id, 'data', name);

const reachableKey = (pluginId: string, userId: string): string => pluginKey(pluginId, 'reachable', userId);

/** The settings of the admin. Throws while they cannot be used */
function configOf({ status }: Invocation) {
	if (!status.config.ok) throw new HoniPlugError(status.config.error);
	return status.config;
}

/** The event of a channel as the manifest declares it. Throws when it does not */
function declaredChannelEvent(manifest: PluginManifest, channel: string, type: string) {
	const events = Object.hasOwn(manifest.channels ?? {}, channel) ? manifest.channels![channel].events : {};
	const declared = Object.hasOwn(events, type) ? events[type] : null;
	if (declared == null) throw new HoniPlugError(`undeclared channel event: ${channel}/${type}`);
	return declared;
}

@Injectable()
export class HoniPlugHostCallService {
	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.redis)
		private redisClient: Redis.Redis,

		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		private cacheService: CacheService,
		private globalEventService: GlobalEventService,
		private userEntityService: UserEntityService,
		private roleService: RoleService,
		private moderationLogService: ModerationLogService,
		private httpRequestService: HttpRequestService,
		private honiPlugStateService: HoniPlugStateService,
		private honiPlugUserSettingService: HoniPlugUserSettingService,
		private honiPlugLoggerService: HoniPlugLoggerService,
	) {
	}

	/** Notes that the user used the plugin now: it can reach them for `forSec` seconds */
	public async markReachable(pluginId: string, userId: string, revocations: number, forSec: number): Promise<void> {
		await writePluginData(this.redisClient, pluginId, revocations, 'SET', reachableKey(pluginId, userId), String(revocations), 'EX', forSec);
	}

	/** One host function, as a component calls it. In the order in which the worker lists them (plugin-worker.ts) */
	@bindThis
	public async call(invocation: Invocation, method: string, args: any[]): Promise<unknown> {
		const admitted = admitOutput('arguments', args);
		if (!admitted.ok) throw new HoniPlugError(`refused: ${admitted.problem}`);
		const key = (name: string) => dataKey(invocation.manifest, name);

		switch (method) {
			case 'kv.get': return await this.redisClient.get(key(args[0])) ?? undefined;
			case 'kv.set': return await this.setValue(invocation, args[0], args[1], args[2], args[3]);
			case 'kv.delete': return (args[0] as string[]).length === 0 ? 0 : await this.redisClient.del(...(args[0] as string[]).map(key));
			case 'kv.expire': return await this.redisClient.pexpire(key(args[0]), Number(args[1])) === 1;

			case 'index.add': return await this.addToIndex(invocation, args[0], args[1], args[2]);
			case 'index.remove': return (args[1] as string[]).length === 0 ? 0 : await this.redisClient.zrem(key(args[0]), ...(args[1] as string[]));
			case 'index.count': return await this.redisClient.zcount(key(args[0]), redisBound(args[1], 'min'), redisBound(args[2], 'max'));
			case 'index.range': return await this.rangeOfIndex(invocation, args[0], args[1], args[2], args[3], args[4], args[5]);
			case 'index.removeRange': return await this.redisClient.zremrangebyscore(key(args[0]), redisBound(args[1], 'min'), redisBound(args[2], 'max'));

			case 'events.sendToUser': return await this.sendToUser(invocation, args[0], args[1], args[2]);
			case 'events.publish': return await this.publish(invocation, args[0], args[1], args[2], args[3]);
			case 'events.publishTo': return await this.publishTo(invocation, args[0], args[1], args[2], args[3], args[4]);

			case 'users.exists': return (await this.inScope(invocation, [args[0]])).length === 1 && await this.usersRepository.existsBy({ id: args[0] });
			case 'users.visibleToCaller': return this.visibleToCaller(invocation, args[0], args[1]);
			case 'users.getLite': return this.getLite(invocation, args[0]);

			case 'policies.getOfCaller': return await this.policyOfCaller(invocation, args[0]);

			case 'config.get': return JSON.stringify(configOf(invocation).forPlugin());
			case 'config.isSet': return configOf(invocation).isSet(args[0]);
			case 'config.isEnabled': return invocation.status.usable;

			case 'userSettings.get': return await this.settingsOf(invocation, args[0]);

			case 'moderation.log': return await this.writeModerationLog(invocation, args[0], args[1], args[2]);

			case 'httpOut.send': return await this.sendHttp(invocation, args[0], args[1], args[2], args[3]);

			default: throw new HoniPlugError(`unknown host function: ${method}`);
		}
	}

	//#region Host functions

	private async setValue({ manifest, status }: Invocation, name: string, value: string, ttlMs: bigint | undefined, onlyIfAbsent: boolean): Promise<boolean> {
		const options = [...(ttlMs === undefined ? [] : ['PX', Number(ttlMs)]), ...(onlyIfAbsent ? ['NX'] : [])];
		// Not written either when the data of the plugin was deleted while this call ran
		return await writePluginData(this.redisClient, manifest.id, status.revocations, 'SET', dataKey(manifest, name), value, ...options) !== null;
	}

	private async addToIndex({ manifest, status }: Invocation, name: string, score: number, member: string): Promise<void> {
		await writePluginData(this.redisClient, manifest.id, status.revocations, 'ZADD', dataKey(manifest, name), score, member);
	}

	private async rangeOfIndex(
		{ manifest }: Invocation,
		name: string,
		min: Bound,
		max: Bound,
		descending: boolean,
		offset: number,
		limit: number | undefined,
	): Promise<string[]> {
		// An index grows over many calls: what one call gets of it is bounded in members and in length
		const budget = BUDGET.indexRange;
		const most = budget.arrayItems;
		const [from, to] = descending ? [redisBound(max, 'max'), redisBound(min, 'min')] : [redisBound(min, 'min'), redisBound(max, 'max')];

		const found = await rangeWithin(
			this.redisClient,
			dataKey(manifest, name),
			{
				command: descending ? 'zrevrangebyscore' : 'zrangebyscore',
				from,
				to,
				offset,
				count: Math.min(limit ?? most + 1, most + 1),
			},
			budget.bytes,
			most,
		);
		if (found === 'bytes') throw new HoniPlugError(`the members are longer than ${budget.bytes} bytes together: ask with a smaller limit or a narrower range`);
		if (found === 'members') throw new HoniPlugError(`more than ${most} members: ask with a limit`);

		const problem = inputProblem(found, budget);
		if (problem != null) throw new HoniPlugError(problem);
		return found;
	}

	private async sendToUser(invocation: Invocation, userId: string, type: string, body: string): Promise<void> {
		const { manifest, caller } = invocation;
		const declared = Object.hasOwn(manifest.userEvents ?? {}, type) ? manifest.userEvents![type] : null;
		if (declared == null) throw new HoniPlugError(`undeclared user event: ${type}`);

		await this.requireStillApproved(invocation);
		if (!await this.inRanges(invocation, userId, declared.to)) throw new HoniPlugError('recipient is outside the declared scope');

		// Dropped without telling the component, which would otherwise learn who blocks whom.
		// A moderator's action reaches its target whatever they block.
		if (caller != null && caller.id !== userId && !invocation.asModerator && await this.blockBetween(userId, caller.id)) return;

		this.globalEventService.publishMainStream(userId, `${manifest.id}:${type}` as never, messageFrom(body) as never);
	}

	private async publish(invocation: Invocation, channel: string, type: string, body: string, subject: string | undefined): Promise<void> {
		const { manifest, caller } = invocation;
		const declared = declaredChannelEvent(manifest, channel, type);

		await this.requireStillApproved(invocation);
		if (declared.filter === 'subject' && (subject === undefined || !await this.inRanges(invocation, subject, rangesFor('address')))) {
			throw new HoniPlugError('a filtered event needs the caller or a reachable user as its subject');
		}

		this.globalEventService.publishPluginStream(`${manifest.id}:${channel}`, type, {
			body: messageFrom(body),
			subject: declared.filter === 'subject' ? subject! : null,
			actor: declared.filter === 'subject' && !invocation.asModerator ? caller?.id ?? null : null,
			to: null,
		});
	}

	private async publishTo(
		invocation: Invocation,
		userId: string,
		channel: string,
		type: string,
		body: string,
		subject: string | undefined,
	): Promise<void> {
		const { manifest, caller } = invocation;
		const declared = declaredChannelEvent(manifest, channel, type);
		// The admin approves which events can be addressed to one user
		if (declared.toOne !== true) throw new HoniPlugError(`channel event not declared for one user (toOne): ${channel}/${type}`);

		await this.requireStillApproved(invocation);
		if (!await this.directPartyAllowed(invocation, userId)) throw new HoniPlugError('recipient is outside the scope of the request');
		if (declared.filter === 'subject' && (subject === undefined || !await this.directPartyAllowed(invocation, subject))) {
			throw new HoniPlugError('a filtered event needs a user in the scope of the request as its subject');
		}

		this.globalEventService.publishPluginStream(`${manifest.id}:${channel}`, type, {
			body: messageFrom(body, 'directMessage'),
			subject: declared.filter === 'subject' ? subject! : null,
			// Whatever the filter: a message for one user does not cross a block with whoever caused it
			actor: !invocation.asModerator ? caller?.id ?? null : null,
			to: userId,
		});
	}

	private async visibleToCaller(invocation: Invocation, userIds: string[], excludeMuted: boolean): Promise<string[]> {
		const me = invocation.caller;
		if (me == null && this.meta.ugcVisibilityForVisitor === 'none') return [];

		const ids = await this.inScope(invocation, userIds);
		if (ids.length === 0) return [];

		const [users, blockers, mutees] = await Promise.all([
			this.usersRepository.findBy({ id: In(ids), isSuspended: false }),
			me ? this.cacheService.userBlockedCache.fetch(me.id) : new Set<string>(),
			me && excludeMuted ? this.cacheService.userMutingsCache.fetch(me.id) : new Set<string>(),
		]);

		const visible = new Set(users
			.filter(user => me != null || this.meta.ugcVisibilityForVisitor !== 'local' || user.host == null)
			.map(user => user.id));
		return ids.filter(id => visible.has(id) && !blockers.has(id) && !mutees.has(id));
	}

	private async getLite(invocation: Invocation, userIds: string[]): Promise<string[]> {
		if (userIds.length > BUDGET.getLiteUsers) throw new HoniPlugError(`at most ${BUDGET.getLiteUsers} users at once`);

		const ids = await this.inScope(invocation, userIds);
		if (ids.length === 0) return [];

		const users = await this.usersRepository.findBy({ id: In(ids), isSuspended: false });

		// The server's rule for visitors holds even if the plugin does not ask through `visible-to-caller`.
		// The users an event between signed-in users names are not shown to a visitor by that
		const betweenUsers = invocation.event != null && CORE_EVENTS[invocation.event].betweenUsers;
		const shown = users.filter(user => invocation.caller != null
			|| (betweenUsers && invocation.subjects.has(user.id))
			|| this.meta.ugcVisibilityForVisitor === 'all'
			|| (this.meta.ugcVisibilityForVisitor === 'local' && user.host == null));

		const packed = await this.userEntityService.packMany(shown as MiUser[], invocation.caller);
		return ids.flatMap(id => packed.filter(user => user.id === id)).map(user => JSON.stringify(user));
	}

	private async policyOfCaller({ manifest, caller }: Invocation, name: string): Promise<string> {
		if (!Object.hasOwn(manifest.policies ?? {}, name)) throw new HoniPlugError(`undeclared policy: ${name}`);
		// Also while the plugin is off: its cleanup endpoints may ask
		const policies = await this.roleService.getUserPolicies(caller?.id ?? null, manifest.id) as unknown as Record<string, unknown>;
		return JSON.stringify(policies[`${manifest.id}:${name}`]);
	}

	private async settingsOf(invocation: Invocation, userId: string): Promise<string> {
		// Stricter than the other `users` calls: an id the caller merely put in a param is not enough
		if (!await this.inRanges(invocation, userId, rangesFor('address'))) throw new HoniPlugError('user is outside the scope of the request');
		return JSON.stringify(await this.honiPlugUserSettingService.get(userId, invocation.manifest));
	}

	private async writeModerationLog(invocation: Invocation, type: string, targetUserId: string | undefined, info: string): Promise<void> {
		const { manifest, caller } = invocation;
		if (!manifest.moderationLogTypes?.includes(type)) throw new HoniPlugError(`undeclared moderation log type: ${type}`);
		if (!invocation.asModerator || caller == null) throw new HoniPlugError('only a moderator endpoint can write the moderation log');

		await this.requireStillApproved(invocation);
		const target = targetUserId === undefined ? null
			: await this.usersRepository.findOneByOrFail({ id: (await this.inScope(invocation, [targetUserId]))[0] ?? '' });

		// Who was acted on is filled in by the host, never taken from the plugin
		const { userId: _id, userUsername: _username, userHost: _host, ...rest } = messageFrom(info) as Record<string, unknown>;
		await this.moderationLogService.log(caller, `${manifest.id}:${type}` as never, {
			...rest,
			...(target ? { userId: target.id, userUsername: target.username, userHost: target.host } : {}),
		} as never);
	}

	private async sendHttp(invocation: Invocation, method: string, url: string, headers: PluginHttpRequest['headers'], body: string | undefined): Promise<unknown> {
		await this.requireStillApproved(invocation);
		return sendPluginHttp(
			invocation.manifest,
			configOf(invocation),
			{ method, url, headers, body },
			{ httpRequestService: this.httpRequestService, config: this.config },
		);
	}

	//#endregion

	//#region Who a call may name or reach

	/** Stored of who used a plugin is the number of revocations of then, so what was stored before a revocation does not count after it */
	private async reachableAmongStored({ manifest, status }: Invocation, userIds: string[]): Promise<Set<string>> {
		const stored = await this.redisClient.mget(...userIds.map(id => reachableKey(manifest.id, id)));
		return new Set(userIds.filter((_, i) => stored[i] === String(status.revocations)));
	}

	/** An instance may still be running when the approval is revoked: nothing of it leaves the server then */
	private async requireStillApproved({ manifest, status }: Invocation): Promise<void> {
		const now = await this.honiPlugStateService.status(manifest);
		if (!now.approved || now.revocations !== status.revocations) throw new HoniPlugError('the plugin is not approved any more');
	}

	/** What of an invocation the ranges of users are decided by (manifest/user-ranges.ts) */
	private rangeContext(invocation: Invocation): RangeContext {
		return {
			callerId: invocation.caller?.id ?? null,
			subjects: invocation.subjects,
			reachable: userIds => this.reachableAmongStored(invocation, userIds),
		};
	}

	/** The ids among `userIds` this invocation may name */
	private async inScope(invocation: Invocation, userIds: string[]): Promise<string[]> {
		// As `reachableAmongStored`, all of them in one command: one for each would take the thread by the number of ids
		const found = await usersInRanges(this.rangeContext(invocation), userIds, rangesFor('name'));
		const allowed = userIds.filter(id => found.has(id));
		const dropped = userIds.length - allowed.length;
		if (dropped > 0) this.honiPlugLoggerService.write(invocation.manifest.id, 'warn', `Plugin "${invocation.manifest.id}" named ${dropped} user(s) outside the scope of the request`);
		return allowed;
	}

	/** Whether the user is in one of the ranges named */
	private async inRanges(invocation: Invocation, userId: string, ranges: readonly string[]): Promise<boolean> {
		return (await usersInRanges(this.rangeContext(invocation), [userId], ranges)).has(userId);
	}

	/** Who a message on a channel can be for (and, for a filtered one, about) when it is for one user */
	private async directPartyAllowed(invocation: Invocation, userId: string): Promise<boolean> {
		return this.inRanges(invocation, userId, rangesFor(invocation.event != null ? 'addressInEvent' : 'address'));
	}

	/** Either of the two blocks the other */
	private async blockBetween(userId: string, otherId: string): Promise<boolean> {
		const [blocked, otherBlocked] = await Promise.all([
			this.cacheService.userBlockingCache.fetch(userId),
			this.cacheService.userBlockingCache.fetch(otherId),
		]);
		return blocked.has(otherId) || otherBlocked.has(userId);
	}

	//#endregion
}
