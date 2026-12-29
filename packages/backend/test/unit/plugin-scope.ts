/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as assert from 'node:assert';
import { afterEach, describe, test } from 'vitest';
import { HoniPlugService } from '@/core/honiplug/HoniPlugService.js';
import { userRanges } from '@/core/honiplug/plugin-scope.js';
import type { CoreEventName } from '@/core/honiplug/core-events.js';

/** The host functions of a plugin, for a request by `me` that names `named`; `recent` used the plugin lately */
function host(event: CoreEventName | null = null) {
	const sent: unknown[] = [];
	const redis = { mget: async (...keys: string[]) => keys.map(key => key.endsWith(':recent') ? 'r0' : null) };
	const users = { existsBy: async () => true };
	const state = { status: async () => ({ approved: true, revocations: 0 }), userSettings: async () => ({}) };
	const events = {
		publishPluginStream: (_: string, __: string, message: { to: string }) => { sent.push(message.to); },
		publishMainStream: (userId: string) => { sent.push(userId); },
	};
	const none = {} as never;
	const logger = { warn: () => {}, write: () => {} };
	// In the order of the constructor: only what these calls use is there
	const service = new (HoniPlugService as unknown as new (...args: never[]) => HoniPlugService)(
		none, redis as never, none, users as never, none, state as never, none, none, events as never, none, none, none, { getLogger: () => logger } as never, none, none);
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
	const run = (method: string, ...args: unknown[]) => (service as unknown as { hostCalls: { call: (i: unknown, m: string, a: unknown[]) => Promise<unknown> } }).hostCalls.call(invocation, method, args);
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
