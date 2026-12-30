/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as assert from 'node:assert';
import { afterEach, describe, test } from 'vitest';
import type { Invocation } from '@/core/honiplug/calls/invocation.js';
import { BUDGET } from '@/core/honiplug/misc/budget.js';
import { userRanges } from '@/core/honiplug/manifest/user-ranges.js';
import type { CoreEventName } from '@/core/honiplug/core-events.js';
import { makeHostCalls, recordingLogger } from '../../resources/honiplug/host.js';

/** The host functions of a plugin, for a request by `me` that names `named`; `recent` used the plugin lately */
function host(event: CoreEventName | null = null) {
	const sent: unknown[] = [];
	const redis = { mget: async (...keys: string[]) => keys.map(key => key.endsWith(':recent') ? '0' : null) };
	const users = { existsBy: async () => true };
	const state = { status: async () => ({ approved: true, revocations: 0 }) };
	const settings = { get: async () => ({}) };
	const events = {
		publishPluginStream: (_: string, __: string, message: { to: string }) => { sent.push(message.to); },
		publishMainStream: (userId: string) => { sent.push(userId); },
	};

	const hostCalls = makeHostCalls({
		redisClient: redis,
		usersRepository: users,
		honiPlugStateService: state,
		honiPlugUserSettingService: settings,
		globalEventService: events,
	});

	const invocation = {
		manifest: {
			id: 'p',
			channels: { c: { events: { t: { filter: 'none', toOne: true } } } },
			userEvents: { u: { to: ['caller', 'reachable'] } },
		},
		status: { approved: true, revocations: 0 },
		caller: event === null ? { id: 'me' } : null,
		subjects: new Set(['named']),
		event,
		asModerator: true,
	};

	const run = (method: string, ...args: unknown[]) => hostCalls.call(invocation as unknown as Invocation, method, args);

	/** Which of the uses let this user id through */
	const allows = async (userId: string) => {
		const tried = async (work: Promise<unknown>) => await work.then(() => true, () => false);
		return {
			read: await run('users.exists', userId),
			toOne: await tried(run('events.publishTo', userId, 'c', 't', '{}', undefined)),
			userEvent: await tried(run('events.sendToUser', userId, 'u', '{}')),
			settings: await tried(run('userSettings.get', userId)),
		};
	};

	return { allows, sent };
}

const all = (value: boolean) => ({ read: value, toOne: value, userEvent: value, settings: value });

describe('plugin scope: the ranges of users a plugin may deal with', () => {
	afterEach(() => {
		delete userRanges.test;
	});

	test.each([
		['the caller', 'me', all(true)],
		['a user who used the plugin lately', 'recent', all(true)],
		['a user the request only names, who is not sent to', 'named', { read: true, toOne: false, userEvent: false, settings: false }],
		['anyone else', 'stranger', all(false)],
	])('%s', async (_, userId, allowed) => {
		assert.deepStrictEqual(await host().allows(userId), allowed);
	});

	test('while a core event is handled, a message for one user goes to whom the event names only', async () => {
		const { allows } = host('userSuspended');
		assert.deepStrictEqual(await allows('named'), { read: true, toOne: true, userEvent: false, settings: false });
		assert.deepStrictEqual(await allows('recent'), { read: true, toOne: false, userEvent: true, settings: true });
	});

	test('a range added to the list serves reading and sending, without a change anywhere else', async () => {
		const { allows, sent } = host();
		userRanges.test = { uses: ['name', 'address'], among: (_, userIds) => new Set(userIds.filter(id => id === 'stranger')) };
		assert.deepStrictEqual(await allows('stranger'), { read: true, toOne: true, userEvent: false, settings: true });
		assert.deepStrictEqual(sent, ['stranger']);
	});
});

describe('HoniPlug: the users an invocation may name', () => {
	type Hidden = {
		usersRepository: unknown;
		cacheService: unknown;
		meta: unknown;
		inScope: (invocation: unknown, ids: string[]) => Promise<string[]>;
		visibleToCaller: (invocation: unknown, ids: string[], excludeMuted: boolean) => Promise<string[]>;
	};
	/** `r1` to `r4` were reached after the last revocation, `old` before it */
	const stored: Record<string, string> = {
		'plugin:p:reachable:old': '1',
		'plugin:p:reachable:r1': '2', 'plugin:p:reachable:r2': '2', 'plugin:p:reachable:r3': '2', 'plugin:p:reachable:r4': '2',
	};

	async function scope() {
		const { logged, loggerService } = recordingLogger();
		const commands: string[][] = [];
		const redis = { mget: async (...keys: string[]) => { commands.push(keys); return keys.map(key => stored[key] ?? null); } };
		const hidden = makeHostCalls({ redisClient: redis, loggerService }) as unknown as Hidden;
		const invocation = { manifest: { id: 'p' }, status: { revocations: 2 }, caller: { id: 'me' }, subjects: new Set(['s']) };
		return { hidden, invocation, commands, logged };
	}

	test('are asked of Valkey in one command, however many differ, and answered in the order asked', async () => {
		const { hidden, invocation, commands, logged } = await scope();
		assert.deepStrictEqual(await hidden.inScope(invocation, ['x', 'r1', 'me', 'old', 's', 'r1', 'y']), ['r1', 'me', 's', 'r1']);
		assert.strictEqual(commands.length, 1);
		assert.deepStrictEqual(logged.filter(line => line.includes('outside the scope')), ['Plugin "p" named 3 user(s) outside the scope of the request']);
	});

	test('of which `users.get-lite` takes a number at once, and refuses the call that names more', async () => {
		const { hidden, invocation, commands } = await scope();
		const lite = hidden as unknown as { getLite: (invocation: unknown, ids: string[]) => Promise<string[]> };
		(hidden as unknown as { usersRepository: unknown }).usersRepository = { findBy: async () => [] };
		(hidden as unknown as { userEntityService: unknown }).userEntityService = { packMany: async () => [] };
		(hidden as unknown as { meta: unknown }).meta = { ugcVisibilityForVisitor: 'all' };
		const most = BUDGET.getLiteUsers;
		assert.deepStrictEqual(await lite.getLite(invocation, Array(most).fill('me')), []);
		await assert.rejects(lite.getLite(invocation, Array(most + 1).fill('x')), new RegExp(`at most ${most} users at once`));
		assert.strictEqual(commands.length, 0);
	});

	test('that only name the caller and the subjects ask Valkey nothing', async () => {
		const { hidden, invocation, commands } = await scope();
		assert.deepStrictEqual(await hidden.inScope(invocation, ['me', 's', 'me']), ['me', 's', 'me']);
		assert.deepStrictEqual([await hidden.inScope(invocation, []), commands.length], [[], 0]);
	});

	test('of which a caller sees neither who blocks, who is muted, who is suspended nor who is out of scope', async () => {
		const { hidden, invocation } = await scope();
		hidden.meta = { ugcVisibilityForVisitor: 'all' };
		// As the database: a suspended user (`r4`) is not found
		hidden.usersRepository = { findBy: async (where: { id: { value: string[] } }) => where.id.value.filter(id => id !== 'r4').map(id => ({ id, host: null })) };
		hidden.cacheService = { userBlockedCache: { fetch: async () => new Set(['r2']) }, userMutingsCache: { fetch: async () => new Set(['r3']) } };
		const ids = ['r3', 'x', 'r1', 'r2', 'old', 'r4', 'me'];
		assert.deepStrictEqual(await hidden.visibleToCaller(invocation, ids, true), ['r1', 'me']);
		assert.deepStrictEqual(await hidden.visibleToCaller(invocation, ids, false), ['r3', 'r1', 'me']);
	});
});
