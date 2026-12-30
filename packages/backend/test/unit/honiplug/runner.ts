/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What HoniPlugService gives to the runner of a component and tells of its answers, whichever runner it is

import * as assert from 'node:assert';
import { afterEach, describe, test, vi } from 'vitest';
import { BUDGET } from '@/core/honiplug/misc/budget.js';
import { emitCoreEvent } from '@/core/honiplug/core-events.js';
import type { HoniPlugService } from '@/core/honiplug/HoniPlugService.js';
import { RunStates } from '@/core/honiplug/runtime/run-state.js';
import { PluginNotRun, type PluginReply } from '@/core/honiplug/runtime/runner.js';
import { PluginRuntime } from '@/core/honiplug/runtime/runtime.js';
import { install, withComponent, type Change } from '../../resources/honiplug/package.js';
import { endpointsOf, makeHost, pluginDirectories, recordingLogger, runTimer, runtimesOf } from '../../resources/honiplug/host.js';

const directories = pluginDirectories();

/** Less a little, as timers can be early */
const ANSWERED_AFTER_MS = BUDGET.permit.ms + BUDGET.permit.marginMs - 10;

const GONE = { id: '8d0c4ac4-8c0e-4f6e-9d1a-1c6a9f2a7b01', message: 'Gone.' };

/** Shut down after each test, also a failed one: a core event goes to the first host that listens */
const hosts: HoniPlugService[] = [];

afterEach(async () => {
	await Promise.all(hosts.splice(0).map(service => service.onApplicationShutdown()));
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
async function host(behave: (fn: string) => Promise<PluginReply> = async () => ({ ok: true, value: '{}' })) {
	const root = directories.make();
	install(root, 'p', calling);
	directories.load(root);

	const { logged, loggerService } = recordingLogger();
	const status = {
		approved: true,
		active: true,
		enabled: true,
		configured: true,
		usable: true,
		failure: null,
		config: { ok: true, missing: [] },
		revocations: 0,
		readAt: process.hrtime.bigint(),
	};
	const state = {
		status: async () => status,
		revocations: async () => status.revocations,
		runStates: new RunStates(),
		clearHalt: async () => {},
		dropHeldHalt: () => {},
	};
	const redis = { set: async () => 'OK', incr: async (): Promise<number> => 1 };

	const events: unknown[][] = [];
	let heard: (channel: string, data: string) => void = () => {};
	const sub = { on: (_: string, listener: typeof heard) => { heard = listener; }, off: () => {} };

	/** A word of a process, as every process gets it */
	const hear = (type: string, body: unknown) => heard('', JSON.stringify({ channel: 'internal', message: { type, body } }));

	const service = makeHost({
		redisClient: redis,
		honiPlugStateService: state,
		globalEventService: { publishInternalEvent: (type: string, body: unknown) => { events.push([type, body]); } },
		loggerService,
		redisForSub: sub,
	});

	await service.onModuleInit();
	hosts.push(service);

	const plugin = runtimesOf(service).get('p')!;
	const chosen = plugin.runtime;

	const done: unknown[][] = [];
	plugin.runtime = {
		start: async () => { done.push(['start']); },
		call: async (fn, args) => {
			done.push([fn, ...args]);
			return await behave(fn);
		},
		reset: () => { done.push(['reset']); },
		stop: () => { done.push(['stop']); },
		close: async () => { done.push(['close']); },
	};

	const endpoints = endpointsOf(service);
	const request = (name: string) => endpoints.find(endpoint => endpoint.name === name)!.exec({}, null as never, null) as Promise<unknown>;
	return { service, chosen, request, done, logged, redis, state, events, hear };
}

describe('plugin runner: the host knows only the interface', () => {
	test('a component is run by the threads of this process', async () => {
		assert.ok((await host()).chosen instanceof PluginRuntime);
	});

	test('a request, a timer and a core event go to the runner, and what an admin does too', async () => {
		const { service, request, done } = await host(async () => ({ ok: true, value: '{"a":1}' }));
		assert.deepStrictEqual(await request('p/plain'), { a: 1 });

		await runTimer(service, 'p', 'tick');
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
		hear('honiPlugRetried', { name: 'p', from: 'another' });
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
		assert.deepStrictEqual([done, events], [[['stop']], [['honiPlugChanged', { name: 'p', revocations: 4 }]]]);
		await revoked;
		assert.ok(performance.now() - began >= ANSWERED_AFTER_MS, `${performance.now() - began}`);
	});

	test.each(['refuses at once', 'never answers'])('a revocation is answered once every permit has ended, also when Valkey %s', async how => {
		const { service, redis } = await host();
		redis.incr = how === 'refuses at once'
			? async () => { throw new Error('OOM command not allowed'); }
			: () => new Promise<number>(() => {});
		const began = performance.now();
		await service.revoke('p', 1);
		const took = performance.now() - began;
		assert.ok(took >= ANSWERED_AFTER_MS && took < 3_000, `${took}`);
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

	test('a request whose reply is refused is answered as a plugin that failed, and why is logged', async () => {
		const { request, logged } = await host(async () => ({ ok: true, value: '{' }));

		await assert.rejects(request('p/declared'), { message: 'Plugin "p" failed' });

		assert.strictEqual(logged.filter(line => line.includes('answered p/declared with what is refused')).length, 1, logged.join('\n'));
	});

	// What this server's side kept from starting (`host`) is tried again instead: events.ts
	test.each(['busy', 'preparing', 'unavailable', 'revoked'] as const)('a timer and an event that did not start (%s) end with the reason', async why => {
		const { service, logged } = await host(async () => { throw new PluginNotRun(why, 'no instance'); });
		await assert.rejects(runTimer(service, 'p', 'tick'), { name: 'PluginNotRun', why, message: 'no instance' });
		emitCoreEvent('userSuspended', { userId: 'u1' });
		await vi.waitFor(() => assert.ok(logged.includes('Plugin "p" failed to handle userSuspended: no instance'), logged.join('\n')));
	});
});
