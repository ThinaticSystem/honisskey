/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The runner that runs a plugin in a process of its own, with a stand-in for the process
// (test/resources/sidecar-serve-fake.ts). What it has to hold is in section 8 of `plugin-sidecar/frames.md`.

import * as assert from 'node:assert';
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, test, vi } from 'vitest';
import { PluginHostError } from '@/core/plugin-host/plugin-error.js';
import { isServerSide, ServerHealth } from '@/core/plugin-host/plugin-failures.js';
import { BUDGET } from '@/core/plugin-host/plugin-budget.js';
import type { Permit } from '@/core/plugin-host/plugin-permit.js';
import { PluginHostService } from '@/core/plugin-host/PluginHostService.js';
import { PluginNotRun, type PluginReply } from '@/core/plugin-host/plugin-runner.js';
import type { Preparation } from '@/core/plugin-host/sidecar/machine-code.js';
import { check, wallet, type Wallet } from '@/core/plugin-host/sidecar/intake.js';
import { SidecarRunner, type SidecarPlugin, type SupervisorTimes } from '@/core/plugin-host/sidecar/supervisor.js';
import { fakeServe, FAKE_COMPATIBILITY, type FakeServe, type Scenario } from '../resources/sidecar-serve-fake.js';

const roots: string[] = [];
const runners: SidecarRunner<string>[] = [];
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));
const WAIT = { timeout: 20_000, interval: 10 };

afterEach(async () => {
	vi.restoreAllMocks();
	await Promise.all(runners.splice(0).map(runner => runner.close()));
});

afterAll(() => {
	for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

const alive = (pid: number): boolean => {
	try {
		// A process that ended and was not collected yet still answers a signal
		return !/\) Z /.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8'));
	} catch {
		return false;
	}
};

type World = {
	runner: SidecarRunner<string>;
	fake: FakeServe;
	failures: (string | null)[];
	troubles: (string | null)[];
	warned: string[];
	logs: [string, string, string | undefined][];
	hostCalls: [string, string, unknown[]][];
	/** Answers of the host, by method */
	answers: Map<string, () => Promise<unknown>>;
	prepared: () => number;
	served: { sha256: string; reason: string }[];
	/** The files that `prepare` opened */
	files: fs.promises.FileHandle[];
	/** The limit that was reached, of what was told to `onFailure` */
	halted: string[];
};

type Options = {
	scenario?: Scenario;
	times?: Partial<SupervisorTimes>;
	instanceMiB?: number;
	/** How long the machine code takes */
	prepareMs?: number;
	prepare?: () => Preparation | null;
	serveFailed?: () => Preparation | null;
	listenerThrows?: boolean;
	markUsed?: () => Promise<void>;
	/** The code is given although the request was given up: it was made just before */
	lateCode?: boolean;
	context?: () => Promise<string>;
	/** What the database says of the approval */
	readPermit?: () => Promise<Permit | null>;
	/** The code file is not closed before the process has said `ready` */
	closeAfterReady?: boolean;
	/** Whether this server's side is to blame, as the host is asked */
	serverTrouble?: () => Promise<boolean>;
	onSlowed?: () => void;
	onHostFailure?: (method: string, error: unknown) => void;
};

const FAST: Partial<SupervisorTimes> = { backoffMs: [20, 40, 80], environmentPauseMs: 150 };

function world(options: Options = {}): World {
	const root = fs.mkdtempSync(join(tmpdir(), 'plugin-supervisor-'));
	roots.push(root);
	const fake = fakeServe(root, options.scenario);
	fs.writeFileSync(join(root, 'code'), 'code');
	const state = { prepared: 0 };
	const made: Omit<World, 'runner' | 'fake' | 'prepared'> = { failures: [], troubles: [], warned: [], logs: [], hostCalls: [], answers: new Map(), served: [], files: [], halted: [] };
	const code = async (): Promise<Preparation> => {
		const file = await fs.promises.open(join(root, 'code'), 'r');
		made.files.push(file);
		const held = {
			fd: file.fd,
			close: async () => {
				await vi.waitFor(() => assert.strictEqual((runner as unknown as { session: { saidReady: boolean } }).session.saidReady, true), WAIT);
				await file.close();
			},
		};
		return { ok: true, code: { file: options.closeAfterReady ? held as fs.promises.FileHandle : file, sha256: 'a'.repeat(64), bytes: 4, compatibility: FAKE_COMPATIBILITY, how: 'present', binary: fake.path, markUsed: options.markUsed ?? (async () => {}) } };
	};
	const plugin: SidecarPlugin<string> = {
		prepare: async signal => {
			state.prepared++;
			if (options.prepareMs !== undefined) await sleep(options.prepareMs);
			if (signal.aborted && !options.lateCode) return { ok: false, why: 'cancelled', reason: 'given up' };
			return options.prepare?.() ?? await code();
		},
		serveFailed: async (failed, reason) => {
			made.served.push({ sha256: failed.sha256, reason });
			return options.serveFailed?.() ?? await code();
		},
		instanceMiB: options.instanceMiB ?? 128,
		systemContext: options.context ?? (async () => 'system'),
		readPermit: options.readPermit ?? (async () => permitFor(1_000)),
		hostCall: async (context, method, args) => {
			made.hostCalls.push([context, method, args]);
			return await (made.answers.get(method) ?? (async () => 'answer'))();
		},
		guestLog: (_, level, message, attributes) => { made.logs.push([level, message, attributes]); },
		onFailure: (reason, halted) => {
			made.failures.push(reason);
			if (halted !== undefined) made.halted.push(halted);
		},
		serverTrouble: options.serverTrouble,
		onSlowed: options.onSlowed,
		onTrouble: reason => { made.troubles.push(reason); },
		onPreparing: () => { if (options.listenerThrows) throw new Error('a listener fails'); },
		onHostFailure: (method, error) => {
			made.warned.push(`host failure ${method}`);
			options.onHostFailure?.(method, error);
		},
		warn: message => { made.warned.push(message); },
		times: { ...FAST, ...options.times },
	};
	const runner = new SidecarRunner<string>(plugin);
	runners.push(runner);
	return { runner, fake, prepared: () => state.prepared, ...made };
}

/** A permit of `revocations` that starts code for `ms` more */
const permitFor = (ms: number, revocations = 0): Permit => ({ revocations, endsAt: process.hrtime.bigint() + BigInt(ms) * 1_000_000n });

const request = (w: World, name: string, params = '{}', kind: 'user' | 'moderator' = 'user') => w.runner.call('handleRequest', [name, 'alice', params], 'alice', { kind });
const notRun = (why: PluginNotRun['why'], message?: RegExp) => (err: unknown) => err instanceof PluginNotRun && err.why === why && (message === undefined || message.test(err.message));
const sent = (w: World, t: string) => w.fake.received().filter(frame => frame.t === t);
const trapped = (reply: PluginReply): boolean => !reply.ok && reply.trap;
const gone = async (w: World) => await vi.waitFor(() => assert.deepStrictEqual(w.fake.starts().filter(start => alive(start.pid)), []), WAIT);

describe('plugin process: calls', () => {
	test('the instances are made and initialised in order before a call, nothing is sent before `ready`, and the numbers are used once', async () => {
		const w = world({ scenario: { readyDelayMs: 200 } });
		assert.deepStrictEqual(await request(w, 'ok', '{"a":1}'), { ok: true, value: '{"a":1}' });
		const frames = w.fake.received();
		assert.deepStrictEqual(frames.filter(frame => frame.early), []);
		assert.deepStrictEqual(frames.filter(frame => frame.t === 'create' || frame.t === 'call').map(frame => frame.t === 'call' ? `${frame.fn}` : frame.t),
			['create', 'init', 'create', 'init', 'create', 'init', 'handleRequest']);
		const numbers = [...sent(w, 'create').map(frame => frame.inst), ...sent(w, 'call').map(frame => frame.id)];
		assert.strictEqual(new Set(numbers).size, numbers.length);
		const call = sent(w, 'call').at(-1)!;
		assert.deepStrictEqual(call.args, ['ok', 'alice', '{"a":1}']);
		// Until when the code may start: the end of the permit (1s here), not the limit of the call
		const left = BigInt((call.deadline as { $u64: string }).$u64) - process.hrtime.bigint();
		assert.ok(left > 0n && left <= 1_000_000_000n, `${left}`);
		assert.deepStrictEqual(w.fake.starts().map(start => start.env.filter(name => name !== 'NODE_V8_COVERAGE')), [[]]);
		assert.deepStrictEqual(w.files.map(file => file.fd), [-1]);
	});

	test('the fourth of the users is told busy at once; an event and a timer wait and run once when an instance is free', async () => {
		const w = world();
		await w.runner.start();
		const busy = [1, 2, 3].map(() => request(w, 'slow:400'));
		const began = performance.now();
		await assert.rejects(request(w, 'ok'), notRun('busy'));
		await assert.rejects(request(w, 'ok', '{}', 'moderator'), notRun('busy'));
		assert.ok(performance.now() - began < 100);
		const event = w.runner.call('onEvent', ['userDeleted', '{}'], 'system', { kind: 'event' });
		const timer = w.runner.call('onTimer', ['tick'], 'system', { kind: 'timer' });
		assert.deepStrictEqual((await Promise.all(busy)).map(reply => reply.ok), [true, true, true]);
		assert.deepStrictEqual([(await event).ok, (await timer).ok], [true, true]);
		assert.deepStrictEqual(sent(w, 'call').filter(frame => frame.fn !== 'init').map(frame => frame.fn),
			['handleRequest', 'handleRequest', 'handleRequest', 'onEvent', 'onTimer']);
	});

	test('a plugin that takes 2 seconds to be prepared answers the request that came at once', async () => {
		const w = world({ prepareMs: 2000, times: {} });
		assert.strictEqual((await request(w, 'ok')).ok, true);
	}, 30_000);

	test('one that takes 6 seconds is `preparing` after 5; an event waits on', async () => {
		const w = world({ prepareMs: 6000, times: {} });
		const event = w.runner.call('onEvent', ['userDeleted', '{}'], 'system', { kind: 'event' });
		const began = performance.now();
		await assert.rejects(request(w, 'ok'), notRun('preparing'));
		const took = performance.now() - began;
		assert.ok(took >= 4900 && took < 5800, `${took}`);
		assert.strictEqual((await event).ok, true);
	}, 30_000);

	test('one call in an instance at a time; a trapped one is dropped before the next is made, and counts for nothing', async () => {
		const w = world();
		await w.runner.start();
		assert.strictEqual(trapped(await request(w, 'trap')), true);
		await vi.waitFor(() => assert.strictEqual(sent(w, 'create').length, 4), WAIT);
		const frames = w.fake.received();
		const dropped = sent(w, 'drop')[0];
		assert.ok(frames.findIndex(frame => frame.t === 'drop') < frames.findLastIndex(frame => frame.t === 'create'));
		// And a `ping` right after `drop`
		assert.strictEqual(frames[frames.findIndex(frame => frame.t === 'drop') + 1].t, 'ping');
		assert.ok(sent(w, 'create').slice(0, 3).some(frame => frame.inst === dropped.inst));
		assert.strictEqual((await request(w, 'ok')).ok, true);
		assert.deepStrictEqual([w.failures, w.fake.starts().length], [[], 1]);
	});

	test('an instance that has served its calls is replaced', async () => {
		const w = world({ times: { recycleAfterCalls: 2 } });
		await w.runner.start();
		for (let i = 0; i < 7; i++) assert.strictEqual((await request(w, 'ok')).ok, true);
		await vi.waitFor(() => assert.ok(sent(w, 'drop').length >= 2), WAIT);
		const used = new Map<unknown, number>();
		for (const call of sent(w, 'call').filter(frame => frame.fn === 'handleRequest')) used.set(call.inst, (used.get(call.inst) ?? 0) + 1);
		assert.ok([...used.values()].every(count => count <= 2), JSON.stringify([...used]));
	});

	test.each([['create', 'never'], ['init', 'never'], ['call', 'hang']])('%s without an answer ends at the limit of its time with `drop`', async (which, mode) => {
		const elapsedMs = { create: 300, init: 300, call: 300 };
		const w = world({ scenario: which === 'call' ? {} : { [which]: mode }, times: { elapsedMs, failures: 1 } });
		if (which === 'call') {
			const reply = await request(w, 'hang');
			assert.deepStrictEqual(reply, { ok: false, trap: true, error: 'call timed out after 300ms' });
		} else {
			await assert.rejects(request(w, 'ok'), notRun('unavailable', which === 'create' ? /an instance was not made within 300ms/ : /call timed out after 300ms/));
		}
		// NOTE: where the pool is not made yet, the process is ended with it, and may not read the `drop` before
		if (which === 'call') await vi.waitFor(() => assert.ok(sent(w, 'drop').length >= 1), WAIT);
	}, 30_000);

	test('a process that leaves `create` unanswered twice in a row is ended and started again', async () => {
		const elapsedMs = { create: 300, init: 5_000, call: 5_000 };
		const w = world({ scenario: { createsAnswered: 3 }, times: { elapsedMs, failures: 10, failuresWithoutSuccess: 10, recycleAfterCalls: 1 } });
		await w.runner.start();
		// The instance that served its one call is replaced: that `create` and the next are not answered
		assert.strictEqual((await request(w, 'ok')).ok, true);
		await vi.waitFor(() => assert.strictEqual(sent(w, 'create').length, 3 + 2 + 3), WAIT);
		assert.strictEqual(w.fake.starts().length, 2);
		assert.ok(w.troubles.some(reason => /did not answer `create` 2 times/.test(reason ?? '')), w.troubles.join('\n'));
	}, 30_000);

	test('a waiting call whose plugin is stopped as it gets its place is revoked, not sent', async () => {
		const w = world();
		const rejected = assert.rejects(w.runner.call('onTimer', ['tick'], 'system', { kind: 'timer' }), notRun('revoked'));
		// Who waits for the start goes on before who was given a place by it
		await w.runner.start();
		w.runner.stop();
		await rejected;
		assert.deepStrictEqual(sent(w, 'call').filter(frame => frame.fn === 'onTimer'), []);
	});

	test('a late answer of a dropped call is discarded, and too many of them end the process', async () => {
		const w = world({ times: { staleFramesPerSecond: 10, failures: 1 } });
		await w.runner.start();
		assert.deepStrictEqual(await request(w, 'late:5'), { ok: true, value: 'first' });
		assert.strictEqual((await request(w, 'ok')).ok, true);
		await request(w, 'late:50');
		await vi.waitFor(() => assert.match(w.failures.at(-1) ?? '', /more frames about calls that are over/), WAIT);
	});

	test('`stale` and `refused` mean the code did not start: the instance stays, nothing is counted or sent again', async () => {
		const w = world({ times: { failures: 1 } });
		await w.runner.start();
		await assert.rejects(request(w, 'stale'), notRun('host', /before its permit ended/));
		await assert.rejects(request(w, 'refused'), notRun('host', /refused the call: no such instance/));
		assert.ok(w.warned.includes('the plugin process refused a call: no such instance'), w.warned.join('\n'));
		// A `stale` one is sent three times, each under a permit of its own
		assert.deepStrictEqual([sent(w, 'drop'), sent(w, 'call').filter(frame => frame.fn === 'handleRequest').length, w.failures], [[], 4, []]);
		assert.strictEqual((await request(w, 'ok')).ok, true);
	});

	test('a failure that the plugin declared comes back as it gave it', async () => {
		assert.deepStrictEqual(await request(world(), 'declared'), { ok: false, trap: false, error: { tag: 'declared', val: 'GONE' } });
	});

	test('log lines are cut as the other runner cuts them, and the lines that were dropped are said', async () => {
		const w = world();
		await request(w, 'log');
		assert.deepStrictEqual(w.logs.map(([level, message, attributes]) => [level, message.length, attributes]),
			[['warn', 2000, undefined], ['info', 1, '{}'], ['warn', '2 more lines of this call were not logged'.length, undefined]]);
	});
});

describe('plugin process: what the host is asked and told', () => {
	test('a host call is made with the context of the record of the call, `null` and `u64` decoded; one of another instance is not made', async () => {
		const w = world({ scenario: { init: 'host' } });
		await w.runner.start();
		assert.deepStrictEqual(w.hostCalls.map(([context]) => context), ['system', 'system', 'system']);
		w.hostCalls.length = 0;
		await request(w, 'echo:kv.set', JSON.stringify(['k', 'v', { $u64: '18446744073709551615' }, false]));
		await request(w, 'echo:events.publish', JSON.stringify(['c', 'e', '{}', null]));
		assert.deepStrictEqual(w.hostCalls, [['alice', 'kv.set', ['k', 'v', 18446744073709551615n, false]], ['alice', 'events.publish', ['c', 'e', '{}', undefined]]]);
		w.hostCalls.length = 0;
		assert.strictEqual((await request(w, 'wrong-inst')).ok, true);
		assert.deepStrictEqual(w.hostCalls, []);
	});

	test('a failure of the host is told the plugin as the other runner tells it', async () => {
		const w = world();
		w.answers.set('config.get', async () => { throw new PluginHostError('refused: too much'); });
		w.answers.set('config.isSet', async () => { throw new Error('the database is at /srv/db'); });
		const reply = async (method: string, args = '[]') => JSON.parse((await request(w, `echo:${method}`, args) as { value: string }).value) as { ok: boolean; value: unknown };
		assert.deepStrictEqual(await reply('config.get').then(({ ok, value }) => [ok, value]), [false, 'refused: too much']);
		assert.deepStrictEqual(await reply('config.isSet', '["a"]').then(({ ok, value }) => [ok, value]), [false, 'the host could not do this']);
		assert.ok(w.warned.includes('host failure config.isSet'));
	});

	test('what is sent has no half of an emoji, and an answer larger than a frame is replaced', async () => {
		const w = world();
		await request(w, 'ok', `"a\ud83d"`);
		assert.strictEqual((sent(w, 'call').at(-1)!.args as string[])[2], '"a\ufffd"');
		w.answers.set('config.get', async () => `\ud83d${'x'.repeat(8)}\udc00`);
		await request(w, 'echo:config.get', '[]');
		assert.strictEqual(sent(w, 'hostReply').at(-1)!.value, `\ufffd${'x'.repeat(8)}\ufffd`);
		w.answers.set('config.get', async () => 'x'.repeat(4 * 1024 * 1024));
		await request(w, 'echo:config.get', '[]');
		assert.deepStrictEqual([sent(w, 'hostReply').at(-1)!.ok, sent(w, 'hostReply').at(-1)!.value], [false, 'the answer of the host is too large']);
		await assert.rejects(request(w, 'ok', 'x'.repeat(4 * 1024 * 1024)), notRun('host', /too large to be sent/));
		assert.strictEqual((await request(w, 'ok')).ok, true);
		assert.strictEqual(w.fake.starts().length, 1);
	});

	test('more host calls in one request than the limit end it as a trap', async () => {
		const w = world({ times: { hostCallsPerRequest: 3 } });
		assert.strictEqual(trapped(await request(w, 'calls:4')), true);
		assert.strictEqual(w.hostCalls.length, 3);
		assert.strictEqual((await request(w, 'calls:3')).ok, true);
	});
});

describe('plugin process: a process that breaks a rule is ended', () => {
	test.each([
		['a frame over the limit', 'large', /a frame of 5242880 bytes, over the limit/],
		['a body that is not JSON', 'json', /a frame that cannot be read/],
		['a kind that is not known', 'unknown', /a frame of an unknown kind/],
		['`ok` with `trap`', 'disagree', /disagree/],
		['`why: trap` without `trap`', 'why', /disagree/],
		['a number that was not handed out', 'number', /was not handed out/],
		['a `$u64` out of its range', 'u64', /a `\$u64` that is not one/],
		['a frame nested too deep', 'deep', /nested deeper than 32/],
		['too many values', 'many', /more than 270000 values/],
		['a second `ready`', 'ready', /a second `ready`/],
	])('%s', async (_, frame, reason) => {
		const w = world({ times: { failures: 1, pingEveryMs: 60_000 } });
		await w.runner.start();
		assert.strictEqual(trapped(await request(w, `frame:${frame}`)), true);
		assert.match(w.failures.at(-1)!, reason);
		await gone(w);
	}, 30_000);

	test('more waiting to be taken than the limit: it asks and does not read the answers', async () => {
		const w = world({ times: { failures: 1, pingEveryMs: 60_000, threadUsPerSecond: 1e12 } });
		w.answers.set('config.get', async () => 'x'.repeat(3 * 1024 * 1024));
		assert.strictEqual(trapped(await request(w, 'deaf:20')), true);
		assert.match(w.failures.at(-1)!, /does not take what is sent to it/);
		await gone(w);
	}, 30_000);

	test('a process that goes on after its channel is closed is ended too: it is killed', async () => {
		const w = world({ scenario: { stubborn: true } });
		await w.runner.start();
		await w.runner.close();
		await gone(w);
	});

	test('more host calls waiting for an answer than the limit', async () => {
		const w = world({ times: { failures: 1 } });
		w.answers.set('config.get', async () => await new Promise(() => {}));
		assert.strictEqual(trapped(await request(w, 'burst:40')), true);
		assert.match(w.failures.at(-1)!, /more calls to the host at once/);
	});

	test('more lines of log in one request than the executor lets through end the process; as many do not', async () => {
		const w = world({ times: { failures: 1 } });
		assert.strictEqual((await request(w, 'logs:50')).ok, true);
		assert.deepStrictEqual([w.logs.length, w.failures], [50, []]);
		assert.strictEqual(trapped(await request(w, 'logs:51')), true);
		assert.match(w.failures.at(-1)!, /more lines of log in one request than allowed/);
		assert.strictEqual(w.logs.length, 100);
		await gone(w);
	});

	test('no `ready` in time', async () => {
		const w = world({ scenario: { ready: 'never' }, times: { readyMs: 300, failures: 1 } });
		await assert.rejects(request(w, 'ok'), notRun('unavailable', /did not say `ready` within 300ms/));
		await gone(w);
	});

	test('no answer to `ping`', async () => {
		const w = world({ scenario: { ping: 'never' }, times: { pingEveryMs: 50, pingTimeoutMs: 200, failures: 1 } });
		await w.runner.start();
		await vi.waitFor(() => assert.match(w.failures.at(-1) ?? '', /did not answer for 200ms/), WAIT);
		await gone(w);
	});
});

describe('plugin process: how much of the server a process may take in a second', () => {
	const gaveUp = async (w: World, reason: RegExp) => {
		await vi.waitFor(() => assert.match(w.failures.at(-1) ?? '', reason), WAIT);
		await gone(w);
	};

	test('more standard error than allowed ends the process; a little does not', async () => {
		const w = world({ times: { failures: 1, stderrBytesPerSecond: 10_000 } });
		await w.runner.start();
		void request(w, 'chatter:5000').catch(() => {});
		await sleep(200);
		assert.deepStrictEqual(w.failures, []);
		void request(w, 'chatter:20000').catch(() => {});
		await gaveUp(w, /more standard error in a second/);
	}, 30_000);

	test('a frame that arrives in more pieces than allowed ends the process', async () => {
		const w = world({ times: { failures: 1, fragmentsPerSecond: 30, pingEveryMs: 60_000 } });
		await w.runner.start();
		assert.strictEqual(trapped(await request(w, 'drip')), true);
		await gaveUp(w, /more pieces of unfinished frames/);
	}, 30_000);
});

describe('plugin process: one that takes more of the server than its share is made to wait, not ended', () => {
	/** A tenth of a second of the thread in a second, and nothing has a price but what a test gives one */
	const FREE: Partial<SupervisorTimes> = { threadUsPerSecond: 100_000, frameUs: 0, lightCallUs: 0, callUs: 0, heavyCallUs: 0, itemUs: 0, foundUserUs: 0, packedUserUs: 0, kiBUs: 0 };
	const rests = (w: World) => w.warned.filter(message => /read more slowly/.test(message)).length;
	test('calls over the share are answered later, all of them, in the order they came; nothing is counted and it is said once', async () => {
		// No ping meanwhile: nothing new is written by the process, so what was held has to be taken up by the rest's end
		const w = world({ times: { ...FREE, lightCallUs: 10_000, failures: 1, pingEveryMs: 60_000 } });
		await w.runner.start();
		const began = performance.now();
		assert.strictEqual((await request(w, 'ordered:16')).ok, true);
		// Ten calls are in the tenth of a second that was saved; six more take a tenth of a second each
		assert.ok(performance.now() - began >= 500, `${performance.now() - began}`);
		assert.deepStrictEqual(w.hostCalls.map(([, , args]) => Number(args[0])), Array.from({ length: 16 }, (_, i) => i));
		assert.deepStrictEqual([w.failures, w.fake.starts().length, rests(w)], [[], 1, 1]);
	}, 30_000);

	const list = (length: number) => Array.from({ length }, (_, i) => `m${i}`);
	const jsonOf = (values: number) => JSON.stringify(Array(values).fill(0));
	test.each<[string, Partial<SupervisorTimes>, (w: World) => Promise<PluginReply>]>([
		['a frame', { frameUs: 40_000 }, w => request(w, 'calls:3')],
		['a line of log', { callUs: 40_000 }, w => request(w, 'logs:4')],
		['a call that reads the settings', { lightCallUs: 40_000 }, w => request(w, 'calls:4')],
		['any other call', { callUs: 200_000 }, w => request(w, 'echo:kv.get', '["k"]')],
		['a call that asks the database or sends an event', { heavyCallUs: 200_000 }, w => request(w, 'echo:events.publish', '["c","e","{}",null]')],
		['a request to the outside, as two of those', { heavyCallUs: 100_000 }, w => request(w, 'echo:httpOut.send', '["GET","u",[],null]')],
		['each item of a list that is asked about', { itemUs: 200 }, w => request(w, 'echo:kv.delete', JSON.stringify([list(1_000)]))],
		['each item of a list that is answered', { itemUs: 100 }, w => { w.answers.set('index.range', async () => list(2_000)); return request(w, 'echo:index.range', JSON.stringify(['i', { tag: 'unbounded' }, { tag: 'unbounded' }, false, 0, null])); }],
		['what was received, by its length', { kiBUs: 1_000 }, w => request(w, 'ok', 'x'.repeat(300_000))],
		['what is answered, by its length', { kiBUs: 1_000 }, w => { w.answers.set('config.get', async () => 'x'.repeat(300_000)); return request(w, 'calls:2'); }],
		['each value of the JSON an event carries', { itemUs: 200 }, w => request(w, 'echo:events.publish', JSON.stringify(['c', 'e', jsonOf(1_000), null]))],
		['each value of the JSON of a message for one user', { itemUs: 200 }, w => request(w, 'echo:events.publishTo', JSON.stringify(['u', 'c', 'e', jsonOf(1_000), null]))],
		['each value of the JSON of an event for one user', { itemUs: 200 }, w => request(w, 'echo:events.sendToUser', JSON.stringify(['u', 't', jsonOf(1_000)]))],
		['each value of the JSON of the moderation log', { itemUs: 200 }, w => request(w, 'echo:moderation.log', JSON.stringify(['m', null, jsonOf(1_000)]))],
		['each value of the JSON a request answers', { itemUs: 200 }, w => request(w, 'ok', jsonOf(1_000))],
		['each value of the JSON of the attributes of a log line', { itemUs: 200 }, w => request(w, 'log-values:1000')],
		['each user an answer of `visibleToCaller` has', { foundUserUs: 200 }, w => { w.answers.set('users.visibleToCaller', async () => list(1_000)); return request(w, 'echo:users.visibleToCaller', '[[],false]'); }],
		['each user an answer of `getLite` has', { packedUserUs: 200 }, w => { w.answers.set('users.getLite', async () => list(1_000)); return request(w, 'echo:users.getLite', '[[]]'); }],
		['an answer too large to be sent, as the largest frame', { kiBUs: 100 }, w => { w.answers.set('config.get', async () => 'x'.repeat(5 * 1024 * 1024)); return request(w, 'calls:2'); }],
	])('%s is paid for', async (_, price, use) => {
		const w = world({ times: { ...FREE, ...price, failures: 1 } });
		await w.runner.start();
		assert.strictEqual((await use(w)).ok, true);
		assert.deepStrictEqual([w.failures, rests(w)], [[], 1]);
	}, 30_000);

	test('a rest that is over by the time it is looked at a second time still ends: the process is read again', async () => {
		const w = world({ times: { ...FREE, failures: 1, elapsedMs: { create: 60_000, init: 10_000, call: 2_000 } } });
		await w.runner.start();
		const owned = (w.runner as unknown as { session: { wallet: Wallet } }).session.wallet;
		// What a timer that fires a little early finds: a millisecond still owed, and a moment later nothing
		const owed = [5, 1];
		vi.spyOn(owned, 'owedMs').mockImplementation(() => owed.shift() ?? 0);
		assert.strictEqual((await request(w, 'calls:2')).ok, true);
		assert.deepStrictEqual([w.hostCalls.length, w.failures], [2, []]);
	}, 30_000);

	test('what was already read waits too: nothing of it is handled while the process rests', async () => {
		const w = world({ times: { ...FREE, lightCallUs: 1_000_000_000 } });
		await w.runner.start();
		// Sixteen calls in one write: the first owes everything
		const reply = request(w, 'ordered:16');
		await vi.waitFor(() => assert.strictEqual(rests(w), 1), WAIT);
		await sleep(200);
		assert.strictEqual(w.hostCalls.length, 1);
		w.runner.stop();
		assert.strictEqual(trapped(await reply), true);
	});

	test('what it writes while it rests is not taken from it: it waits where it writes', async () => {
		const w = world({ times: { ...FREE, frameUs: 10_000 } });
		await w.runner.start();
		// 12 MiB of frames
		const reply = request(w, 'pump:200');
		await vi.waitFor(() => assert.strictEqual(rests(w), 1), WAIT);
		await sleep(1_000);
		assert.strictEqual(w.fake.pumped(), false);
		w.runner.stop();
		assert.strictEqual(trapped(await reply), true);
	});

	test('a frame that takes longer to open than it was estimated is paid by the time it took', async () => {
		// Nothing has a price: only the time of the frame of many keys is left to owe
		const w = world({ times: { ...FREE, threadUsPerSecond: 50_000, failures: 1 } });
		await w.runner.start();
		assert.strictEqual((await request(w, 'keys')).ok, true);
		await vi.waitFor(() => assert.strictEqual(rests(w), 1), WAIT);
		assert.deepStrictEqual(w.failures, []);
	}, 30_000);

	test('a time in which it is not read from is not time of `init` or of `create`', async () => {
		// Each `init` asks the host once, and each question owes several times the limit of `init`
		const w = world({ scenario: { init: 'host' }, times: { ...FREE, lightCallUs: 160_000, failures: 1, failuresWithoutSuccess: 1, elapsedMs: { create: 400, init: 400, call: 30_000 } } });
		await w.runner.start();
		assert.deepStrictEqual([w.failures, w.troubles.filter(Boolean), w.fake.starts().length], [[], [], 1]);
		// And an instance made while the process is made to wait
		const hidden = w.runner as unknown as { session: { instances: Set<unknown> }; spend: (session: unknown, us: number) => void; replace: (session: unknown) => void };
		hidden.spend(hidden.session, 100_000);
		hidden.replace(hidden.session);
		await vi.waitFor(() => assert.strictEqual(hidden.session.instances.size, 4), WAIT);
		assert.deepStrictEqual([w.failures, w.troubles.filter(Boolean)], [[], []]);
	}, 30_000);

	test('what an event carries is paid for twice: it is received, and the server sends it on', async () => {
		const w = world({ times: { ...FREE, kiBUs: 1_000, failures: 1 } });
		await w.runner.start();
		const began = performance.now();
		assert.strictEqual((await request(w, 'echo:events.publish', JSON.stringify(['c', 'e', 'x'.repeat(300 * 1024), null]))).ok, true);
		// 0.6s of the thread with 0.1s saved and 0.1s coming back in a second: 5s. Only received, it would be 2s
		assert.ok(performance.now() - began >= 3_500, `${performance.now() - began}`);
	}, 30_000);

	test('a flood of well-formed frames does not end the process: it is read slowly, and the request ends at its time', async () => {
		const w = world({ times: { ...FREE, frameUs: 1_000, failures: 1, elapsedMs: { create: 60_000, init: 10_000, call: 1_000 } } });
		await w.runner.start();
		const reply = await request(w, 'frame:flood');
		assert.match((reply as { error: string }).error, /timed out/);
		assert.deepStrictEqual([w.failures, w.fake.starts().length, rests(w)], [[], 1, 1]);
	}, 30_000);

	test('a rest longer than the time a ping may take is not taken as silence', async () => {
		const w = world({ times: { ...FREE, lightCallUs: 100_000, failures: 1, pingEveryMs: 50, pingTimeoutMs: 200 } });
		await w.runner.start();
		const began = performance.now();
		assert.strictEqual((await request(w, 'calls:3')).ok, true);
		assert.ok(performance.now() - began >= 1_500, `${performance.now() - began}`);
		await sleep(400);
		assert.deepStrictEqual([w.failures, w.troubles.filter(reason => reason !== null)], [[], []]);
	}, 30_000);

	test('the time it was not read is not time in which it did not answer a ping', async () => {
		// The answer to the ping comes 1.5s later, a rest of 1s lies between, and 0.9s are allowed
		const w = world({ scenario: { pingDelayMs: 1_500 }, times: { ...FREE, lightCallUs: 100_000, failures: 1, pingEveryMs: 200, pingTimeoutMs: 900 } });
		await w.runner.start();
		await vi.waitFor(() => assert.strictEqual(sent(w, 'ping').length, 1), WAIT);
		assert.strictEqual((await request(w, 'calls:2')).ok, true);
		await sleep(700);
		assert.deepStrictEqual([w.failures, w.troubles.filter(reason => reason !== null)], [[], []]);
	});

	test.each(['stop', 'close'] as const)('`%s` in a rest ends at once and leaves no timer', async how => {
		const w = world({ times: { ...FREE, lightCallUs: 1_000_000_000 } });
		await w.runner.start();
		const set = vi.spyOn(globalThis, 'setTimeout');
		const cleared = vi.spyOn(globalThis, 'clearTimeout');
		const reply = request(w, 'calls:2');
		await vi.waitFor(() => assert.strictEqual(rests(w), 1), WAIT);
		const began = performance.now();
		if (how === 'stop') w.runner.stop();
		else await w.runner.close();
		assert.strictEqual(trapped(await reply), true);
		await gone(w);
		assert.ok(performance.now() - began < 2_000, `${performance.now() - began}`);
		// The timer of the rest, which would otherwise run for hours
		const rest = set.mock.calls.findIndex(([, ms]) => (ms ?? 0) > 1_000_000);
		assert.ok(rest >= 0);
		assert.ok(cleared.mock.calls.some(([timer]) => timer === set.mock.results[rest].value));
	}, 30_000);

	test('a request over its time while the process is made to wait fails alone', async () => {
		const w = world({ times: { ...FREE, lightCallUs: 150_000, failures: 1, elapsedMs: { create: 60_000, init: 10_000, call: 800 } } });
		await w.runner.start();
		const reply = await request(w, 'calls:4');
		assert.match((reply as { error: string }).error, /timed out/);
		// What it owes is paid off; then the same process answers
		await sleep(3_000);
		assert.strictEqual((await request(w, 'ok')).ok, true);
		assert.deepStrictEqual([w.failures, w.fake.starts().length], [[], 1]);
	}, 30_000);

	test('no more than one second of its share is saved while it asks nothing', () => {
		const owned = wallet(1_000, 0);
		owned.spend(1_500, 100_000);
		assert.deepStrictEqual([100_000, 100_250, 100_500, 100_600].map(now => owned.owedMs(now)), [500, 250, 0, 0]);
	});
});

describe('plugin process: failures and starting again', () => {
	test('a replacement that fails when no instance is left is one failure, not two', async () => {
		const w = world({ scenario: { createsMade: 3 }, times: { failures: 2, failuresWithoutSuccess: 100 } });
		await w.runner.start();
		const together = [1, 2, 3].map(() => request(w, 'trap-together:3'));
		assert.deepStrictEqual((await Promise.all(together)).map(trapped), [true, true, true]);
		// One failure of two: it is started again, and answers
		await vi.waitFor(() => assert.strictEqual(w.fake.starts().length, 2), WAIT);
		assert.strictEqual((await request(w, 'ok')).ok, true);
		assert.deepStrictEqual(w.failures, []);
	}, 30_000);

	test('after 100, 400 and 1,600ms of pause, and the third failure within a minute gives up', async () => {
		const w = world({ scenario: { init: 'fail' }, times: { backoffMs: [100, 400, 1600] } });
		const began = performance.now();
		const call = request(w, 'ok');
		await assert.rejects(w.runner.start(), /init failed: no config/);
		await assert.rejects(call, notRun('unavailable', /init failed/));
		const took = performance.now() - began;
		assert.ok(took >= 500 && took < 15_000, `${took}`);
		assert.deepStrictEqual([w.fake.starts().length, w.failures.length, w.failures[0]], [3, 1, 'init failed: no config']);
		// The reason was listed from the first failure on, before it was given up
		assert.strictEqual(w.troubles[0], 'init failed: no config');
		await assert.rejects(request(w, 'ok'), notRun('unavailable'));
		await gone(w);
		await sleep(200);
		assert.strictEqual(w.fake.starts().length, 3);
		w.fake.set({});
		w.runner.reset();
		assert.strictEqual(w.failures.at(-1), null);
		assert.strictEqual((await request(w, 'ok')).ok, true);
	}, 30_000);

	test('requests are not refused while it is started again', async () => {
		const w = world({ scenario: { init: 'fail' }, times: { backoffMs: [300, 300, 300] } });
		await assert.rejects(w.runner.start());
		w.fake.set({});
		assert.strictEqual((await request(w, 'ok')).ok, true);
		assert.deepStrictEqual([w.failures, w.troubles.at(-1)], [[], null]);
	});

	test('five failures without an answered call give up however far apart; an answered call starts the count over', async () => {
		const w = world({ times: { failureWindowMs: 1, backoffMs: [10] } });
		for (let i = 0; i < 4; i++) {
			assert.strictEqual(trapped(await request(w, 'die')), true);
			await sleep(5);
		}
		assert.deepStrictEqual(w.failures, []);
		assert.strictEqual((await request(w, 'ok')).ok, true);
		for (let i = 0; i < 4; i++) await request(w, 'die');
		assert.deepStrictEqual(w.failures, []);
		await request(w, 'die');
		await vi.waitFor(() => assert.strictEqual(w.failures.length, 1), WAIT);
	}, 30_000);

	test('a process that ends after a call was sent ends the call as a trap, whatever the status, and it is not sent again', async () => {
		const w = world();
		await w.runner.start();
		for (const status of [0, 3]) {
			const reply = await request(w, `die:${status}`);
			assert.ok(trapped(reply));
			assert.match((reply as { error: string }).error, new RegExp(`ended with status ${status}`));
		}
		await request(w, 'ok');
		assert.strictEqual(sent(w, 'call').filter(frame => (frame.args as unknown[])[0]?.toString().startsWith('die')).length, 2);
		assert.strictEqual(w.troubles.filter(reason => reason !== null).length, 2);
	});

	test('the standard error is read to its end, and the reason is its last part', async () => {
		const w = world({ times: { failures: 1 } });
		await w.runner.start();
		await request(w, 'stderr');
		await vi.waitFor(() => assert.strictEqual(w.failures.length, 1), WAIT);
		assert.match(w.failures[0]!, /the last words$/);
		assert.ok(w.failures[0]!.length < 9000);
	});

	test.each<[string, Scenario]>([
		['killed by another before `ready`', { ready: 'sigkill' }],
		['refused an instance', { create: 'refused' }],
		['short of memory for an instance', { create: 'memory' }],
		['of another compatibility than the code', { ready: 'other-compatibility' }],
	])('%s is not counted, and started again after the long pause', async (_, scenario) => {
		const w = world({ scenario, times: { failures: 1, failuresWithoutSuccess: 1, environmentPauseMs: 100 } });
		await assert.rejects(w.runner.start());
		await vi.waitFor(() => assert.ok(w.fake.starts().length >= 3), WAIT);
		assert.deepStrictEqual(w.failures, []);
		assert.ok(w.troubles.some(reason => reason !== null));
		w.fake.set({});
		assert.strictEqual((await request(w, 'ok')).ok, true);
	}, 30_000);

	test('a kill by another after it ran is not counted either', async () => {
		const w = world({ times: { failures: 1 } });
		await w.runner.start();
		assert.ok(trapped(await request(w, 'sigkill')));
		assert.strictEqual((await request(w, 'ok')).ok, true);
		assert.deepStrictEqual(w.failures, []);
	});

	test.each<[string, Scenario, RegExp]>([
		['ends with status 0', { ready: 'exit0' }, /ended with status 0/],
		['makes no instance', { create: 'failed' }, /no instance could be made: the component trapped/],
	])('a process that %s is counted', async (_, scenario, reason) => {
		const w = world({ scenario, times: { failures: 2 } });
		await assert.rejects(request(w, 'ok'), notRun('unavailable', reason));
		assert.strictEqual(w.fake.starts().length, 2);
	});

	test('a component that asks for what the host does not give is given up at once', async () => {
		const w = world({ scenario: { ready: 'refused-imports' } });
		await assert.rejects(request(w, 'ok'), notRun('unavailable', /cannot be instantiated with what the host provides: wasi:sockets\/tcp@0.2.10/));
		assert.strictEqual(w.fake.starts().length, 1);
	});

	test('an end with status 1 before `ready` is told to the cache once, and the code it gives back is run', async () => {
		const w = world({ scenario: { ready: 'exit1' }, serveFailed: () => null, prepare: () => null });
		w.fake.set({ ready: 'exit1' });
		const started = w.runner.start();
		await vi.waitFor(() => assert.strictEqual(w.fake.starts().length, 1), WAIT);
		w.fake.set({});
		await started;
		assert.deepStrictEqual(w.served.map(({ sha256, reason }) => [sha256, /the code cannot be used/.test(reason)]), [['a'.repeat(64), true]]);
		assert.deepStrictEqual([w.troubles.filter(reason => reason !== null), w.prepared()], [[], 1]);
	});

	test.each<[string, Preparation, number, boolean]>([
		['unusable for good', { ok: false, why: 'unusable', reason: 'no executor', final: true }, 1, true],
		['a component that `compile` refuses', { ok: false, why: 'unusable', reason: 'no export', counted: true }, 3, true],
		['another failure of the preparation', { ok: false, why: 'unusable', reason: 'no space on the disk' }, 4, false],
		['too little memory to compile', { ok: false, why: 'waitingForMemory', reason: 'less than 600 MiB' }, 4, false],
	])('%s: tried %i times, given up %s', async (_, preparation, tries, given) => {
		const w = world({ prepare: () => preparation, times: { environmentPauseMs: 50 } });
		await assert.rejects(w.runner.start());
		if (given) {
			await vi.waitFor(() => assert.strictEqual(w.failures.length, 1), WAIT);
			await sleep(150);
			assert.strictEqual(w.prepared(), tries);
		} else {
			await vi.waitFor(() => assert.ok(w.prepared() >= tries), WAIT);
			assert.deepStrictEqual(w.failures, []);
		}
	});

	test('a memory limit above 128 MiB is refused before anything is started', async () => {
		const w = world({ instanceMiB: 256 });
		await assert.rejects(request(w, 'ok'), notRun('unavailable', /an instance takes 32 to 128 MiB, not 256/));
		assert.deepStrictEqual([w.fake.starts(), w.files.map(file => file.fd)], [[], [-1]]);
	});

	test('a failure text that is cut does not end in half an emoji', async () => {
		const w = world({ scenario: { create: 'failed' }, times: { errorChars: 1000, failures: 1 } });
		w.fake.set({ create: 'failed', createError: 'x'.repeat(999) + '\ud83d\ude00' });
		await assert.rejects(request(w, 'ok'), notRun('unavailable'));
		assert.ok(w.failures[0]!.isWellFormed(), JSON.stringify(w.failures[0]!.slice(-20)));
	});

	test('a process that takes more data before any instance than is counted for it is said in one line', async () => {
		const w = world({ scenario: { vmDataKiB: 60 * 1024 + 1 } });
		await w.runner.start();
		assert.deepStrictEqual(w.warned, ['the plugin process takes 61441 KiB of data before any instance, more than the 60 MiB counted for it']);
		const under = world({ scenario: { vmDataKiB: 60 * 1024 } });
		await under.runner.start();
		assert.deepStrictEqual(under.warned, []);
	});

	test('the code that a running process uses is marked as used again and again, and not after `close`', async () => {
		let marked = 0;
		const w = world({ times: { markUsedMs: 30 }, markUsed: async () => { marked++; } });
		await w.runner.start();
		await vi.waitFor(() => assert.ok(marked >= 2), WAIT);
		await w.runner.close();
		const after = marked;
		await sleep(100);
		assert.strictEqual(marked, after);
	});

	test('a `ready` that comes before the code file is closed is not lost', async () => {
		const w = world({ closeAfterReady: true, times: { readyMs: 2_000, failures: 1 } });
		await w.runner.start();
		assert.deepStrictEqual([w.failures, w.troubles.filter(Boolean)], [[], []]);
	});

	test('a context of `init` that cannot be read is not the plugin\'s doing: tried again after a short pause, busy meanwhile', async () => {
		let down = false;
		const w = world({
			context: async () => { if (down) throw new Error('Connection terminated unexpectedly'); return 'system'; },
			times: { recycleAfterCalls: 1, environmentFirstPauseMs: 50, environmentPauseMs: 200, prepareWaitMs: 50 },
		});
		await w.runner.start();
		down = true;
		// Each of these calls ends an instance, so that none is left to answer the next one
		for (let i = 0; i < 3; i++) assert.strictEqual((await request(w, 'ok')).ok, true);
		await sleep(1_000);
		await assert.rejects(request(w, 'ok'), notRun('busy', /not ready/));
		assert.deepStrictEqual(w.failures, []);
		down = false;
		const began = performance.now();
		await vi.waitFor(async () => assert.strictEqual((await request(w, 'ok')).ok, true), WAIT);
		assert.ok(performance.now() - began < 3_000, `${performance.now() - began}`);
		assert.deepStrictEqual(w.failures, []);
	}, 30_000);

	test('the pause before such a try doubles up to its largest value', async () => {
		const asked: number[] = [];
		const w = world({ context: async () => { asked.push(performance.now()); throw new Error('no database'); }, times: { environmentFirstPauseMs: 200, environmentPauseMs: 800 } });
		void w.runner.start().catch(() => {});
		await vi.waitFor(() => assert.ok(asked.length >= 5), { timeout: 10_000, interval: 20 });
		const gaps = asked.slice(1, 5).map((at, i) => at - asked[i]);
		for (const [i, least] of [200, 400, 800, 800].entries()) assert.ok(gaps[i] >= least - 5 && gaps[i] < least + 400, `${gaps}`);
		assert.deepStrictEqual(w.failures, []);
	}, 30_000);

	test('a context of `init` that never comes is given up after its own limit, and counts for nothing', async () => {
		let asked = 0;
		const w = world({ context: async () => { asked++; return await new Promise<string>(() => {}); }, times: { contextMs: 100, environmentFirstPauseMs: 20 } });
		void w.runner.start().catch(() => {});
		await vi.waitFor(() => assert.ok(asked >= 4), { timeout: 10_000, interval: 20 });
		assert.deepStrictEqual(w.failures, []);
		assert.match(w.troubles.filter(Boolean).join('\n'), /could not be read/);
	}, 30_000);

	test('an `init` over the limit that includes the rests counts for nothing; one over its own limit does', async () => {
		const whole = world({ scenario: { init: 'never' }, times: { initWholeMs: 100, environmentFirstPauseMs: 20, environmentPauseMs: 20 } });
		void whole.runner.start().catch(() => {});
		await vi.waitFor(() => assert.ok(whole.fake.starts().length >= 7), WAIT);
		assert.deepStrictEqual(whole.failures, []);
		await whole.runner.close();
		const own = world({ scenario: { init: 'never' }, times: { elapsedMs: { create: 60_000, init: 100, call: 30_000 } } });
		void own.runner.start().catch(() => {});
		await vi.waitFor(() => assert.strictEqual(own.failures.length, 1), WAIT);
		assert.match(own.failures[0]!, /init/);
		assert.strictEqual(own.fake.starts().length, 3);
	}, 30_000);

	test('the timer of a replacement that was tried is not kept', async () => {
		const w = world({ scenario: { createsMade: 3, createError: 'Cannot allocate memory' }, times: { recycleAfterCalls: 1, environmentFirstPauseMs: 5, environmentPauseMs: 5 } });
		await w.runner.start();
		assert.strictEqual((await request(w, 'ok')).ok, true);
		await vi.waitFor(() => assert.ok(sent(w, 'create').length >= 15), WAIT);
		const { timers } = (w.runner as unknown as { session: { timers: Set<unknown> } }).session;
		assert.ok(timers.size <= 6, `${timers.size}`);
	}, 30_000);

	test('a host call whose arguments are of other types ends the process before the host is asked', async () => {
		const w = world({ times: { failures: 1 } });
		await w.runner.start();
		const range = ['i', { tag: 'inclusive', val: ['-inf', '+inf', 0, 1_000_000] }, { tag: 'unbounded' }, false, 0, null];
		assert.strictEqual(trapped(await request(w, 'echo:index.range', JSON.stringify(range))), true);
		assert.deepStrictEqual(w.hostCalls, []);
		assert.match(w.failures[0]!, /arguments of `index.range`/);
	});

	test('a listener that throws does not stop the server or the plugin', async () => {
		const w = world({ listenerThrows: true });
		assert.strictEqual((await request(w, 'ok')).ok, true);
		assert.ok(w.warned.some(message => message === 'a listener of the plugin process failed: a listener fails'));
	});
});

describe('plugin process: the stand-in of these tests', () => {
	test('ends itself when whoever started it is gone, even if it never notices that its channel is closed', async () => {
		const root = fs.mkdtempSync(join(tmpdir(), 'plugin-supervisor-'));
		roots.push(root);
		const fake = fakeServe(root, { stubborn: true });
		// A parent that starts it and ends at once
		const parent = spawn(process.execPath, ['-e', `require('node:child_process').spawn(${JSON.stringify(fake.path)}, [], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] }).unref(); setTimeout(() => process.exit(0), 500);`], { stdio: 'ignore' });
		await new Promise(done => parent.once('exit', done));
		const started = fake.starts().map(start => start.pid);
		try {
			assert.strictEqual(started.length, 1);
			await vi.waitFor(() => assert.strictEqual(alive(started[0]), false), { timeout: 5_000, interval: 100 });
		} finally {
			for (const pid of started) if (alive(pid)) process.kill(pid, 'SIGKILL');
		}
	}, 30_000);
});

describe('plugin process: stop and close', () => {
	test('`stop` ends at once: what waits is revoked, what runs ends as a trap, and the next call starts over', async () => {
		const w = world();
		await w.runner.start();
		const running = [1, 2, 3].map(() => request(w, 'hang'));
		const waiting = w.runner.call('onEvent', ['userDeleted', '{}'], 'system', { kind: 'event' });
		await vi.waitFor(() => assert.strictEqual(sent(w, 'call').filter(frame => frame.fn === 'handleRequest').length, 3), WAIT);
		const rejected = assert.rejects(waiting, notRun('revoked'));
		w.runner.stop();
		await rejected;
		assert.deepStrictEqual((await Promise.all(running)).map(trapped), [true, true, true]);
		await gone(w);
		assert.strictEqual((await request(w, 'ok')).ok, true);
		assert.strictEqual(w.fake.starts().length, 2);
	});

	test('after `close` a call is `unavailable`, what waited too, and no process is left', async () => {
		const w = world({ scenario: { readyDelayMs: 5000 } });
		const waiting = w.runner.call('onTimer', ['tick'], 'system', { kind: 'timer' });
		const rejected = assert.rejects(waiting, notRun('unavailable', /closing/));
		await vi.waitFor(() => assert.strictEqual(w.fake.starts().length, 1), WAIT);
		await w.runner.close();
		await rejected;
		await assert.rejects(request(w, 'ok'), notRun('unavailable'));
		await assert.rejects(w.runner.start(), /closing/);
		await gone(w);
	});

	test('closed while the context of `init` is read, `close` does not wait for the limit of the call', async () => {
		let asked = 0;
		let give!: () => void;
		const held = new Promise<void>(done => give = done);
		const w = world({ context: async () => { asked++; await held; return 'system'; } });
		const call = assert.rejects(request(w, 'ok'), notRun('unavailable'));
		await vi.waitFor(() => assert.strictEqual(asked, 1), WAIT);
		const closing = w.runner.close();
		give();
		const began = performance.now();
		await closing;
		await call;
		assert.ok(performance.now() - began < 2_000, `${performance.now() - began}`);
		await gone(w);
	});

	test.each<[string, Options, (w: World) => Promise<unknown>]>([
		['while the code is made', { prepareMs: 200 }, async () => await sleep(50)],
		['while the code is made and it is made after all', { prepareMs: 200, lateCode: true }, async () => await sleep(50)],
		['while `ready` is waited for', { scenario: { readyDelayMs: 2000 } }, async w => await vi.waitFor(() => assert.strictEqual(w.fake.starts().length, 1), WAIT)],
		['while the instances are made', { scenario: { init: 'never' } }, async w => await vi.waitFor(() => assert.ok(sent(w, 'call').length >= 1), WAIT)],
		['in the pause before it is started again', { scenario: { init: 'fail' }, times: { backoffMs: [300] } }, async w => await vi.waitFor(() => assert.ok(w.troubles.length >= 1), WAIT)],
	])('closed %s, nothing is started afterwards', async (_, options, until) => {
		const w = world(options);
		const call = assert.rejects(request(w, 'ok'), notRun('unavailable'));
		await until(w);
		await w.runner.close();
		await call;
		const started = w.fake.starts().length;
		await sleep(600);
		assert.strictEqual(w.fake.starts().length, started);
		assert.deepStrictEqual(w.files.filter(file => file.fd !== -1), []);
		await gone(w);
	});
});

describe('plugin process: the arguments of a host call', () => {
	const unbounded = { tag: 'unbounded' };
	const at = { tag: 'exclusive', val: -1.5 };
	const u64 = { $u64: '5' };
	/** As `plugin-sidecar/src/host.rs` writes them */
	const forms: [string, unknown[]][] = [
		['kv.get', ['k']], ['kv.set', ['k', 'v', u64, true]], ['kv.set', ['k', 'v', null, false]], ['kv.delete', [['a', 'b']]], ['kv.delete', [[]]], ['kv.expire', ['k', u64]],
		['index.add', ['i', 1.5, 'm']], ['index.remove', ['i', ['m']]], ['index.count', ['i', unbounded, at]], ['index.range', ['i', at, unbounded, true, 0, 4294967295]], ['index.range', ['i', unbounded, unbounded, false, 1, null]], ['index.removeRange', ['i', { tag: 'inclusive', val: 0 }, unbounded]],
		['events.sendToUser', ['u', 't', '{}']], ['events.publish', ['c', 't', '{}', 'u']], ['events.publish', ['c', 't', '{}', null]], ['events.publishTo', ['u', 'c', 't', '{}', null]],
		['users.exists', ['u']], ['users.visibleToCaller', [['u'], true]], ['users.getLite', [['u']]],
		['policies.getOfCaller', ['p']], ['config.get', []], ['config.isSet', ['a']], ['config.isEnabled', []],
		['userSettings.get', ['u']], ['moderation.log', ['m', null, '{}']], ['moderation.log', ['m', 'u', '{}']],
		['httpOut.send', ['GET', 'http://a/', [{ name: 'n', value: 'v' }], null]], ['httpOut.send', ['POST', 'http://a/', [], 'b']],
	];
	const limits = { arguments: 16, errorChars: 100, nameChars: 100 };
	const given = (method: string, args: unknown[]) => check(JSON.parse(`{"t":"host","inst":1,"id":1,"call":1,"method":${JSON.stringify(method)},"args":${JSON.stringify(args)}}`), 1, limits);

	test('each of the 22 methods takes the forms the executor writes', () => {
		assert.strictEqual(new Set(forms.map(([method]) => method)).size, 22);
		for (const [method, args] of forms) assert.strictEqual(given(method, args).ok, true, `${method} ${JSON.stringify(args)}`);
	});

	test.each<[string, unknown[]]>([
		['kv.other', []], ['constructor.name', []], ['kv.get', []], ['kv.get', ['k', 'k']], ['kv.get', [['k']]], ['kv.set', ['k', 'v', 5, true]], ['kv.set', ['k', 'v', null, null]],
		['kv.delete', ['k']], ['kv.delete', [[1]]], ['kv.delete', [[null]]], ['kv.expire', ['k', null]],
		['index.add', ['i', '1', 'm']], ['index.count', ['i', unbounded, { tag: 'inclusive' }]], ['index.count', ['i', unbounded, { tag: 'between', val: 1 }]],
		['index.range', ['i', { tag: 'inclusive', val: ['-inf'] }, unbounded, false, 0, null]], ['index.range', ['i', unbounded, unbounded, false, -1, null]], ['index.range', ['i', unbounded, unbounded, false, 0, 4294967296]], ['index.range', ['i', unbounded, unbounded, false, 0, 1.5]], ['index.range', ['i', unbounded, unbounded, false, 0]],
		['events.sendToUser', [['u', 'v'], 't', '{}']], ['users.visibleToCaller', [['u'], 1]], ['users.getLite', ['u']],
		['httpOut.send', ['GET', 'u', [{ name: 'n' }], null]], ['httpOut.send', ['GET', 'u', ['n'], null]], ['moderation.log', ['m', 1, '{}']],
	])('`%s` with %j is not one', (method, args) => {
		assert.strictEqual(given(method, args).ok, false);
	});

	test('a number that is not finite is not one', () => {
		const frame = JSON.parse('{"t":"host","inst":1,"id":1,"call":1,"method":"index.add","args":["i",1e999,"m"]}');
		assert.strictEqual(check(frame, 1, limits).ok, false);
	});
});

describe('plugin process: a refusal that came after the work', () => {
	test('a refused `index.range` is paid like the largest answer, so that it cannot be repeated without rest', async () => {
		const w = world({ times: { threadUsPerSecond: 10_000 } });
		w.answers.set('index.range', async () => { throw new PluginHostError('more than 10000 members', { items: 10_000, bytes: 1024 * 1024 }); });
		await w.runner.start();
		await request(w, 'echo:index.range', JSON.stringify(['k', { tag: 'unbounded' }, { tag: 'unbounded' }, false, 0, null]));
		assert.ok(w.warned.includes('the plugin takes more of the server than its share: its process is read more slowly'), w.warned.join('; '));
	}, 30_000);
});

describe('plugin process: a permit for every start of code', () => {
	const under = (w: World, permit: Permit, name = 'ok', kind: 'user' | 'event' = 'user') => kind === 'user'
		? w.runner.call('handleRequest', [name, 'alice', '{}'], 'alice', { kind, permit })
		: w.runner.call('onEvent', ['userDeleted', '{}'], 'system', { kind, permit });
	const deadlines = (w: World, t: string) => sent(w, t).map(frame => BigInt((frame.deadline as { $u64: string }).$u64));

	test('no `create` and no `call` can start code after its permit ends', async () => {
		let ends = 0n;
		const w = world({ readPermit: async () => { const permit = permitFor(1_000); ends = permit.endsAt > ends ? permit.endsAt : ends; return permit; } });
		assert.strictEqual((await request(w, 'ok')).ok, true);
		const sentDeadlines = [...deadlines(w, 'create'), ...deadlines(w, 'call')];
		assert.ok(sentDeadlines.length >= 7);
		assert.ok(sentDeadlines.every(deadline => deadline <= ends), `${sentDeadlines} ${ends}`);
	});

	test('without an approval nothing is created, and nothing is counted', async () => {
		let approved = false;
		const w = world({ readPermit: async () => approved ? permitFor(1_000) : null });
		await assert.rejects(request(w, 'ok'), notRun('revoked'));
		await gone(w);
		assert.deepStrictEqual([sent(w, 'create').length, w.failures.filter(Boolean), w.troubles.filter(Boolean)], [0, [], []]);
		approved = true;
		assert.strictEqual((await request(w, 'ok')).ok, true);
	});

	test('a `create` that finds the permit ended is sent again at once: usable within a second, in the same process', async () => {
		const w = world({ scenario: { staleCreates: 2 } });
		const began = performance.now();
		assert.strictEqual((await request(w, 'ok')).ok, true);
		assert.ok(performance.now() - began < 1_000, `${performance.now() - began}`);
		assert.deepStrictEqual([w.fake.starts().length, w.failures, w.troubles.filter(Boolean)], [1, [], []]);
	});

	test('a permit that keeps ending neither ends the process nor counts, and it is usable once one lasts', async () => {
		const w = world({ scenario: { staleCreates: 7 }, times: { failures: 1, environmentFirstPauseMs: 20 } });
		assert.strictEqual((await w.runner.call('onTimer', ['tick'], 'system', { kind: 'timer' })).ok, true);
		assert.deepStrictEqual([w.fake.starts().length, w.failures], [1, []]);
	});

	test('an `init` that finds the permit ended is sent again to the same instance', async () => {
		const w = world({ scenario: { staleInits: 1 } });
		assert.strictEqual((await request(w, 'ok')).ok, true);
		assert.strictEqual(sent(w, 'create').length, 3);
		assert.strictEqual(sent(w, 'call').filter(frame => frame.fn === 'init').length, 4);
		assert.strictEqual(w.fake.starts().length, 1);
	});

	test('a request is answered by the host side after three permits that ended, an event is tried again until it runs', async () => {
		const w = world({ scenario: { staleCalls: 5 }, times: { environmentFirstPauseMs: 20 } });
		await w.runner.start();
		await assert.rejects(request(w, 'ok'), notRun('host'));
		assert.strictEqual(sent(w, 'call').filter(frame => frame.fn === 'handleRequest').length, 3);
		assert.strictEqual((await under(w, permitFor(1_000), 'ok', 'event')).ok, true);
		assert.deepStrictEqual(w.failures, []);
	});

	test('an event that is tried again is given up at the time it was given', async () => {
		const w = world({ scenario: { staleCalls: 1_000 }, times: { environmentFirstPauseMs: 20, environmentPauseMs: 50 } });
		await w.runner.start();
		const call = w.runner.call('handleRequest', ['ok', 'alice', '{}'], 'alice', { kind: 'event', until: performance.now() + 200 });
		await assert.rejects(call, notRun('host'));
		assert.deepStrictEqual(w.failures, []);
	}, 10_000);

	test('a call that waited reads the approval again, and one that is refused gives its place back uncounted', async () => {
		let approved = true;
		const w = world({ readPermit: async () => approved ? permitFor(1_000) : null, instanceMiB: 128, times: { recycleAfterCalls: 500 } });
		await w.runner.start();
		const running = [1, 2, 3].map(() => under(w, permitFor(1_000), 'slow:100'));
		const waiting = under(w, permitFor(1_000), 'ok', 'event');
		approved = false;
		await assert.rejects(waiting, notRun('revoked'));
		await Promise.allSettled(running);
		assert.strictEqual(sent(w, 'call').filter(frame => frame.fn === 'onEvent').length, 0);
		const instances = (w.runner as unknown as { session: null | { instances: Set<{ active: number; calls: number }> } }).session?.instances ?? new Set();
		assert.deepStrictEqual([...instances].map(found => [found.active, found.calls <= 1]), [...instances].map(() => [0, true]));
	});

	test('a permit that was read too long ago is not used: it is read again', async () => {
		let reads = 0;
		let slow = false;
		const w = world({
			readPermit: async () => {
				reads++;
				if (!slow) return permitFor(1_000);
				slow = false;
				const permit = permitFor(1_000);
				await sleep(2_000);
				return permit;
			},
		});
		await w.runner.start();
		slow = true;
		const before = reads;
		assert.strictEqual((await under(w, permitFor(-1))).ok, true);
		assert.strictEqual(reads - before, 2);
		assert.ok(deadlines(w, 'call').at(-1)! > process.hrtime.bigint() - 5_000_000_000n);
	}, 30_000);

	test('what was started before a revocation ends; a call of an older approval is not run', async () => {
		let revocations = 0;
		const w = world({ readPermit: async () => permitFor(1_000, revocations) });
		const old = permitFor(1_000);
		assert.strictEqual((await under(w, old)).ok, true);
		// Approved again, and this process was not told
		revocations = 1;
		assert.strictEqual((await under(w, permitFor(1_000, 1))).ok, true);
		assert.strictEqual(w.fake.starts().length, 2);
		await assert.rejects(under(w, old), notRun('revoked'));
		w.runner.stop(1);
		assert.strictEqual((await under(w, permitFor(1_000, 1))).ok, true);
		assert.strictEqual(w.fake.starts().length, 2);
		assert.strictEqual(sent(w, 'call').filter(frame => frame.fn === 'handleRequest').length, 3);
	});

	test('told of nothing, what an older approval left running ends at the next check of the database', async () => {
		let revocations = 0;
		let reads = 0;
		const w = world({ readPermit: async () => { reads++; return permitFor(60_000); } });
		const none = {} as never;
		// A host of nothing but `p`, run by this runner. Nothing is ever published to it
		const service = new (PluginHostService as unknown as new (...args: never[]) => PluginHostService)(
			none, none, none, none, none, { revocations: async () => revocations } as never, none, none, none, none, none, none,
			{ getLogger: () => ({ warn: () => {} }) } as never, { on: () => {}, off: () => {} } as never);
		(service as unknown as { plugins: Map<string, unknown> }).plugins.set('p', { manifest: { id: 'p' }, runtime: w.runner });
		service.onApplicationBootstrap();
		try {
			const running = request(w, 'hang');
			await vi.waitFor(() => assert.strictEqual(sent(w, 'call').at(-1)?.fn, 'handleRequest'), WAIT);
			const readsBefore = reads;
			const began = performance.now();
			revocations = 1;
			assert.ok(trapped(await running));
			await gone(w);
			const took = performance.now() - began;
			assert.ok(took <= BUDGET.revocationCheckMs + 1_000, `${took}`);
			assert.deepStrictEqual([reads, w.failures.filter(Boolean)], [readsBefore, []]);
		} finally {
			await service.onApplicationShutdown();
		}
	}, 45_000);

	test('revoked while instances are being replaced, nothing of the new one runs', async () => {
		let approved = true;
		let held = false;
		let give!: () => void;
		const context = new Promise<void>(done => give = done);
		let asked = 0;
		const w = world({
			readPermit: async () => approved ? permitFor(1_000) : null,
			context: async () => { if (held) { asked++; await context; } return 'system'; },
		});
		await w.runner.start();
		held = true;
		assert.ok(trapped(await request(w, 'trap')));
		await vi.waitFor(() => assert.strictEqual(asked, 1), WAIT);
		approved = false;
		give();
		await gone(w);
		assert.deepStrictEqual([sent(w, 'create').length, sent(w, 'call').filter(frame => frame.fn === 'init').length, w.failures.filter(Boolean)], [4, 3, []]);
	});

	test('revoked while the process is made to rest, what it wrote and was not read yet runs nothing', async () => {
		const w = world({ times: { threadUsPerSecond: 1_000 } });
		await w.runner.start();
		const running = request(w, 'calls:2000');
		await vi.waitFor(() => assert.ok(w.warned.some(line => line.includes('read more slowly'))), WAIT);
		w.runner.stop(1);
		const asked = w.hostCalls.length;
		assert.ok(trapped(await running));
		await gone(w);
		await sleep(300);
		assert.deepStrictEqual([w.hostCalls.length, w.fake.starts().length], [asked, 1]);
	}, 30_000);

	test('a permit read that does not come is the machine\'s failure, not the plugin\'s', async () => {
		let held = true;
		const w = world({ readPermit: async () => { if (held) await new Promise(() => {}); return permitFor(1_000); }, times: { contextMs: 100, environmentFirstPauseMs: 20, failures: 1 } });
		const call = w.runner.call('onTimer', ['tick'], 'system', { kind: 'timer' });
		await vi.waitFor(() => assert.ok(w.troubles.some(Boolean)), WAIT);
		assert.deepStrictEqual([sent(w, 'create').length, w.failures], [0, []]);
		held = false;
		assert.strictEqual((await call).ok, true);
	});
});

describe('plugin process: halting', () => {
	const start = (w: World) => w.runner.start().catch(() => {});

	test('what keeps failing is given up with the limit it reached, and is not started again', async () => {
		const w = world({ scenario: { init: 'fail' }, serverTrouble: async () => false });
		void start(w);
		await vi.waitFor(() => assert.deepStrictEqual(w.halted, ['3 failures within 60s']), WAIT);
		await sleep(500);
		assert.deepStrictEqual([w.fake.starts().length, w.failures.filter(Boolean)], [3, ['init failed: no config']]);
	});

	test('so many within a day give it up also when they are far apart and it answered in between', async () => {
		const w = world({ scenario: { init: 'fail' }, times: { failures: 100, failuresWithoutSuccess: 100, failuresPerDay: 4 } });
		void start(w);
		await vi.waitFor(() => assert.deepStrictEqual(w.halted, ['4 failures within 24h']), WAIT);
		await sleep(200);
		assert.strictEqual(w.fake.starts().length, 4);
	});

	test('while this server\'s side is to blame nothing is counted, and it is counted again afterwards', async () => {
		let trouble = true;
		const w = world({ scenario: { init: 'fail' }, serverTrouble: async () => trouble, times: { environmentFirstPauseMs: 20, environmentPauseMs: 20 } });
		void start(w);
		await vi.waitFor(() => assert.ok(w.fake.starts().length >= 8), WAIT);
		assert.deepStrictEqual(w.failures.filter(Boolean), []);
		trouble = false;
		await vi.waitFor(() => assert.strictEqual(w.halted.length, 1), WAIT);
	});

	test('a host function that the component makes fail counts, unless a server behind it is what failed', async () => {
		const server = new ServerHealth([async () => {}]);
		const w = world({ scenario: { init: 'host-strict' }, serverTrouble: () => server.troubled(), onHostFailure: (_, error) => { if (isServerSide(error)) server.note(); } });
		w.answers.set('kv.get', async () => { throw Object.assign(new Error('WRONGTYPE Operation against a key holding the wrong kind of value'), { name: 'ReplyError' }); });
		void start(w);
		await vi.waitFor(() => assert.strictEqual(w.halted.length, 1), WAIT);
	});

	test.each(['SIGTERM', 'SIGINT', 'SIGHUP'] as const)('a process that is ended by %s, as when the server is stopped, is not counted', async signal => {
		const w = world({ times: { failures: 1, environmentFirstPauseMs: 20 } });
		await w.runner.start();
		process.kill(w.fake.starts()[0].pid, signal);
		await vi.waitFor(() => assert.strictEqual(w.fake.starts().length, 2), WAIT);
		assert.deepStrictEqual(w.failures.filter(Boolean), []);
	});

	test('an answer to `ping` that is late because this server did not run is not counted', async () => {
		const w = world({ times: { failures: 1, pingEveryMs: 50, pingTimeoutMs: 200 } });
		await w.runner.start();
		const { pid } = w.fake.starts()[0];
		process.kill(pid, 'SIGSTOP');
		try {
			// A `ping` is out; then this thread does not run for longer than its limit
			await sleep(120);
			const until = performance.now() + 600;
			while (performance.now() < until);
		} finally {
			process.kill(pid, 'SIGCONT');
		}
		await sleep(300);
		assert.deepStrictEqual([w.failures.filter(Boolean), w.fake.starts().length], [[], 1]);
	});

	test('that it is read more slowly is told apart from what the plugin writes to the log', async () => {
		let slowed = 0;
		const free = { frameUs: 0, callUs: 0, heavyCallUs: 0, itemUs: 0, foundUserUs: 0, packedUserUs: 0, kiBUs: 0 };
		const w = world({ onSlowed: () => { slowed++; }, times: { ...free, threadUsPerSecond: 100_000, lightCallUs: 150_000, pingEveryMs: 60_000 }, scenario: { init: 'host' } });
		await w.runner.start();
		assert.deepStrictEqual([slowed, w.warned], [1, []]);
	}, 30_000);
});
