/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as assert from 'node:assert';
import * as fs from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, describe, test, vi } from 'vitest';
import { BUDGET } from '@/core/honiplug/plugin-budget.js';
import { emitCoreEvent } from '@/core/honiplug/core-events.js';
import { HoniPlugService } from '@/core/honiplug/HoniPlugService.js';
import { PluginNotRun, type PluginReply, type PluginRunner } from '@/core/honiplug/plugin-runner.js';
import { PluginRuntime } from '@/core/honiplug/plugin-runtime.js';
import { pluginCacheRoot } from '@/core/honiplug/plugin-registry.js';
import { install, withComponent, type Change } from '../resources/plugin-package.js';

const GONE = { id: '8d0c4ac4-8c0e-4f6e-9d1a-1c6a9f2a7b01', message: 'Gone.' };

const roots: string[] = [];
const before = process.env.HONIPLUG_PLUGINS_DIR;
/** Shut down after each test, also a failed one: a core event goes to the first host that listens */
const hosts: HoniPlugService[] = [];

afterEach(async () => {
	await Promise.all(hosts.splice(0).map(service => service.onApplicationShutdown()));
});

afterAll(() => {
	process.env.HONIPLUG_PLUGINS_DIR = before;
	for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

/** A plugin `p` with endpoints, a timer and a subscription. Its component is not a component */
const calling: Change = (dir, manifest, outside) => {
	withComponent(dir, manifest, outside);
	const params = { type: 'object', properties: {}, required: [] };
	manifest.endpoints = {
		'p/declared': { params, errors: { GONE }, unavailableError: 'GONE' },
		'p/plain': { params },
	};
	manifest.timers = { tick: { intervalSec: 60 } };
	manifest.subscribes = ['userSuspended'];
};

/** The host with `p` approved and turned on, run by a runner that does what `behave` says */
async function host(behave: (fn: string) => Promise<PluginReply> = async () => ({ ok: true, value: '{}' }), told: (kind: unknown) => void = () => {}) {
	const root = fs.mkdtempSync(join(tmpdir(), 'plugin-runner-'));
	roots.push(root);
	install(join(root, 'plugins'), 'p', calling, join(root, 'outside'));
	process.env.HONIPLUG_PLUGINS_DIR = join(root, 'plugins');

	const logged: string[] = [];
	const log = (message: string) => { logged.push(message); };
	const logger = { error: log, warn: log, info: log, write: ({ message }: { message: string }) => log(message) };
	const status = { approved: true, active: true, enabled: true, configured: true, usable: true, failure: null, config: { ok: true, missing: [] }, revocations: 0, readAt: process.hrtime.bigint() };
	const state = { status: async () => status, revocations: async () => status.revocations, setFailure: () => {}, setPreparing: () => {}, clearHalt: async () => false, dropHeldHalt: () => {} };
	const redis = { set: async () => 'OK', incr: async (): Promise<number> => 1 };
	const told_: unknown[][] = [];
	const events = { publishInternalEvent: (type: string, body: unknown) => { told_.push([type, body]); } };
	const none = {} as never;
	let heard: (channel: string, data: string) => void = () => {};
	const sub = { on: (_: string, listener: typeof heard) => { heard = listener; }, off: () => {} };
	/** A word of a process, as every process gets it */
	const hear = (type: string, body: unknown) => heard('', JSON.stringify({ channel: 'internal', message: { type, body } }));
	// In the order of the constructor: only what these calls use is there
	const service = new (HoniPlugService as unknown as new (...args: never[]) => HoniPlugService)(
		none, redis as never, none, none, none, state as never, none, none, events as never, none, none, none, { getLogger: () => logger } as never, sub as never);
	await service.onModuleInit();
	hosts.push(service);
	const chosen = (service as unknown as { plugins: Map<string, { runtime: unknown }> }).plugins.get('p')!.runtime;

	const done: unknown[][] = [];
	const runner: PluginRunner<unknown> = {
		start: async () => { done.push(['start']); },
		call: async (fn, args, _, options) => {
			done.push([fn, ...args]);
			told(options?.kind);
			return await behave(fn);
		},
		reset: () => { done.push(['reset']); },
		stop: () => { done.push(['stop']); },
		close: async () => { done.push(['close']); },
	};
	(service as unknown as { plugins: Map<string, { runtime: PluginRunner<unknown> }> }).plugins.get('p')!.runtime = runner;

	const endpoints = service.endpoints([]);
	const request = (name: string) => endpoints.find(endpoint => endpoint.name === name)!.exec({}, null as never, null) as Promise<unknown>;
	return { service, chosen, request, done, logged, redis, state, events: told_, hear };
}

const NOT_RUN = ['busy', 'preparing', 'unavailable', 'revoked', 'host'] as const;

describe('plugin runner: the host knows only the interface', () => {
	test('a component is run by the threads of this process', async () => {
		assert.ok((await host()).chosen instanceof PluginRuntime);
	});

	test('a request, a timer and a core event go to the runner, and what an admin does too', async () => {
		const { service, request, done } = await host(async () => ({ ok: true, value: '{"a":1}' }));
		assert.deepStrictEqual(await request('p/plain'), { a: 1 });
		await service.runTimer('p', 'tick');
		emitCoreEvent('userSuspended', { userId: 'u1' });
		await vi.waitFor(() => assert.ok(done.some(([fn]) => fn === 'onEvent')));
		await service.applyChanges('p');
		await service.revoke('p', 1);
		await service.warmUp();
		await service.onApplicationShutdown();
		assert.deepStrictEqual(done, [
			['handleRequest', 'p/plain', undefined, '{}'],
			['onTimer', 'tick'],
			['onEvent', 'userSuspended', '{"userId":"u1"}'],
			['reset'],
			['start'],
			['stop'],
			['start'],
			['close'],
		]);
	});

	// A screen takes the unavailable answer for the end of what goes on: only for what is revoked or cannot run
	test.each(['unavailable', 'revoked'] as const)('a request that did not start (%s) gets the unavailable answer', async why => {
		const { request, logged } = await host(async () => { throw new PluginNotRun(why, 'no instance'); });
		await assert.rejects(request('p/declared'), { code: 'GONE', id: GONE.id, message: GONE.message });
		await assert.rejects(request('p/plain'), { code: 'PLUGIN_UNAVAILABLE', id: '0f6c5f0e-4a53-4b64-9d0e-6c1a9a3f2b71' });
		assert.deepStrictEqual(logged.filter(line => line.startsWith('Plugin "p"')), ['Plugin "p" cannot run: no instance', 'Plugin "p" cannot run: no instance']);
	});

	test.each(['busy', 'preparing', 'host'] as const)('a request that did not start for what passes (%s) can be sent again, also by an endpoint with its own unavailable error', async why => {
		const { request, logged } = await host(async () => { throw new PluginNotRun(why, 'no instance'); });
		for (const name of ['p/declared', 'p/plain']) {
			await assert.rejects(request(name), { code: 'PLUGIN_BUSY', kind: 'server', httpStatusCode: 503 });
		}
		assert.deepStrictEqual(logged.filter(line => line.startsWith('Plugin "p"')), ['Plugin "p" cannot run: no instance', 'Plugin "p" cannot run: no instance']);
	});

	test('a request whose approval cannot be read can be sent again, and nothing of it is given to the runner', async () => {
		const { request, state, done, logged } = await host();
		state.status = async () => { throw new Error('Connection terminated'); };
		await assert.rejects(request('p/declared'), { code: 'PLUGIN_BUSY', httpStatusCode: 503 });
		assert.deepStrictEqual(done, []);
		assert.deepStrictEqual(logged.filter(line => line.startsWith('Plugin "p"')), ['Plugin "p": the approval could not be read: Connection terminated']);
	});

	test('a request that a server which is shutting down did not start can be sent again', async () => {
		const { service, request } = await host(async () => { throw new PluginNotRun('unavailable', 'HoniPlug is closing'); });
		await service.onApplicationShutdown();
		await assert.rejects(request('p/declared'), { code: 'PLUGIN_BUSY' });
	});

	test('what another process changed is tried again and started here, what this one changed is not done twice', async () => {
		const [one, other] = [await host(), await host()];
		for (const process of [one, other]) {
			process.service.onApplicationBootstrap();
			await process.service.warmUp();
			process.done.length = 0;
		}
		await one.service.applyChanges('p');
		for (const [type, body] of one.events) {
			one.hear(type as string, body);
			other.hear(type as string, body);
		}
		await vi.waitFor(() => assert.strictEqual(other.done.length, 2));
		assert.deepStrictEqual([one.done, other.done], [[['reset'], ['start']], [['reset'], ['start']]]);
	});

	test('a process that runs no plugin forgets what it gave up and starts nothing', async () => {
		const { service, done, hear } = await host();
		service.onApplicationBootstrap();
		service.forwardOnly();
		done.length = 0;
		hear('pluginRetried', { name: 'p', from: 'another' });
		await new Promise(resolve => setTimeout(resolve, 20));
		assert.deepStrictEqual(done, [['reset']]);
	});

	test('a request reads the approval once', async () => {
		const { request, state, done } = await host();
		const read = state.status;
		let reads = 0;
		state.status = async () => { reads++; return await read(); };
		await request('p/plain');
		assert.deepStrictEqual([reads, done.map(([fn]) => fn)], [1, ['handleRequest']]);
	});

	test('a revocation stops and tells the other processes before it waits, and answers once every permit has ended', async () => {
		const { service, done, events } = await host();
		const began = performance.now();
		const revoked = service.revoke('p', 4);
		assert.deepStrictEqual([done, events], [[['stop']], [['pluginChanged', { name: 'p', revocations: 4 }]]]);
		await revoked;
		assert.ok(performance.now() - began >= 1_490, `${performance.now() - began}`);
	});

	test.each(['refuses at once', 'never answers'])('a revocation is answered once every permit has ended, also when Valkey %s', async how => {
		const { service, redis } = await host();
		redis.incr = how === 'refuses at once'
			? async () => { throw new Error('OOM command not allowed'); }
			: () => new Promise<number>(() => {});
		const began = performance.now();
		await service.revoke('p', 1);
		const took = performance.now() - began;
		assert.ok(took >= 1_490 && took < 3_000, `${took}`);
	}, 10_000);

	test('a revocation is looked for in the database by one reading of a plugin at a time', async () => {
		const { service, state } = await host();
		let reads = 0;
		state.revocations = () => { reads++; return new Promise<number>(() => {}); };
		vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
		try {
			service.onApplicationBootstrap();
			await vi.advanceTimersByTimeAsync(BUDGET.revocationCheckMs * 4);
			assert.strictEqual(reads, 1);
		} finally {
			await service.onApplicationShutdown();
			vi.useRealTimers();
		}
	});

	test('the runner is told who waits: a user, a moderator, a timer and a core event', async () => {
		const kinds: unknown[] = [];
		const { service, request } = await host(undefined, kind => kinds.push(kind));
		await request('p/plain');
		await service.runTimer('p', 'tick');
		emitCoreEvent('userSuspended', { userId: 'u1' });
		await vi.waitFor(() => assert.deepStrictEqual(kinds, ['user', 'timer', 'event']));
	});

	// Whether it started is not known: neither the end of what goes on nor what is sent again by itself
	test('a runner that fails otherwise is answered as a plugin that failed, without its words, and is logged as that', async () => {
		const { request, logged } = await host(async () => { throw new Error('socket closed'); });
		await assert.rejects(request('p/declared'), { message: 'Plugin "p" failed' });
		assert.deepStrictEqual(logged.filter(line => line.startsWith('Plugin "p"')), ['Plugin "p" was not answered by its runner: socket closed']);
	});

	test('a request that started and failed is not answered as unavailable', async () => {
		let reply: PluginReply = { ok: false, trap: false, error: { tag: 'declared', val: 'GONE' } };
		const { request, logged } = await host(async () => reply);
		await assert.rejects(request('p/declared'), { code: 'GONE' });
		assert.deepStrictEqual(logged, []);
		reply = { ok: false, trap: true, error: 'trapped' };
		await assert.rejects(request('p/declared'), { message: 'Plugin "p" failed' });
		assert.deepStrictEqual(logged, ['Plugin "p" failed (p/declared): "trapped"']);
	});

	// What this server's side kept from starting (`host`) is tried again instead: test/unit/plugin-events.ts
	test.each(NOT_RUN.filter(why => why !== 'host'))('a timer and an event that did not start (%s) end with the reason', async why => {
		const { service, logged } = await host(async () => { throw new PluginNotRun(why, 'no instance'); });
		await assert.rejects(service.runTimer('p', 'tick'), { name: 'PluginNotRun', why, message: 'no instance' });
		emitCoreEvent('userSuspended', { userId: 'u1' });
		await vi.waitFor(() => assert.ok(logged.includes('Plugin "p" failed to handle userSuspended: no instance'), logged.join('\n')));
	});
});

describe('plugin runner: what the runtime of worker threads rejects with', () => {
	/** A runtime that cannot be prepared: the component is not the one the manifest was loaded with */
	function runtime(): PluginRuntime<unknown> {
		const places = { componentPath: fileURLToPath(import.meta.url), componentSha256: 'other', cacheRoot: '/nonexistent/cache', pluginsDir: '/nonexistent/plugins' };
		return new PluginRuntime<unknown>(places, { prepareTimeoutMs: 5000, initTimeoutMs: 5000, memoryBytes: 1 }, async () => null, async () => null, () => {}, () => {}, () => {}, () => {}, async () => null);
	}

	test('a preparation that was stopped is not handed to the next approval', async () => {
		const root = fs.mkdtempSync(join(tmpdir(), 'plugin-permit-'));
		roots.push(root);
		const componentPath = join(root, 'component.wasm');
		fs.writeFileSync(componentPath, 'one');
		const places = { componentPath, componentSha256: createHash('sha256').update('two').digest('hex'), cacheRoot: join(root, 'cache'), pluginsDir: join(root, 'plugins') };
		const made = new PluginRuntime<unknown>(places, { prepareTimeoutMs: 5000, initTimeoutMs: 5000, memoryBytes: 1 }, async () => null, async () => null, () => {}, () => {}, () => {}, () => {}, async () => null);
		await assert.rejects(made.call('onTimer', ['tick'], null), /changed on disk/);
		made.stop();
		fs.writeFileSync(componentPath, 'two');
		// Prepared anew: these bytes are no component, which the transpiler says
		await assert.rejects(made.call('onTimer', ['tick'], null), (err: unknown) => err instanceof PluginNotRun && !/changed on disk/.test(err.message));
		await made.close();
	}, 30_000);

	test('`unavailable` when the instances cannot be started', async () => {
		await assert.rejects(runtime().call('onTimer', ['tick'], null), (err: unknown) => err instanceof PluginNotRun && err.why === 'unavailable' && /changed on disk/.test(err.message));
	});

	test('`unavailable` after `close`, instead of waiting for an instance that nobody frees', async () => {
		const closed = runtime();
		(closed as unknown as { starting: Promise<void> }).starting = Promise.resolve();
		await closed.close();
		await assert.rejects(closed.call('onTimer', ['tick'], null), (err: unknown) => err instanceof PluginNotRun && err.why === 'unavailable' && /closing/.test(err.message));
	}, 2000);

	test('`revoked` when it is stopped meanwhile', async () => {
		const stopped = runtime();
		const call = stopped.call('onTimer', ['tick'], null);
		stopped.stop();
		await assert.rejects(call, (err: unknown) => err instanceof PluginNotRun && err.why === 'revoked');
	});
});

describe('HoniPlug: the directory of the cache', () => {
	test('an empty `HONIPLUG_CACHE_DIR` names nothing', () => {
		vi.stubEnv('HONIPLUG_CACHE_DIR', '');
		try {
			assert.strictEqual(pluginCacheRoot('/a/plugins'), '/a/.plugin-cache');
		} finally {
			vi.unstubAllEnvs();
		}
	});
});

describe('HoniPlug: the users an invocation may name', () => {
	type Hidden = {
		redisClient: unknown;
		usersRepository: unknown;
		cacheService: unknown;
		meta: unknown;
		inScope: (invocation: unknown, ids: string[]) => Promise<string[]>;
		visibleToCaller: (invocation: unknown, ids: string[], excludeMuted: boolean) => Promise<string[]>;
	};
	/** `r1` to `r4` were reached after the last revocation, `old` before it */
	const stored: Record<string, string> = {
		'plugin:p:reachable:old': 'r1',
		'plugin:p:reachable:r1': 'r2', 'plugin:p:reachable:r2': 'r2', 'plugin:p:reachable:r3': 'r2', 'plugin:p:reachable:r4': 'r2',
	};

	async function scope() {
		const { service, logged } = await host();
		const commands: string[][] = [];
		const hidden = (service as unknown as { hostCalls: Hidden }).hostCalls;
		hidden.redisClient = { mget: async (...keys: string[]) => { commands.push(keys); return keys.map(key => stored[key] ?? null); } };
		const invocation = { manifest: { id: 'p' }, status: { revocations: 2 }, caller: { id: 'me' }, subjects: new Set(['s']) };
		return { hidden, invocation, commands, logged };
	}

	// A bare number is the one Valkey counted the revocations with (`reach-epoch`), which is not the database's: the
	// database counts only since its column is there
	test.each([
		['of a plugin that was never revoked still counts', 0, null, '0', true],
		['does not come back when the database has not counted a revocation that Valkey has', 0, '1', '0', false],
		['does not come back with a revocation that the database counts to the same number', 1, '1', '1', false],
		['does not come back when only the database has counted', 2, null, '2', false],
	])('what was stored before the upgrade %s', async (_, revocations, epoch, value, reached) => {
		const { hidden, invocation } = await scope();
		const kept: Record<string, string> = { 'plugin:p:reachable:u': value, ...(epoch === null ? {} : { 'plugin:p:reach-epoch': epoch }) };
		hidden.redisClient = { mget: async (...keys: string[]) => keys.map(key => kept[key] ?? null) };
		invocation.status.revocations = revocations;
		assert.deepStrictEqual(await hidden.inScope(invocation, ['u']), reached ? ['u'] : []);
	});

	test('are asked of Valkey in one command, however many differ, and answered in the order asked', async () => {
		const { hidden, invocation, commands, logged } = await scope();
		assert.deepStrictEqual(await hidden.inScope(invocation, ['x', 'r1', 'me', 'old', 's', 'r1', 'y']), ['r1', 'me', 's', 'r1']);
		assert.strictEqual(commands.length, 1);
		assert.deepStrictEqual(logged.filter(line => line.includes('outside the scope')), ['Plugin "p" named 3 user(s) outside the scope of the request']);
	});

	test('of which `users.get-lite` takes 100 at once, and refuses the call that names more', async () => {
		const { hidden, invocation, commands } = await scope();
		const lite = hidden as unknown as { getLite: (invocation: unknown, ids: string[]) => Promise<string[]> };
		(hidden as unknown as { usersRepository: unknown }).usersRepository = { findBy: async () => [] };
		(hidden as unknown as { userEntityService: unknown }).userEntityService = { packMany: async () => [] };
		(hidden as unknown as { meta: unknown }).meta = { ugcVisibilityForVisitor: 'all' };
		assert.deepStrictEqual(await lite.getLite(invocation, Array(100).fill('me')), []);
		await assert.rejects(lite.getLite(invocation, Array(101).fill('x')), /at most 100 users at once/);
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
