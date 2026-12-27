/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Core events and timers on their way to plugins. The host is real; the database, Valkey and what runs the
// components are stand-ins.

import * as assert from 'node:assert';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, test, vi } from 'vitest';
import { BUDGET } from '@/core/plugin-host/plugin-budget.js';
import { emitCoreEvent } from '@/core/plugin-host/core-events.js';
import { PluginHostService } from '@/core/plugin-host/PluginHostService.js';
import { PluginNotRun, type CallOptions, type PluginReply, type PluginRunner } from '@/core/plugin-host/plugin-runner.js';
import { install, withComponent, type Change } from '../resources/plugin-package.js';

const roots: string[] = [];
const before = process.env.MISSKEY_PLUGINS_DIR;
const hosts: PluginHostService[] = [];
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));
const WAIT = { timeout: 15_000, interval: 10 };

afterEach(async () => {
	await Promise.all(hosts.splice(0).map(service => service.onApplicationShutdown()));
});

afterAll(() => {
	process.env.MISSKEY_PLUGINS_DIR = before;
	for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

const subscriber: Change = (dir, manifest, outside) => {
	withComponent(dir, manifest, outside);
	manifest.timers = { tick: { intervalSec: 60 } };
	manifest.subscribes = ['userSuspended'];
};

/** Valkey as far as the host uses it here, shared by the hosts of one test as by processes of one server */
function valkey() {
	const lists = new Map<string, string[]>();
	const keys = new Map<string, string>();
	const listeners = new Set<(channel: string, data: string) => void>();
	const list = (key: string) => lists.get(key) ?? lists.set(key, []).get(key)!;
	const redis = {
		lists,
		keys,
		down: false,
		set: async (key: string, value: string, ...rest: unknown[]) => {
			if (rest.includes('NX') && keys.has(key)) return null;
			keys.set(key, value);
			return 'OK';
		},
		incr: async (): Promise<number> => 1,
		lpop: async (key: string) => list(key).shift() ?? null,
		multi: () => {
			const commands: (() => unknown)[] = [];
			const chain = {
				rpush: (key: string, value: string) => { commands.push(() => list(key).push(value)); return chain; },
				ltrim: (key: string, start: number) => { commands.push(() => { lists.set(key, list(key).slice(start)); return 'OK'; }); return chain; },
				pexpire: () => { commands.push(() => 1); return chain; },
				exec: async () => commands.map(command => [null, command()]),
			};
			return chain;
		},
	};
	const sub = {
		on: (_: string, listener: (channel: string, data: string) => void) => { listeners.add(listener); },
		off: (_: string, listener: (channel: string, data: string) => void) => { listeners.delete(listener); },
	};
	const publish = (type: string, body: unknown) => {
		for (const listener of listeners) setImmediate(() => listener('misskey', JSON.stringify({ channel: 'internal', message: { type, body } })));
	};
	return { redis, sub, publish };
}

type Given = { id: string; fn: string; args: unknown[]; options: CallOptions | undefined };

/** The host with plugins `ids` approved and turned on, each run by a runner that does what `behave` says */
async function host(options: {
	ids?: string[];
	behave?: (given: Given) => Promise<PluginReply>;
	shared?: ReturnType<typeof valkey>;
	forward?: boolean;
} = {}) {
	const ids = options.ids ?? ['p'];
	const shared = options.shared ?? valkey();
	const root = fs.mkdtempSync(join(tmpdir(), 'plugin-events-'));
	roots.push(root);
	for (const id of ids) install(join(root, 'plugins'), id, subscriber, join(root, `outside-${id}`));
	process.env.MISSKEY_PLUGINS_DIR = join(root, 'plugins');

	const logged: string[] = [];
	const log = (message: string) => { logged.push(message); };
	const logger = { error: log, warn: log, info: log, write: ({ message }: { message: string }) => log(message) };
	const database = { approved: true, revocations: 0, broken: false, reads: 0, revocationReads: 0, halted: false };
	const state = {
		status: async () => {
			database.reads++;
			if (database.broken) throw new Error('Connection terminated');
			const { approved, revocations } = database;
			const halted = database.halted ? { at: new Date(), reason: 'it kept failing' } : null;
			return { approved, active: approved, enabled: true, configured: true, usable: approved && halted === null, halted, failure: halted?.reason ?? null, config: { ok: true, missing: [] }, revocations, readAt: process.hrtime.bigint() };
		},
		revocations: async () => { database.revocationReads++; return database.revocations; },
		setFailure: () => {},
		setPreparing: () => {},
	};
	const events = { publishInternalEvent: shared.publish };
	const none = {} as never;
	const service = new (PluginHostService as unknown as new (...args: never[]) => PluginHostService)(
		none, shared.redis as never, none, none, none, state as never, none, none, events as never, none, none, none, { getLogger: () => logger } as never, shared.sub as never);
	await service.onModuleInit();
	hosts.push(service);

	/** The calls whose code started, as far as the host can know */
	const given: Given[] = [];
	const plugins = (service as unknown as { plugins: Map<string, { runtime: PluginRunner<unknown> }> }).plugins;
	for (const id of ids) {
		plugins.get(id)!.runtime = {
			start: async () => {},
			call: async (fn, args, _, callOptions) => {
				const call = { id, fn, args, options: callOptions };
				given.push(call);
				return options.behave ? await options.behave(call) : { ok: true, value: '' };
			},
			reset: () => {},
			stop: () => {},
			close: async () => {},
		};
	}
	if (options.forward) {
		service.onApplicationBootstrap();
		service.forwardOnly();
	}
	return { service, given, logged, database, shared };
}

const suspended = (userId: string) => emitCoreEvent('userSuspended', { userId });
const users = (given: Given[], id = 'p') => given.filter(call => call.id === id && call.fn === 'onEvent').map(call => (JSON.parse(call.args[1] as string) as { userId: string }).userId);
const notStarted = () => { throw new PluginNotRun('host', 'the approval could not be read'); };

describe('plugin events: what this server\'s side keeps from starting is given again', () => {
	test('until it starts, and once, before what came after it', async () => {
		let refused = 2;
		const started: string[] = [];
		const { given } = await host({ behave: async call => {
			if (refused-- > 0) notStarted();
			started.push(users([call])[0]);
			return { ok: true, value: '' };
		} });
		suspended('u1');
		suspended('u2');
		await vi.waitFor(() => assert.deepStrictEqual(started, ['u1', 'u2']), WAIT);
		await sleep(100);
		assert.strictEqual(given.length, 4);
	}, 20_000);

	test('also when it is the approval that cannot be read for the event', async () => {
		const { given, database } = await host();
		suspended('u1');
		database.broken = true;
		await sleep(1_500);
		assert.deepStrictEqual(users(given), []);
		database.broken = false;
		await vi.waitFor(() => assert.deepStrictEqual(users(given), ['u1']), WAIT);
	}, 20_000);

	test('but not what may have started', async () => {
		const { given, logged } = await host({ behave: async () => { throw new Error('socket closed'); } });
		suspended('u1');
		await vi.waitFor(() => assert.ok(logged.includes('Plugin "p" failed to handle userSuspended: socket closed'), logged.join('\n')), WAIT);
		await sleep(1_500);
		assert.strictEqual(given.length, 1);
	});

	test('a timer, only within its round', async () => {
		let refused = 1;
		const { service, given, shared } = await host({ behave: async () => {
			if (refused-- > 0) notStarted();
			return { ok: true, value: '' };
		} });
		await service.runTimer('p', 'tick');
		assert.deepStrictEqual(given.map(call => call.fn), ['onTimer', 'onTimer']);
		assert.deepStrictEqual([...shared.redis.keys.keys()], ['plugin:p:timer:tick']);
		// The runner gives up what it retries by itself before the next round
		assert.ok(given[0].options!.until! - performance.now() < 60_000);
	}, 20_000);
});

describe('plugin events: a list for each plugin', () => {
	test('a plugin that does not come back holds no other one', async () => {
		const { given } = await host({ ids: ['p', 'q'], behave: call => call.id === 'p' ? new Promise(() => {}) : Promise.resolve({ ok: true, value: '' }) });
		suspended('u1');
		suspended('u2');
		await vi.waitFor(() => assert.deepStrictEqual(users(given, 'q'), ['u1', 'u2']), { timeout: 1_000, interval: 10 });
		assert.deepStrictEqual(users(given, 'p'), ['u1']);
	});

	test('an event of before a revocation is thrown away, also when the plugin is approved again', async () => {
		let release!: () => void;
		const first = new Promise<void>(resolve => release = resolve);
		const { given, database, logged } = await host({ behave: async call => {
			if (users([call])[0] === 'u1') await first;
			return { ok: true, value: '' };
		} });
		suspended('u1');
		suspended('u2');
		await sleep(100);
		database.revocations = 1;
		suspended('u3');
		release();
		await vi.waitFor(() => assert.deepStrictEqual(users(given), ['u1', 'u3']), WAIT);
		assert.ok(logged.some(line => line.includes('revoked after it happened')), logged.join('\n'));
	});

	test('also one that the database could not say anything of when it happened', async () => {
		const { given, database, logged } = await host();
		suspended('u1');
		await vi.waitFor(() => assert.deepStrictEqual(users(given), ['u1']), WAIT);
		database.broken = true;
		suspended('u2');
		await sleep(100);
		database.revocations = 1;
		database.broken = false;
		await vi.waitFor(() => assert.ok(logged.some(line => line.includes('revoked after it happened')), logged.join('\n')), WAIT);
		assert.deepStrictEqual(users(given), ['u1']);
	}, 20_000);

	test('what a halted plugin would clean up after waits until it is tried again', async () => {
		const { given, database } = await host();
		database.halted = true;
		suspended('u1');
		await sleep(300);
		assert.deepStrictEqual(users(given), []);
		database.halted = false;
		await vi.waitFor(() => assert.deepStrictEqual(users(given), ['u1']), WAIT);
	}, 20_000);

	test('what happens while the plugin is not approved is not given later', async () => {
		const { given, database } = await host();
		database.approved = false;
		suspended('u1');
		await sleep(100);
		database.approved = true;
		suspended('u2');
		await vi.waitFor(() => assert.deepStrictEqual(users(given), ['u2']), WAIT);
	});

	test('the oldest that waits is thrown away over the limit, and that is logged', async () => {
		let release!: () => void;
		const first = new Promise<void>(resolve => release = resolve);
		const { given, logged } = await host({ behave: async () => { await first; return { ok: true, value: '' }; } });
		suspended('held');
		await sleep(50);
		for (let i = 0; i <= BUDGET.events.waiting; i++) suspended(`u${i}`);
		release();
		await vi.waitFor(() => assert.strictEqual(users(given).length, BUDGET.events.waiting + 1), WAIT);
		assert.deepStrictEqual(users(given).slice(0, 2), ['held', 'u1']);
		assert.ok(logged.some(line => line.includes('thrown away')), logged.join('\n'));
	});
});

describe('plugin events: a process that only works on jobs', () => {
	test('forwards them to the process that runs plugins, which takes each one once, also later', async () => {
		const shared = valkey();
		const jobs = await host({ shared, forward: true });
		for (const userId of ['u1', 'u2', 'u3']) suspended(userId);
		await vi.waitFor(() => assert.strictEqual(shared.redis.lists.get('plugin:p:events')?.length, 3), WAIT);
		await jobs.service.onApplicationShutdown();
		hosts.splice(0);
		const api = [await host({ shared }), await host({ shared })];
		for (const each of api) {
			each.service.onApplicationBootstrap();
			await each.service.warmUp();
		}
		await vi.waitFor(() => assert.deepStrictEqual(api.flatMap(each => users(each.given)).sort(), ['u1', 'u2', 'u3']), WAIT);
		await sleep(200);
		assert.strictEqual(api.flatMap(each => users(each.given)).length, 3);
		assert.deepStrictEqual(users(jobs.given), []);
	});

	test('a running process is told at once', async () => {
		const shared = valkey();
		const api = await host({ shared });
		api.service.onApplicationBootstrap();
		await api.service.warmUp();
		// The one that listens first handles the event, so the one of the jobs is made to listen alone
		const jobs = await host({ shared, forward: true });
		(jobs.service as unknown as { notify: (name: string, payload: unknown) => void }).notify('userSuspended', { userId: 'u1' });
		await vi.waitFor(() => assert.deepStrictEqual(users(api.given), ['u1']), { timeout: 1_000, interval: 10 });
		assert.deepStrictEqual(jobs.given, []);
	});

	test('what was forwarded before a revocation, and what is older than the limit, is thrown away', async () => {
		const shared = valkey();
		shared.redis.lists.set('plugin:p:events', [
			JSON.stringify({ name: 'userSuspended', payload: { userId: 'old' }, at: Date.now() - BUDGET.events.maxAgeMs - 1, revocations: 1 }),
			JSON.stringify({ name: 'userSuspended', payload: { userId: 'revoked' }, at: Date.now(), revocations: 0 }),
			'not JSON',
			JSON.stringify({ name: 'userSuspended', payload: { userId: 'u1' }, at: Date.now(), revocations: 1 }),
		]);
		const api = await host({ shared });
		api.database.revocations = 1;
		await api.service.warmUp();
		await vi.waitFor(() => assert.deepStrictEqual(users(api.given), ['u1']), WAIT);
		assert.strictEqual(api.logged.filter(line => line.includes('thrown away')).length, 3);
	});
});
