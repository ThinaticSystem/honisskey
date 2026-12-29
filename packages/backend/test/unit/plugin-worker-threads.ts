/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The runtime of worker threads with workers that really run. A worker is a file that node loads by itself, so
// `plugin-worker.ts` is turned into JavaScript in a directory of the test and the worker is started from there. The
// "component" is a module put where the transpiled one would be: it writes down each start of its code.

import * as assert from 'node:assert';
import * as fs from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, test, vi } from 'vitest';
import { transformSync } from 'rolldown/utils';
import { BUDGET } from '@/core/honiplug/plugin-budget.js';
import { permitOf, type Permit } from '@/core/honiplug/plugin-permit.js';
import { PluginNotRun } from '@/core/honiplug/plugin-runner.js';
import { PluginRuntime, POOL_SIZE, type Supervision } from '@/core/honiplug/plugin-runtime.js';
import { isServerSide, ServerHealth } from '@/core/honiplug/plugin-failures.js';

const workerHolder = vi.hoisted(() => ({ url: null as URL | null }));

vi.mock('node:worker_threads', async importOriginal => {
	const original = await importOriginal<typeof import('node:worker_threads')>();
	class Redirected extends original.Worker {
		constructor(url: ConstructorParameters<typeof original.Worker>[0], options?: ConstructorParameters<typeof original.Worker>[1]) {
			super(workerHolder.url !== null && String(url).endsWith('/plugin-worker.js') ? workerHolder.url : url, options);
		}
	}
	return { ...original, Worker: Redirected };
});

const root = fs.mkdtempSync(join(tmpdir(), 'plugin-worker-threads-'));
const LOG = join(root, 'starts.log');
const runtimes: PluginRuntime<string>[] = [];
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));
const WAIT = { timeout: 20_000, interval: 20 };

/** The worker as node loads it, beside the packages it imports */
function buildWorker(): URL {
	const source = new URL('../../src/core/honiplug/plugin-worker.ts', import.meta.url);
	const file = join(root, 'plugin-worker.js');
	fs.writeFileSync(file, transformSync('plugin-worker.ts', fs.readFileSync(source, 'utf8')).code);
	fs.writeFileSync(join(root, 'package.json'), '{"type":"module"}');
	fs.symlinkSync(new URL('../../node_modules', import.meta.url).pathname, join(root, 'node_modules'));
	return new URL(`file://${file}`);
}

workerHolder.url = buildWorker();

const bytes = Buffer.from('a component');
const sha = createHash('sha256').update(bytes).digest('hex');
const componentPath = join(root, 'plugins', 'p', 'component.wasm');
fs.mkdirSync(join(root, 'plugins', 'p'), { recursive: true });
fs.writeFileSync(componentPath, bytes);
const transpiled = join(root, 'cache', 'jco-transpile-0.25.0', sha);
fs.mkdirSync(transpiled, { recursive: true });
fs.writeFileSync(join(transpiled, 'package.json'), '{"type":"module"}');
/** While this file is there, \`init\` fails: \`refuse\` in it by itself, \`host\` because a host function fails */
const FAIL = join(root, 'fail-init');

fs.writeFileSync(join(transpiled, 'component.js'), `
import fs from 'node:fs';
const say = what => fs.appendFileSync(${JSON.stringify(LOG)}, what + '\\n');
const spin = ms => { const end = performance.now() + ms; while (performance.now() < end); };
export async function instantiate(_, imports) {
	say('create');
	return { handler: {
		init() {
			say('init');
			if (!fs.existsSync(${JSON.stringify(FAIL)})) return;
			if (fs.readFileSync(${JSON.stringify(FAIL)}, 'utf8') === 'host') imports['honiplug:host/kv'].get('k');
			else throw new Error('refused');
		},
		onEvent(name) { say('event ' + name); },
		onTimer(name) { say('timer ' + name); },
		handleRequest(what) {
			say('request ' + what);
			if (what === 'trap') throw new Error('trap');
			if (what.startsWith('spin:')) spin(Number(what.slice(5)));
			return 'ok';
		},
	} };
}`);

const starts = (): string[] => fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean) : [];
const now = (revocations = 0): Permit => permitOf(revocations, process.hrtime.bigint());
const ended = (revocations = 0): Permit => ({ revocations, endsAt: process.hrtime.bigint() - 1n });

type Slot = { worker: unknown };
type Hidden = {
	slots: Slot[];
	spawn: () => Promise<Slot>;
	instantiate: (slot: Slot, permit: Permit) => Promise<string>;
	run: (slot: Slot, fn: string, args: unknown[], context: string, timeoutMs: number, permit: Permit) => Promise<unknown>;
};

function make(options: { read?: () => Promise<Permit | null>; context?: () => Promise<string>; supervision?: Supervision; hostCall?: () => Promise<unknown>; onHostFailure?: (error: unknown) => void } = {}) {
	fs.rmSync(LOG, { force: true });
	const halted: string[] = [];
	const preparing: boolean[] = [];
	const failures: (string | null)[] = [];
	const hostFailures: string[] = [];
	const runtime = new PluginRuntime<string>(
		{ componentPath, componentSha256: sha, cacheRoot: join(root, 'cache'), pluginsDir: join(root, 'plugins') },
		{ prepareTimeoutMs: 30_000, initTimeoutMs: 10_000, memoryBytes: 1 << 28 },
		options.context ?? (async () => 'system'),
		options.hostCall ?? (async () => undefined),
		() => {},
		(reason, limit) => {
			failures.push(reason);
			if (limit !== undefined) halted.push(limit);
		},
		busy => { preparing.push(busy); },
		(method, error) => {
			hostFailures.push(method);
			options.onHostFailure?.(error);
		},
		options.read ?? (async () => now()),
		options.supervision,
	);
	runtimes.push(runtime);
	const hidden = runtime as unknown as Hidden;
	return { runtime, hidden, failures, hostFailures, halted, preparing };
}

const request = (runtime: PluginRuntime<string>, what: string, permit?: Permit) =>
	runtime.call('handleRequest', [what, undefined, '{}'], 'caller', { kind: 'user', ...(permit === undefined ? {} : { permit }) });

afterEach(async () => {
	await Promise.all(runtimes.splice(0).map(runtime => runtime.close()));
});

afterAll(() => {
	fs.rmSync(root, { recursive: true, force: true });
});

describe('plugin runtime with real workers: what may start code', () => {
	test('a permit that has ended starts no instance and no call in the worker', async () => {
		const { hidden } = make();
		const slot = await hidden.spawn();
		assert.strictEqual(await hidden.instantiate(slot, ended()), 'outdated');
		assert.deepStrictEqual(starts(), []);
		assert.strictEqual(await hidden.instantiate(slot, now()), 'ready');
		assert.strictEqual(await hidden.run(slot, 'handleRequest', ['x', undefined, '{}'], 'caller', 10_000, ended()), 'outdated');
		assert.deepStrictEqual(starts(), ['create']);
	});

	test('a permit that was read of an older number of revocations than was told starts nothing', async () => {
		const { runtime } = make({ read: async () => now(0) });
		await runtime.start(0);
		fs.rmSync(LOG);
		runtime.stop(1);
		await assert.rejects(request(runtime, 'x'), (err: unknown) => err instanceof PluginNotRun && err.why === 'revoked');
		assert.deepStrictEqual(starts(), []);
	});

	test('instances of an approval that was revoked and given again without word of it answer nothing', async () => {
		let revocations = 0;
		const { runtime } = make({ read: async () => now(revocations) });
		await runtime.start(0);
		fs.rmSync(LOG);
		revocations = 1;
		await assert.rejects(request(runtime, 'x'), (err: unknown) => err instanceof PluginNotRun && err.why === 'revoked');
		assert.deepStrictEqual(starts(), []);
		assert.strictEqual((await request(runtime, 'y')).ok, true);
	});

	test('a call that waited for an instance reads the approval again, whatever came with it', async () => {
		let approved = true;
		const { runtime } = make({ read: async () => approved ? now() : null });
		await runtime.start(0);
		fs.rmSync(LOG);
		// Every instance is at work, so the next call has to wait for one
		const busy = Array.from({ length: POOL_SIZE }, () => request(runtime, 'spin:300', now()));
		const refused = assert.rejects(request(runtime, 'waited', now()), (err: unknown) => err instanceof PluginNotRun && err.why === 'revoked');
		approved = false;
		await Promise.all(busy);
		await refused;
		assert.deepStrictEqual(starts(), Array.from({ length: POOL_SIZE }, () => 'request spin:300'));
	});

	test('a revocation that finds nothing running does not keep the number of the old approval', async () => {
		let revocations = 0;
		let bad = false;
		let reads = 0;
		const { runtime } = make({ read: async () => {
			if (bad && ++reads > 1) throw new Error('db');
			return now(revocations);
		} });
		bad = true;
		await assert.rejects(runtime.start(0));
		// Nothing of the first start runs any more
		await sleep(300);
		bad = false;
		revocations = 1;
		runtime.stop(1);
		await runtime.start(1);
		assert.strictEqual((await request(runtime, 'x', now(1))).ok, true);
	});
});

describe('plugin runtime with real workers: instances that could not be made again', () => {
	test.each(['approval', 'context'] as const)('while the %s cannot be read the pool is short, and it is filled again, said once', async broken => {
		let failing = false;
		const { runtime, hidden, failures, hostFailures } = make({
			read: async () => {
				if (failing && broken === 'approval') throw new Error('timeout');
				return now();
			},
			context: async () => {
				if (failing && broken === 'context') throw new Error('Connection terminated');
				return 'system';
			},
		});
		await runtime.start(0);
		assert.strictEqual(hidden.slots.length, POOL_SIZE);
		failing = true;
		const reply = await request(runtime, 'trap', now());
		assert.strictEqual(reply.ok, false);
		await sleep(500);
		assert.strictEqual(hidden.slots.length, POOL_SIZE - 1);
		failing = false;
		await vi.waitFor(() => assert.strictEqual(hidden.slots.length, POOL_SIZE), WAIT);
		assert.deepStrictEqual([failures.filter(Boolean), hostFailures.length], [[], 1]);
	}, 40_000);

	test('a first start that cannot read what `init` is given leaves the plugin usable, and fills the pool by itself', async () => {
		let failing = true;
		const { runtime, hidden, failures } = make({ context: async () => {
			if (failing) throw new Error('Connection terminated');
			return 'system';
		} });
		await assert.rejects(runtime.start(0), /could not be read/);
		failing = false;
		await vi.waitFor(() => assert.strictEqual(hidden.slots.length, POOL_SIZE), WAIT);
		assert.deepStrictEqual(failures.filter(Boolean), []);
		assert.strictEqual((await request(runtime, 'x', now())).ok, true);
	}, 40_000);
});

const notRun = (why: PluginNotRun['why']) => (err: unknown) => err instanceof PluginNotRun && err.why === why;

describe('plugin runtime with real workers: more calls than instances', () => {
	/** Every instance at work for `ms`, as with calls that wait for a slow server behind a plugin */
	const occupy = (runtime: PluginRuntime<string>, ms: number) => Array.from({ length: POOL_SIZE }, () => request(runtime, `spin:${ms}`));
	const waitingFor = (runtime: PluginRuntime<string>, what: string, kind: 'user' | 'moderator' | 'event' | 'timer', waitMs?: number) =>
		runtime.call(kind === 'event' ? 'onEvent' : kind === 'timer' ? 'onTimer' : 'handleRequest', [what, undefined, '{}'], 'caller', { kind, waitMs });

	test.each(['user', 'moderator'] as const)('a %s who has waited `waitMs` for an instance is told it is busy, and nothing of the call runs', async kind => {
		const { runtime } = make();
		await runtime.start(0);
		const busy = occupy(runtime, 1_500);
		const began = performance.now();
		await assert.rejects(waitingFor(runtime, 'waited', kind, 200), notRun('busy'));
		assert.ok(performance.now() - began < 1_000, `${performance.now() - began}`);
		await Promise.all(busy);
		assert.strictEqual((await request(runtime, 'after')).ok, true);
		assert.deepStrictEqual(starts().filter(line => line === 'request waited'), []);
	}, 30_000);

	test('without `waitMs` a user waits no longer than the server\'s own limit', async () => {
		const { runtime } = make();
		await runtime.start(0);
		const busy = occupy(runtime, BUDGET.runner.call.waitMs + 1_500);
		await assert.rejects(request(runtime, 'waited'), notRun('busy'));
		await Promise.all(busy);
	}, 30_000);

	test('a user who finds as many waiting as may wait is told at once, and those waiting are answered', async () => {
		const { runtime } = make();
		await runtime.start(0);
		const busy = occupy(runtime, 800);
		const waiting = Array.from({ length: BUDGET.runner.call.maxWaiting }, () => waitingFor(runtime, 'queued', 'user', 10_000));
		const began = performance.now();
		await assert.rejects(waitingFor(runtime, 'one too many', 'user', 10_000), notRun('busy'));
		assert.ok(performance.now() - began < 200, `${performance.now() - began}`);
		assert.ok((await Promise.all([...busy, ...waiting])).every(reply => reply.ok));
	}, 30_000);

	test.each(['event', 'timer'] as const)('an %s waits however long, also behind a full queue: what it cleans up is not left out', async kind => {
		const { runtime } = make();
		await runtime.start(0);
		const busy = occupy(runtime, 800);
		const waiting = Array.from({ length: BUDGET.runner.call.maxWaiting }, () => waitingFor(runtime, 'queued', 'user', 10_000));
		assert.strictEqual((await waitingFor(runtime, 'clean', kind, 50)).ok, true);
		await Promise.all([...busy, ...waiting]);
	}, 30_000);

	test('a user who waits is told the plugin was stopped, not that it is busy', async () => {
		const { runtime } = make();
		await runtime.start(0);
		const busy = occupy(runtime, 800);
		const waited = assert.rejects(waitingFor(runtime, 'waited', 'user', 300), notRun('revoked'));
		// Once it waits in line
		await sleep(50);
		runtime.stop();
		await waited;
		await Promise.all(busy);
	}, 30_000);
});

describe('plugin runtime: halting', () => {
	afterEach(() => fs.rmSync(FAIL, { force: true }));
	const inits = () => starts().filter(line => line === 'init').length;
	const supervision = (serverTrouble: () => Promise<boolean>): Supervision & { troubles: (string | null)[] } => {
		const troubles: (string | null)[] = [];
		return { troubles, serverTrouble, onTrouble: reason => { troubles.push(reason); } };
	};

	test('what keeps failing is tried again by itself, then given up with the limit it reached', async () => {
		const watched = supervision(async () => false);
		const { runtime, halted, failures } = make({ supervision: watched });
		fs.writeFileSync(FAIL, 'refuse');
		await assert.rejects(runtime.start(0), /refused/);
		assert.match(watched.troubles.find(Boolean)!, /refused/);
		await vi.waitFor(() => assert.deepStrictEqual(halted, ['3 failures within 60s']), WAIT);
		await sleep(1_000);
		assert.deepStrictEqual([inits(), failures.filter(Boolean).length], [3, 1]);
		await assert.rejects(request(runtime, 'x', now()), notRun('unavailable'));
		// An admin has it tried again
		fs.rmSync(FAIL);
		runtime.reset();
		assert.strictEqual((await request(runtime, 'x', now())).ok, true);
	}, 40_000);

	test('while this server\'s side is to blame nothing is counted, and it comes back by itself', async () => {
		const { runtime, halted, failures } = make({ supervision: supervision(async () => true) });
		fs.writeFileSync(FAIL, 'refuse');
		await assert.rejects(runtime.start(0), /refused/);
		await vi.waitFor(() => assert.ok(inits() >= 3), WAIT);
		assert.deepStrictEqual([halted, failures.filter(Boolean)], [[], []]);
		fs.rmSync(FAIL);
		await vi.waitFor(async () => assert.strictEqual((await request(runtime, 'x', now())).ok, true), WAIT);
	}, 40_000);

	test('a host function that the component makes fail counts, unless a server behind it is what failed', async () => {
		const server = new ServerHealth([async () => {}]);
		const { runtime, halted } = make({
			supervision: supervision(() => server.troubled()),
			hostCall: async () => { throw Object.assign(new Error('WRONGTYPE Operation against a key holding the wrong kind of value'), { name: 'ReplyError' }); },
			onHostFailure: error => { if (isServerSide(error)) server.note(); },
		});
		fs.writeFileSync(FAIL, 'host');
		await assert.rejects(runtime.start(0));
		await vi.waitFor(() => assert.strictEqual(halted.length, 1), WAIT);
	}, 40_000);

	test('requests that trap an instance count for nothing', async () => {
		const { runtime, halted, failures } = make({ supervision: supervision(async () => false) });
		await runtime.start(0);
		for (let i = 0; i < 8; i++) assert.strictEqual((await request(runtime, 'trap', now())).ok, false);
		assert.strictEqual((await request(runtime, 'x', now())).ok, true);
		assert.deepStrictEqual([halted, failures.filter(Boolean)], [[], []]);
	}, 40_000);

	test('a request waits while it is tried again, and it counts as being prepared until then', async () => {
		const { runtime, preparing } = make({ supervision: supervision(async () => true) });
		fs.writeFileSync(FAIL, 'refuse');
		await assert.rejects(runtime.start(0), /refused/);
		const answer = request(runtime, 'x', now());
		await sleep(200);
		assert.strictEqual(preparing.at(-1), true);
		fs.rmSync(FAIL);
		assert.strictEqual((await answer).ok, true);
		assert.strictEqual(preparing.at(-1), false);
	}, 40_000);

	test('a request that has waited long enough while it is still tried again is `preparing`, not `unavailable`', async () => {
		const { runtime, halted } = make({ supervision: supervision(async () => true) });
		fs.writeFileSync(FAIL, 'refuse');
		await assert.rejects(runtime.start(0), /refused/);
		await assert.rejects(runtime.call('handleRequest', ['x', undefined, '{}'], 'caller', { kind: 'user', permit: now(), prepareWaitMs: 300 }), notRun('preparing'));
		assert.deepStrictEqual(halted, []);
	}, 40_000);

	test('a request made while it keeps failing is answered when it is given up', async () => {
		const { runtime, halted, preparing } = make({ supervision: supervision(async () => false) });
		fs.writeFileSync(FAIL, 'refuse');
		await assert.rejects(runtime.start(0), /refused/);
		await assert.rejects(request(runtime, 'x', now()), notRun('unavailable'));
		assert.deepStrictEqual([halted.length, preparing.at(-1)], [1, false]);
	}, 40_000);

	test('an event waits while it is tried again', async () => {
		const { runtime } = make({ supervision: supervision(async () => true) });
		fs.writeFileSync(FAIL, 'refuse');
		await assert.rejects(runtime.start(0), /refused/);
		const event = runtime.call('onEvent', ['userDeleted', '{}'], 'system', { kind: 'event', permit: now() });
		await sleep(100);
		fs.rmSync(FAIL);
		assert.strictEqual((await event).ok, true);
	}, 40_000);
});
