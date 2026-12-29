/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Executes a plugin's WASM component: transpiles it when the server first needs it (no rebuild of Misskey),
// keeps a pool of instances, gives preparation, `init` and each call a time limit, and replaces instances
// that fail, stop answering or have served many calls (their memory never shrinks).
//
// The transpiled JavaScript runs with the server's rights, so it is only ever read from a directory that the
// host alone writes (never from the plugin's directory).

import * as fs from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { MessageChannel, Worker, type MessagePort } from 'node:worker_threads';
import { capModule } from './wasm-limits.js';
import { HoniPlugError } from './plugin-error.js';
import { FailureTally, type FailureLimits } from './plugin-failures.js';
import { PluginNotRun, type CallOptions, type PluginFunction, type PluginReply, type PluginRunner } from './plugin-runner.js';
import { NoPermit, PERMIT_TRIES, validPermit, type Permit, type PermitRead } from './plugin-permit.js';
import { BUDGET } from './plugin-budget.js';

// NOTE: the backend's type libraries declare `WebAssembly` as types only
const wasm = (globalThis as unknown as { WebAssembly: { compile(bytes: Uint8Array): Promise<WebAssembly.Module> } }).WebAssembly;

/** Part of the cache path: output of another transpiler version is not reused */
const TRANSPILER = 'jco-transpile-0.25.0';
/** Instances of one plugin, each in a worker of its own */
export const POOL_SIZE = Math.min(4, Math.max(2, availableParallelism()));
const CALL_TIMEOUT_MS = 30_000;
const RECYCLE_AFTER_CALLS = 500;
/** JavaScript heap of a worker: the generated glue code and what a component keeps outside linear memory */
const WORKER_HEAP_MB = 256;

export type PluginLimits = { prepareTimeoutMs: number; initTimeoutMs: number; memoryBytes: number };

export type PluginPlaces = {
	componentPath: string;
	/** Of the bytes the manifest was loaded with, and approved with: other bytes are not run */
	componentSha256: string;
	/** Below this directory the transpiled files are kept */
	cacheRoot: string;
	/** `cacheRoot` must not be inside this: whoever installs plugins must not be able to write there */
	pluginsDir: string;
};

export type HostCall<TContext> = (context: TContext, method: string, args: unknown[]) => Promise<unknown>;
export type GuestLog<TContext> = (context: TContext | null, level: string, message: string, attributes: string | undefined) => void;
/** Told what a host function ran into that the component is not told */
export type HostFailure = (method: string, error: unknown) => void;

/**
 * How a failure to start the instances is treated: counted and tried again until there are too many, unless the
 * machine or a server behind this one is to blame. Without it the first failure makes the plugin unusable
 */
export type Supervision = {
	/** True when this server's side is to blame for what has just failed */
	serverTrouble: () => Promise<boolean>;
	/** Why the last start failed while it is still being tried, or null. Calls are not refused because of it */
	onTrouble: (reason: string | null) => void;
	/** Values of the table replaced, for tests */
	times?: Partial<FailureLimits>;
};

/** Trying again gives the same, and it is not what the component does */
class Unfit extends Error {}

/** What Node says when the machine lacks something. Only the host's own steps give an error a code */
const MACHINE_CODES = /^(ENOSPC|ENOMEM|EAGAIN|EMFILE|ENFILE|EROFS|EACCES|ERR_WORKER_INIT_FAILED)$/;
const machineError = (error: Error): boolean => [error, error.cause].some(found => MACHINE_CODES.test(String((found as { code?: unknown } | undefined)?.code ?? '')));

type Compiled = { componentJs: string; modules: Record<string, WebAssembly.Module>; memories: Record<string, number> };

/** A worker with no standard streams of the server's, and a bounded heap */
function isolatedWorker(options: ConstructorParameters<typeof Worker>[1]): Worker {
	const worker = new Worker(new URL('./plugin-worker.js', import.meta.url), { ...options, env: {}, stdout: true, stderr: true });
	worker.stdout.resume();
	worker.stderr.resume();
	return worker;
}

type Slot<TContext> = {
	worker: Worker;
	context: TContext | null;
	finish: ((reply: PluginReply | 'outdated') => void) | null;
	/** Told that the component was instantiated, or that its permit had ended */
	instantiated: ((answer: 'ready' | 'outdated') => void) | null;
	calls: number;
};

type Waiter<TContext> = { resolve: (slot: Slot<TContext>) => void; reject: (error: Error) => void };

async function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
	let timer: NodeJS.Timeout | undefined;
	const late = new Promise<never>((_, reject) => timer = setTimeout(() => reject(new Error(`${what} did not finish within ${ms}ms`)), ms));
	try {
		return await Promise.race([promise, late]);
	} finally {
		clearTimeout(timer);
	}
}

export class PluginRuntime<TContext> implements PluginRunner<TContext> {
	private compiled: Promise<Compiled> | null = null;
	/** Raised by `stop`: instances started before it are thrown away */
	private generation = 0;
	private slots: Slot<TContext>[] = [];
	private idle: Slot<TContext>[] = [];
	private workers = new Set<Worker>();
	private waiting: Waiter<TContext>[] = [];
	/** A permit of fewer revocations than this starts nothing: what `stop` was last told */
	private level = 0;
	/** Calls that rest before they are tried again, woken when this generation ends */
	private sleepers = new Set<() => void>();
	private starting: Promise<void> | null = null;
	/** Instances of this generation that are being made */
	private making = 0;
	/** The generation whose missing instances `refill` is making */
	private refilling: number | null = null;
	private failed = false;
	private closed = false;
	private readonly tally: FailureTally;
	/** Failures of the machine in a row since it last started */
	private machineFailures = 0;
	/** Between a failure to start instances and the success or giving up: it counts as being prepared */
	private retrying = false;
	/** How often the approval had been revoked when code was first started in this generation; null before that */
	private bound: number | null = null;

	constructor(
		private readonly places: PluginPlaces,
		private readonly limits: PluginLimits,
		private readonly systemContext: () => Promise<TContext>,
		private readonly hostCall: HostCall<TContext>,
		private readonly guestLog: GuestLog<TContext>,
		/** Told why the plugin cannot run, or null when it may be tried again. `halted`: too many failures, in words */
		private readonly onFailure: (reason: string | null, halted?: string) => void,
		/** Told when the first start of the instances begins and ends */
		private readonly onPreparing: (preparing: boolean) => void,
		private readonly onHostFailure: HostFailure,
		/** Read before code is started, when the permit that came with a call has ended or there is none */
		private readonly readPermit: PermitRead,
		private readonly supervision?: Supervision,
	) {
		this.tally = new FailureTally({ ...BUDGET.runner.supervision, ...supervision?.times });
	}

	private track(worker: Worker): Worker {
		this.workers.add(worker);
		worker.once('exit', () => this.workers.delete(worker));
		worker.unref();
		return worker;
	}

	private async transpile(component: Buffer, outDir: string): Promise<void> {
		const worker = this.track(isolatedWorker({ workerData: { pluginTranspiler: true, component, outDir } }));
		try {
			await within(new Promise<void>((resolve, reject) => {
				worker.on('message', () => resolve());
				worker.on('error', reject);
				worker.on('exit', () => reject(new Error('transpiler exited')));
			}), this.limits.prepareTimeoutMs, 'preparation');
		} finally {
			await worker.terminate();
		}
	}

	private async compile(generation: number) {
		const component = await fs.readFile(this.places.componentPath);
		const hash = createHash('sha256').update(component).digest('hex');
		if (hash !== this.places.componentSha256) throw new Unfit('the component changed on disk since the server loaded it: restart to review it');
		const fromPlugins = relative(this.places.pluginsDir, this.places.cacheRoot);
		if (fromPlugins === '' || (!fromPlugins.startsWith('..') && !isAbsolute(fromPlugins))) {
			throw new Unfit('the plugin cache directory must be outside the plugins directory');
		}
		const dir = join(this.places.cacheRoot, TRANSPILER, hash);
		const componentJs = join(dir, 'component.js');
		const exists = () => fs.stat(componentJs).then(() => true, () => false);
		if (!await exists()) {
			const temporary = `${dir}.${randomUUID()}`;
			try {
				await fs.mkdir(temporary, { recursive: true, mode: 0o700 });
			} catch (err) {
				throw new Error(`the plugin cache directory cannot be written: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
			}
			try {
				if (generation !== this.generation) throw new Error('the plugin was stopped');
				await this.transpile(component, temporary);
				// Another process may have written the same directory meanwhile
				await fs.rename(temporary, dir).catch(async err => {
					if (!await exists()) throw err;
				});
			} finally {
				await fs.rm(temporary, { recursive: true, force: true });
			}
		}
		const modules: Record<string, WebAssembly.Module> = {};
		const memories: Record<string, number> = {};
		for (const file of await fs.readdir(dir)) {
			if (!file.endsWith('.wasm')) continue;
			const capped = capModule(await fs.readFile(join(dir, file)), this.limits.memoryBytes);
			modules[file] = await wasm.compile(capped.bytes);
			memories[file] = capped.memories;
		}
		return { componentJs, modules, memories };
	}

	/** A worker that has loaded everything but has not run any code of the plugin yet */
	private async spawn(): Promise<Slot<TContext>> {
		const generation = this.generation;
		this.compiled ??= within(this.compile(generation), this.limits.prepareTimeoutMs, 'preparation');
		const { componentJs, modules, memories } = await this.compiled;
		if (this.closed) throw new Error('HoniPlug is closing');
		if (generation !== this.generation) throw new Error('the plugin was stopped');
		const { port1, port2 } = new MessageChannel();
		const signal = new Int32Array(new SharedArrayBuffer(4));
		const worker = this.track(isolatedWorker({
			workerData: { pluginWorker: true, componentJs, modules, memories, port: port2 as MessagePort, signal: signal.buffer },
			transferList: [port2],
			resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB },
		}));
		let ready!: () => void;
		let failed!: (error: Error) => void;
		const slot: Slot<TContext> = { worker, context: null, finish: null, instantiated: null, calls: 0 };
		const started = new Promise<void>((resolve, reject) => {
			ready = resolve;
			failed = reject;
		});
		worker.on('message', async message => {
			if (message.type === 'host') {
				let reply: { ok: boolean; value: unknown };
				try {
					if (slot.context == null) throw new Error('no invocation context');
					reply = { ok: true, value: await this.hostCall(slot.context, message.method, message.args) };
				} catch (err) {
					if (!(err instanceof HoniPlugError)) this.onHostFailure(message.method, err);
					reply = { ok: false, value: err instanceof HoniPlugError ? err.message : 'the host could not do this' };
				}
				port1.postMessage(reply);
				Atomics.store(signal, 0, 1);
				Atomics.notify(signal, 0);
			} else if (message.type === 'log') {
				this.guestLog(slot.context, message.level, message.message, message.attributes);
			} else if (message.type === 'loaded') {
				ready();
			} else if (message.type === 'ready' || message.type === 'outdated') {
				slot.instantiated?.(message.type);
			} else if (message.type === 'done') {
				slot.finish?.(message.outdated === true ? 'outdated' : message);
			}
		});
		worker.on('error', (error: Error) => {
			failed(error);
			slot.finish?.({ ok: false, trap: true, error: String(error.stack ?? error) });
		});
		worker.on('exit', () => {
			failed(new Error('plugin worker exited'));
			slot.finish?.({ ok: false, trap: true, error: 'plugin worker exited' });
			port1.close();
		});
		try {
			await within(started, this.limits.prepareTimeoutMs, 'preparation');
		} catch (err) {
			void worker.terminate();
			throw err;
		}
		return slot;
	}

	/** Creates the instances. Rejects when the component cannot be run, and keeps rejecting until `reset`. */
	public start(revocations?: number): Promise<void> {
		if (revocations !== undefined) this.stop(revocations);
		if (this.starting == null) {
			this.onPreparing(true);
			const generation = this.generation;
			this.starting = (async () => {
				try {
					while (generation === this.generation && this.slots.length + this.making < POOL_SIZE) await this.add();
					if (generation === this.generation) this.started();
				} catch (err) {
					if (generation === this.generation) {
						if (!(err instanceof NoPermit)) this.fail(err as Error);
						// Revoked in the database and not told of it here: nothing has failed
						else if (err.why === 'revoked') this.stop();
						else {
							// This server's side kept it from starting: it goes on with what was made, and the rest is made later
							this.refill(err);
							if (this.slots.length > 0) return;
							// The next call tries again
							this.starting = null;
						}
					}
					throw err;
				} finally {
					if (!this.retrying) this.onPreparing(false);
				}
			})();
			this.starting.catch(() => {});
		}
		return this.starting;
	}

	private fail(error: Error): void {
		if (this.closed) return;
		if (this.supervision === undefined || error instanceof Unfit) return this.giveUp(error);
		this.retrying = true;
		this.endSlots(error);
		void this.recover(error, this.generation);
	}

	/** Ends the preparing that lasted over the tries */
	private settled(): void {
		if (!this.retrying) return;
		this.retrying = false;
		this.onPreparing(false);
	}

	private giveUp(error: Error, halted?: string): void {
		this.settled();
		this.failed = true;
		this.onFailure(error.message, halted);
		this.endSlots(error);
	}

	private endSlots(error: Error): void {
		for (const slot of this.slots.splice(0)) void slot.worker.terminate();
		this.idle = [];
		for (const waiter of this.waiting.splice(0)) waiter.reject(error);
	}

	private started(): void {
		this.machineFailures = 0;
		this.settled();
		this.supervision?.onTrouble(null);
	}

	/**
	 * After instances could not be made: counts it unless this server's side is to blame, then gives up or, after a
	 * pause, makes what is missing. Until then `starting` answers with the failure
	 */
	private async recover(error: Error, generation: number): Promise<void> {
		const supervision = this.supervision!;
		const over = () => generation !== this.generation || this.closed || this.failed;
		supervision.onTrouble(error.message);
		const environment = machineError(error) || await supervision.serverTrouble().catch(() => true);
		if (over()) return;
		let pause: number;
		if (environment) {
			pause = this.environmentPause(++this.machineFailures);
		} else {
			this.machineFailures = 0;
			const limit = this.tally.add();
			if (limit !== null) {
				supervision.onTrouble(null);
				this.starting = Promise.reject(error);
				this.starting.catch(() => {});
				return this.giveUp(error, limit);
			}
			const { backoffMs } = BUDGET.runner.supervision;
			pause = backoffMs[Math.min(this.tally.streak(), backoffMs.length) - 1];
		}
		await this.pause(pause);
		if (over()) return;
		if (this.slots.length === 0) {
			// A failure to prepare is not kept for the next try
			this.compiled = null;
			this.starting = null;
			await this.start().catch(() => {});
		} else if (this.slots.length + this.making < POOL_SIZE) {
			await this.add().then(() => this.started(), (err: Error) => this.notReplaced(generation, err));
		}
	}

	/** Forgets a failure, so that the next call tries again (the admin changed something) */
	public reset(): void {
		if (!this.failed) return;
		this.failed = false;
		this.tally.forget();
		this.starting = null;
		this.compiled = null;
		this.onFailure(null);
	}

	/** Ends every instance, also in the middle of a call. The next call starts over */
	public stop(revocations?: number): void {
		if (revocations !== undefined) {
			if (revocations <= this.level) return;
			this.level = revocations;
			// The number the next approval has is not this one's
			this.bound = null;
			// Nothing was started
			if (this.starting == null && this.workers.size === 0) return;
		}
		this.generation++;
		this.starting = null;
		this.making = 0;
		// Also what was being prepared: its end, a failure too, is not the next approval's
		this.compiled = null;
		this.bound = null;
		this.failed = false;
		this.tally.forget();
		this.machineFailures = 0;
		this.settled();
		this.supervision?.onTrouble(null);
		const stopped = new Error('the plugin was stopped');
		for (const waiter of this.waiting.splice(0)) waiter.reject(stopped);
		for (const worker of this.workers) void worker.terminate();
		for (const wake of [...this.sleepers]) wake();
		this.slots = [];
		this.idle = [];
		this.onFailure(null);
	}

	/**
	 * A permit under which code may start: `given` while it lasts, else read now. Rejects with `NoPermit`, or
	 * when `generation` is over
	 */
	private async permit(generation: number, given?: Permit): Promise<Permit> {
		const permit = await validPermit(() => within(this.readPermit(), BUDGET.runner.supervision.contextMs, 'reading the approval'), given);
		if (generation !== this.generation) throw new Error('the plugin was stopped');
		if (permit.revocations < this.level) throw new NoPermit('revoked', 'the approval was revoked');
		// Revoked and approved again without this process having heard of it: what runs is of the old approval
		if (this.bound !== null && permit.revocations !== this.bound) {
			this.stop(permit.revocations);
			throw new NoPermit('revoked', 'the approval was revoked and given again');
		}
		this.bound = this.level = permit.revocations;
		return permit;
	}

	private environmentPause(nth: number): number {
		const { environmentFirstPauseMs, environmentPauseMs } = BUDGET.runner.supervision;
		return Math.min(environmentFirstPauseMs * 2 ** (nth - 1), environmentPauseMs);
	}

	/** Waits longer after each round, or until this generation ends */
	private rest(round: number): Promise<void> {
		return this.pause(this.environmentPause(round));
	}

	/** Waits `ms`, or until this generation ends */
	private pause(ms: number): Promise<void> {
		return new Promise(resolve => {
			const wake = (): void => {
				clearTimeout(timer);
				this.sleepers.delete(wake);
				resolve();
			};
			const timer = setTimeout(wake, ms);
			timer.unref();
			this.sleepers.add(wake);
		});
	}

	/**
	 * Starts code with a permit that is read for it, and again while the worker finds the permit ended: that the
	 * machine takes longer than a permit lasts is not the plugin's doing
	 */
	private async begin<TStarted>(generation: number, start: (permit: Permit) => Promise<TStarted | 'outdated'>): Promise<TStarted> {
		for (let round = 1; ; round++) {
			for (let i = 0; i < PERMIT_TRIES; i++) {
				const started = await start(await this.permit(generation));
				if (generation !== this.generation) throw new Error('the plugin was stopped');
				if (started !== 'outdated') return started;
			}
			await this.rest(round);
			if (generation !== this.generation) throw new Error('the plugin was stopped');
		}
	}

	/** Instantiates the component in a loaded worker: the first code of the plugin that runs */
	private async instantiate(slot: Slot<TContext>, permit: Permit): Promise<'ready' | 'outdated'> {
		let ended: (() => void) | undefined;
		try {
			return await within(new Promise<'ready' | 'outdated'>((resolve, reject) => {
				slot.instantiated = resolve;
				ended = () => reject(new Error('plugin worker exited'));
				slot.worker.once('error', reject);
				slot.worker.once('exit', ended);
				slot.worker.postMessage({ instantiate: true, deadline: permit.endsAt });
			}), this.limits.prepareTimeoutMs, 'preparation');
		} finally {
			if (ended !== undefined) slot.worker.off('exit', ended);
			slot.instantiated = null;
		}
	}

	private async add(): Promise<void> {
		const generation = this.generation;
		this.making++;
		try {
			await this.make(generation);
		} finally {
			// `stop` has started the count over
			if (generation === this.generation) this.making--;
		}
	}

	/** What `init` is given. That it cannot be read is this server's doing, as with the approval */
	private async contextOfInit(): Promise<TContext> {
		try {
			return await within(this.systemContext(), BUDGET.runner.supervision.contextMs, 'reading it');
		} catch (err) {
			throw new NoPermit('host', `what \`init\` is given could not be read: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	private async make(generation: number): Promise<void> {
		const slot = await this.spawn();
		try {
			await this.begin(generation, permit => this.instantiate(slot, permit));
			const context = await this.contextOfInit();
			const reply = await this.begin(generation, permit => this.run(slot, 'init', [], context, this.limits.initTimeoutMs, permit));
			if (!reply.ok) throw new Error(`init failed: ${typeof reply.error === 'string' ? reply.error : JSON.stringify(reply.error)}`);
		} catch (err) {
			void slot.worker.terminate();
			throw err;
		}
		if (this.closed || generation !== this.generation) {
			await slot.worker.terminate();
			return;
		}
		slot.calls = 0;
		this.slots.push(slot);
		this.release(slot);
	}

	/**
	 * The next instance that becomes free. With `waitMs` this is for someone who is waiting for an answer: rejects
	 * with `busy` after that time, and at once when too many wait already. An event and a timer have no `waitMs`:
	 * nobody would try them again, so they wait however long it takes
	 */
	private nextFree(ahead: boolean, waitMs: number | null): Promise<Slot<TContext>> {
		if (waitMs !== null && this.waiting.length >= BUDGET.runner.call.maxWaiting) {
			return Promise.reject(new PluginNotRun('busy', 'too many calls already wait for an instance'));
		}
		return new Promise((resolve, reject) => {
			const waiter: Waiter<TContext> = {
				resolve: slot => {
					clearTimeout(timer);
					resolve(slot);
				},
				reject: error => {
					clearTimeout(timer);
					reject(error);
				},
			};
			this.waiting[ahead ? 'unshift' : 'push'](waiter);
			const timer = waitMs === null ? undefined : setTimeout(() => {
				this.waiting.splice(this.waiting.indexOf(waiter), 1);
				reject(new PluginNotRun('busy', `no instance became free within ${waitMs}ms`));
			}, waitMs);
		});
	}

	private release(slot: Slot<TContext>): void {
		const next = this.waiting.shift();
		if (next) next.resolve(slot);
		else this.idle.push(slot);
	}

	/** `outdated`: the worker did not start the code, as `permit` had ended */
	private async run(slot: Slot<TContext>, fn: string, args: unknown[], context: TContext, timeoutMs: number, permit: Permit): Promise<PluginReply | 'outdated'> {
		slot.context = context;
		let timer: NodeJS.Timeout | undefined;
		const reply = await new Promise<PluginReply | 'outdated'>(resolve => {
			timer = setTimeout(() => resolve({ ok: false, trap: true, error: `call timed out after ${timeoutMs}ms` }), timeoutMs);
			slot.finish = resolve;
			slot.worker.postMessage({ fn, args, deadline: permit.endsAt });
		});
		clearTimeout(timer);
		slot.finish = null;
		slot.context = null;
		if (reply !== 'outdated') slot.calls++;
		return reply;
	}

	// NOTE: `runMs` is not read: a call has `CALL_TIMEOUT_MS`. `preparing` never happens here
	public async call(fn: PluginFunction, args: unknown[], context: TContext, options: CallOptions = {}): Promise<PluginReply> {
		const { permit } = options;
		// What was started before a revocation that this call was made after ends first
		if (permit !== undefined) {
			this.stop(permit.revocations);
			if (permit.revocations < this.level) throw new PluginNotRun('revoked', 'the approval this call was made under was revoked');
		}
		const urgent = options.kind !== 'event' && options.kind !== 'timer';
		const generation = this.generation;
		// Without a permit it is as that says. A start that failed and is still tried again is `preparing`
		const notRun = (err: unknown) => new PluginNotRun(
			generation !== this.generation ? 'revoked' : err instanceof NoPermit ? err.why : this.failed || this.closed ? 'unavailable' : 'preparing',
			err instanceof Error ? err.message : String(err), { cause: err });
		const asked = performance.now();
		for (let round = 1; ; round++) {
			let slot: Slot<TContext>;
			let waited = round > 1;
			try {
				await this.start();
				if (generation !== this.generation) throw new Error('the plugin was stopped');
				// Before it could wait for an instance: nobody frees one after `close`
				if (this.closed) throw new Error('HoniPlug is closing');
				const free = this.idle.pop();
				waited ||= free === undefined;
				// An event and a timer that are tried again go first
				slot = free ?? await this.nextFree(round > 1, urgent ? options.waitMs ?? BUDGET.runner.call.waitMs : null);
			} catch (err) {
				// Refused, not failed: there is nothing to try again here
				if (err instanceof PluginNotRun) throw err;
				// While the instances are tried again, a request waits as long as for a plugin that is being prepared, and
				// an event and a timer are not lost
				const until = urgent ? asked + (options.prepareWaitMs ?? BUDGET.runner.call.prepareWaitMs) : options.until;
				if (this.supervision !== undefined && !(err instanceof NoPermit) && !this.failed && !this.closed && generation === this.generation
					&& (until === undefined || performance.now() < until)) {
					await (urgent ? this.pause(BUDGET.runner.supervision.backoffMs[0]) : this.rest(round));
					if (generation !== this.generation) throw new PluginNotRun('revoked', 'the plugin was stopped');
					continue;
				}
				// Nothing of this call was given to an instance
				throw notRun(err);
			}
			const reply = await this.runIn(slot, fn, args, context, generation, waited ? undefined : permit, notRun);
			if (reply !== 'outdated') return reply;
			if (urgent) throw new PluginNotRun('host', 'the call could not be started before its permit ended');
			await this.rest(round);
			if (generation !== this.generation) throw new PluginNotRun('revoked', 'the plugin was stopped');
			if (options.until !== undefined && performance.now() >= options.until) throw new PluginNotRun('host', 'the call could not be started before its permit ended');
		}
	}

	/** A call in an instance that was taken for it, which is then given on or replaced */
	private async runIn(slot: Slot<TContext>, fn: PluginFunction, args: unknown[], context: TContext, generation: number, given: Permit | undefined, notRun: (err: unknown) => PluginNotRun): Promise<PluginReply | 'outdated'> {
		let reply: PluginReply | 'outdated' = 'outdated';
		try {
			let reused = given;
			for (let i = 0; i < PERMIT_TRIES && reply === 'outdated'; i++) {
				let permit: Permit;
				try {
					permit = await this.permit(generation, reused);
				} catch (err) {
					throw notRun(err);
				}
				reply = await this.run(slot, fn, args, context, CALL_TIMEOUT_MS, permit);
				reused = undefined;
			}
			// Only a call the plugin answered says that it works: the calls of `init` do not
			if (reply !== 'outdated' && (reply.ok || !reply.trap)) this.tally.success();
			return reply;
		} finally {
			// `stop` has ended this instance already: nothing replaces it
			if (generation === this.generation) this.giveBack(slot, reply !== 'outdated' && !reply.ok && reply.trap);
		}
	}

	private giveBack(slot: Slot<TContext>, trapped: boolean): void {
		if (!trapped && slot.calls < RECYCLE_AFTER_CALLS) return this.release(slot);
		const index = this.slots.indexOf(slot);
		if (index >= 0) this.slots.splice(index, 1);
		void slot.worker.terminate();
		const generation = this.generation;
		void this.add().catch((err: Error) => this.notReplaced(generation, err));
	}

	/** An instance that was to be made in place of another one was not */
	private notReplaced(generation: number, err: Error): void {
		if (generation !== this.generation || this.closed) return;
		if (err instanceof NoPermit) {
			if (err.why === 'revoked') return this.stop();
			// With none, and none being made, nobody would free an instance for who waits
			if (this.slots.length === 0 && this.making === 0) {
				this.starting = null;
				for (const waiter of this.waiting.splice(0)) waiter.reject(err);
			}
			return this.refill(err);
		}
		if (this.supervision !== undefined) {
			if (this.slots.length === 0) {
				// The next call is answered with this failure until it is tried again
				this.starting = Promise.reject(err);
				this.starting.catch(() => {});
				for (const waiter of this.waiting.splice(0)) waiter.reject(err);
			}
			void this.recover(err, generation);
			return;
		}
		// With instances left, go on with fewer
		if (this.slots.length > 0) return;
		// With none, the plugin is unusable
		this.fail(err);
		this.starting = Promise.reject(err);
		this.starting.catch(() => {});
	}

	/**
	 * Makes the instances that are missing as this server's side kept them from being made (`why`), resting longer
	 * after each try, until there are as many as there should be or this generation ends
	 */
	private refill(why: Error): void {
		const generation = this.generation;
		if (this.refilling === generation) return;
		this.refilling = generation;
		this.onHostFailure('making an instance (it is tried again)', why);
		const over = () => generation !== this.generation || this.closed || this.failed;
		void (async () => {
			for (let round = 1; ; round++) {
				await this.rest(round);
				if (over() || (this.slots.length >= POOL_SIZE)) break;
				if (this.slots.length + this.making >= POOL_SIZE) continue;
				// With no instance it is a start, which calls that come meanwhile share
				if (this.slots.length === 0) await this.start().catch(() => {});
				else {
					let plugins = false;
					await this.add().catch((err: Error) => {
						plugins = !(err instanceof NoPermit);
						this.notReplaced(generation, err);
					});
					// Its own fault: what is there is what there is
					if (plugins) break;
				}
			}
			if (this.refilling === generation) this.refilling = null;
		})();
	}

	public async close(): Promise<void> {
		this.closed = true;
		for (const wake of [...this.sleepers]) wake();
		for (const waiter of this.waiting.splice(0)) waiter.reject(new Error('HoniPlug is closing'));
		await Promise.all([...this.workers].map(worker => worker.terminate()));
		this.slots = [];
		this.idle = [];
	}
}
