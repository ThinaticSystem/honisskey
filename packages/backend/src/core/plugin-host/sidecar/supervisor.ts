/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Runs the component of one plugin in a process of its own (`plugin-sidecar serve`): one process, the instances
// that fit its memory, one call at a time in each. It makes the machine code before the process is started, keeps
// the calls that wait, notices that the process ended or no longer answers, starts it again after a pause and
// gives up on one that keeps failing. What is said over the channel is in `plugin-sidecar/frames.md`.
//
// Three kinds of failure are told apart:
//   counted      the plugin or the process is to blame: started again after a growing pause; too many give up
//   environment  the machine is (memory, a kill from outside, a disk): started again after a long pause, not counted
//   final        trying again gives the same (no executor, code that `serve` refuses twice): given up at once

import { type ChildProcess } from 'node:child_process';
import type { Duplex } from 'node:stream';
import { BUDGET, pendingLimits, sidecarLimitArguments } from '../plugin-budget.js';
import { PluginHostError } from '../plugin-error.js';
import { FailureTally } from '../plugin-failures.js';
import { PluginNotRun, type CallKind, type CallOptions, type PluginFunction, type PluginReply, type PluginRunner } from '../plugin-runner.js';
import { shownText } from './binary.js';
import { argumentValues, budget, callPrice, check, encode, jsonValues, shapeProblem, wallet, type Budget, type ExecutorMessage, type Wallet } from './intake.js';
import { killExecutor, startExecutor } from './launcher.js';
import { NoPermit, PERMIT_TRIES, permitEnded, validPermit, type Permit, type PermitRead } from '../plugin-permit.js';
import type { MachineCode, Preparation } from './machine-code.js';

export type SupervisorTimes = {
	-readonly [TName in keyof typeof BUDGET.runner.supervision]: TName extends 'backoffMs' ? readonly number[] : number;
} & {
	-readonly [TName in keyof typeof BUDGET.runner.receive]: number;
} & {
	-readonly [TName in keyof typeof BUDGET.runner.wallet]: number;
} & {
	elapsedMs: { create: number; init: number; call: number };
	prepareWaitMs: number;
	recycleAfterCalls: number;
	hostCallsPerRequest: number;
};

export type SidecarPlugin<TContext> = {
	/** The machine code of the component, made if there is none */
	prepare: (signal: AbortSignal) => Promise<Preparation>;
	/** `serve` ended with status 1 before `ready`: the code is made again, or the component stays unusable */
	serveFailed: (failed: { sha256: string }, reason: string, signal: AbortSignal) => Promise<Preparation>;
	/** What one instance may have; what is out of the range of the table is refused by `prepare` */
	instanceMiB: number;
	systemContext: () => Promise<TContext>;
	/** Read before code is started, when the permit that came with a call has ended or there is none */
	readPermit: PermitRead;
	hostCall: (context: TContext, method: string, args: unknown[]) => Promise<unknown>;
	guestLog: (context: TContext, level: string, message: string, attributes: string | undefined) => void;
	/**
	 * Why the plugin is given up, or null when it may be tried again. `halted`: given up for what it does itself,
	 * in words which limit was reached. Without it, only this process gives up
	 */
	onFailure: (reason: string | null, halted?: string) => void;
	/** Asked after a failure that would be counted: true when this server's side is to blame, and then it is not */
	serverTrouble?: () => Promise<boolean>;
	/** The process is read more slowly. Without this it is told to `warn` */
	onSlowed?: () => void;
	/** Why the last start failed while it is still being tried, or null. Calls are not refused because of it */
	onTrouble: (reason: string | null) => void;
	/** Told when the first start begins and ends */
	onPreparing: (preparing: boolean) => void;
	onHostFailure: (method: string, error: unknown) => void;
	warn: (message: string) => void;
	/** Values of the table replaced, for tests */
	times?: Partial<SupervisorTimes>;
};

type State = 'idle' | 'starting' | 'running' | 'pausing' | 'failed' | 'closed';

/** `active`: calls that are in it now, never more than `limit` (one, until calls are made side by side) */
type Instance = { inst: number; calls: number; active: number; limit: number };

type Request<TContext> = {
	id: number;
	inst: number;
	context: TContext;
	hostCalls: number;
	logLines: number;
	settle: (reply: PluginReply) => void;
	/** The code of this call did not start */
	refuse: (why: PluginNotRun['why'], message: string) => void;
	/** The code of this call did not start, because the permit sent with it had ended */
	outdated: () => void;
};

type Waiter = {
	kind: CallKind;
	give: (instance: Instance) => void;
	fail: (why: PluginNotRun['why'], message: string) => void;
};

type Blame = 'counted' | 'environment';

/** An instance that could not be made, and whose fault that is */
class NotMade extends Error {
	constructor(public readonly blame: Blame, message: string) {
		super(message);
	}
}

/** One process from its start to its end; nothing of an old one reaches a new one */
type Session<TContext> = {
	child: ChildProcess;
	channel: Duplex;
	code: MachineCode;
	alive: boolean;
	/** Settles with what `ready` said, also when it was said before anybody waited for it */
	ready: Promise<Extract<ExecutorMessage, { t: 'ready' }>>;
	sayReady: (message: Extract<ExecutorMessage, { t: 'ready' }>) => void;
	/** A process says `ready` once */
	saidReady: boolean;
	instances: Set<Instance>;
	creating: Map<number, (answer: Extract<ExecutorMessage, { t: 'created' | 'createFailed' }> | null) => void>;
	requests: Map<number, Request<TContext>>;
	/** Call numbers of the process whose answer is still being worked out */
	answering: Set<number>;
	/** How often what ends the process when done too much has been done */
	allowance: Record<'stale' | 'stderrBytes' | 'fragments', Budget>;
	/** The server's thread this process may still take */
	wallet: Wallet;
	/** Since when it is not read from because it owes, or null */
	restingSince: number | null;
	/** How long it was not read from, in the rests that are over */
	restedMs: number;
	/** What waits for something else than a frame of the process, told when it is ended */
	releases: Set<() => void>;
	/** How often the approval had been revoked when code was first started in this process; null before that */
	revocations: number | null;
	/** Takes the whole frames that are held, in order, until there is none or it has to rest; returns how many */
	drain: () => number;
	ping: { n: number; sentAt: number } | null;
	pings: number;
	timers: Set<NodeJS.Timeout>;
	createTimeouts: number;
	stderr: Buffer;
	/** Settles when the process is gone and its standard error was read to the end */
	gone: Promise<void>;
};

const isUrgent = (kind: CallKind): boolean => kind === 'user' || kind === 'moderator';
const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error);
const deadlineIn = (ms: number): bigint => process.hrtime.bigint() + BigInt(ms) * 1_000_000n;
const earlier = (one: bigint, other: bigint): bigint => one < other ? one : other;

export class SidecarRunner<TContext> implements PluginRunner<TContext> {
	private readonly times: SupervisorTimes;
	private state: State = 'idle';
	/** Raised by `stop` and `close`: what was started before is thrown away */
	private generation = 0;
	/** A permit of fewer revocations than this starts nothing: what `stop` was last told */
	private level = 0;
	/** Calls that rest before they are tried again, woken when this generation ends */
	private sleepers = new Set<() => void>();
	private preparing = new AbortController();
	private attempting: Promise<void> = Promise.resolve();
	private session: Session<TContext> | null = null;
	private restart: NodeJS.Timeout | undefined;
	private queue: Waiter[] = [];
	private starters: { resolve: () => void; reject: (error: Error) => void }[] = [];
	private readonly tally: FailureTally;
	/** Failures of the machine in a row since the process last ran */
	private environmentFailures = 0;
	private reason = '';
	private nextId = 0;
	/** When a rest was last written to the log */
	private restSaidAt = -Infinity;

	constructor(private readonly plugin: SidecarPlugin<TContext>) {
		this.times = {
			...BUDGET.runner.supervision,
			...BUDGET.runner.receive,
			...BUDGET.runner.wallet,
			elapsedMs: BUDGET.runner.elapsedMs,
			prepareWaitMs: BUDGET.runner.call.prepareWaitMs,
			recycleAfterCalls: BUDGET.runner.instance.recycleAfterCalls,
			hostCallsPerRequest: BUDGET.runner.call.hostCalls,
			...plugin.times,
		};
		this.tally = new FailureTally(this.times);
	}

	//#region The interface

	public start(revocations?: number): Promise<void> {
		if (revocations !== undefined) this.stop(revocations);
		if (this.state === 'closed') return Promise.reject(new Error('the plugin host is closing'));
		if (this.state === 'failed') return Promise.reject(new Error(this.reason));
		if (this.state === 'running') return Promise.resolve();
		const started = new Promise<void>((resolve, reject) => this.starters.push({ resolve, reject }));
		if (this.state === 'idle') this.boot();
		return started;
	}

	public async call(fn: PluginFunction, args: unknown[], context: TContext, options: CallOptions = {}): Promise<PluginReply> {
		const { permit } = options;
		// What was started before a revocation that this call was made after ends first
		if (permit !== undefined) this.stop(permit.revocations);
		if (this.state === 'closed') throw new PluginNotRun('unavailable', 'the plugin host is closing');
		if (permit !== undefined && permit.revocations < this.level) throw new PluginNotRun('revoked', 'the approval this call was made under was revoked');
		const kind = options.kind ?? 'user';
		const generation = this.generation;
		const stopped = () => new PluginNotRun(this.state === 'closed' ? 'unavailable' : 'revoked', 'the plugin was stopped');
		for (let round = 1; ; round++) {
			if (this.state === 'failed') throw new PluginNotRun('unavailable', this.reason);
			if (this.state === 'idle') this.boot();
			const running = this.state === 'running';
			const taken = running && round === 1 ? this.take(kind) : null;
			const instance = taken ?? await this.wait(kind, running
				? { ms: options.waitMs ?? BUDGET.runner.call.waitMs, why: 'busy', message: 'every instance is busy' }
				: { ms: options.prepareWaitMs ?? this.times.prepareWaitMs, why: 'preparing', message: 'the plugin is not ready yet' }, round > 1);
			// Stopped between being given an instance and coming here
			if (generation !== this.generation) throw stopped();
			// One that waited reads the approval again
			const reply = await this.run(instance, fn, args, context, options.runMs ?? this.times.elapsedMs.call, permit, taken === null);
			if (reply !== 'outdated') return reply;
			if (isUrgent(kind)) throw new PluginNotRun('host', 'the call could not be started before its permit ended');
			// An event and a timer are not lost: they go first again
			await this.rest(this.environmentPause(round));
			if (generation !== this.generation) throw stopped();
			if (options.until !== undefined && performance.now() >= options.until) throw new PluginNotRun('host', 'the call could not be started before its permit ended');
		}
	}

	public reset(): void {
		if (this.state !== 'failed') return;
		this.state = 'idle';
		this.forgetFailures();
		this.tell(() => this.plugin.onFailure(null));
	}

	public stop(revocations?: number): void {
		if (this.state === 'closed') return;
		if (revocations !== undefined) {
			if (revocations <= this.level) return;
			this.level = revocations;
			// Nothing was started
			if (this.state === 'idle') return;
		}
		this.state = 'idle';
		this.forgetFailures();
		this.halt('revoked', 'the plugin was stopped');
		this.tell(() => this.plugin.onFailure(null));
	}

	public async close(): Promise<void> {
		const session = this.session;
		this.state = 'closed';
		this.halt('unavailable', 'the plugin host is closing');
		await Promise.all([this.attempting, session?.gone]);
	}

	//#endregion

	//#region Waiting

	/** Resolves with a place in an instance; rejects with `PluginNotRun`. `limit` holds only for the urgent */
	private wait(kind: CallKind, limit: { ms: number; why: PluginNotRun['why']; message: string }, first = false): Promise<Instance> {
		const urgent = isUrgent(kind);
		// While it is tried again after a failure of the machine, the one who waited is told to ask again
		const why = (): PluginNotRun['why'] => limit.why === 'preparing' && this.environmentFailures > 0 ? 'busy' : limit.why;
		return new Promise((resolve, reject) => {
			if (urgent && limit.ms <= 0) {
				reject(new PluginNotRun(why(), limit.message));
				return;
			}
			let timer: NodeJS.Timeout | undefined;
			const waiter: Waiter = {
				kind,
				give: instance => {
					clearTimeout(timer);
					resolve(instance);
				},
				fail: (why, message) => {
					clearTimeout(timer);
					reject(new PluginNotRun(why, message));
				},
			};
			if (urgent) {
				timer = setTimeout(() => {
					this.queue.splice(this.queue.indexOf(waiter), 1);
					waiter.fail(why(), limit.message);
				}, limit.ms);
			}
			if (first) this.queue.unshift(waiter);
			else this.queue.push(waiter);
			// Free places go to who waits, in this order
			this.admit();
		});
	}

	/** Waits `ms`, or until this generation ends */
	private rest(ms: number): Promise<void> {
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
	 * Whether another call may be put into the instance: the one place that decides it. Every kind is treated alike
	 * here; what differs between them is whether they wait
	 */
	private accepts(instance: Instance, _kind: CallKind): boolean {
		return instance.active < instance.limit && instance.calls + instance.active < this.times.recycleAfterCalls;
	}

	/** A place taken in an instance, or null when none accepts */
	private take(kind: CallKind): Instance | null {
		const instance = [...this.session?.instances ?? []].find(found => this.accepts(found, kind));
		if (instance === undefined) return null;
		instance.active++;
		return instance;
	}

	/** Gives free places to who has waited longest */
	private admit(): void {
		while (this.state === 'running' && this.queue.length > 0) {
			const instance = this.take(this.queue[0].kind);
			if (instance === null) return;
			this.queue.shift()!.give(instance);
		}
	}

	/**
	 * Frees the place of a call that is over, whatever it answered; an instance not to be used again is replaced.
	 * A call whose code did not start (`ran` false) is not counted among those the instance has served
	 */
	private vacate(session: Session<TContext>, instance: Instance, trapped: boolean, ran: boolean): void {
		instance.active--;
		if (ran) instance.calls++;
		if (!session.alive || !session.instances.has(instance)) return;
		// One that trapped goes at once; one that has served its calls when the last of them is over, since its memory
		// never shrinks
		if (!trapped && !(instance.calls >= this.times.recycleAfterCalls && instance.active === 0)) {
			this.admit();
			return;
		}
		session.instances.delete(instance);
		this.drop(session, instance.inst);
		this.replace(session);
	}

	//#endregion

	//#region The life of the process

	private boot(): void {
		this.state = 'starting';
		this.tell(() => this.plugin.onPreparing(true));
		this.attempting = this.attempt(this.generation);
	}

	private async attempt(generation: number): Promise<void> {
		try {
			const signal = this.preparing.signal;
			await this.serve(await this.plugin.prepare(signal), generation);
		} catch (err) {
			if (generation === this.generation) this.failed('environment', `the plugin process could not be started: ${messageOf(err)}`);
		}
	}

	private async serve(prepared: Preparation, generation: number): Promise<void> {
		if (generation !== this.generation) {
			if (prepared.ok) await prepared.code.file.close();
			return;
		}
		if (!prepared.ok) {
			if (prepared.final === true) this.giveUp(prepared.reason);
			else this.failed(prepared.counted === true ? 'counted' : 'environment', prepared.reason);
			return;
		}
		const { code } = prepared;
		let session: Session<TContext>;
		try {
			const limits = sidecarLimitArguments(this.plugin.instanceMiB);
			if (!limits.ok) {
				this.giveUp(limits.problem);
				return;
			}
			const child = startExecutor(code.binary,
				['serve', '--fd', '3', '--code-fd', '4', '--code-sha256', code.sha256, ...limits.args],
				['ignore', 'ignore', 'pipe', 'pipe', code.file.fd]);
			session = this.open(child, code, generation);
		} finally {
			// The child has its own copy by now
			await code.file.close();
		}
		try {
			await this.load(session, generation);
		} catch (err) {
			// A process that ended is reported by its end
			if (!session.alive || generation !== this.generation) return;
			// Revoked in the database and not told of it here: everything ends, nothing is counted
			if (err instanceof NoPermit) return this.stop();
			const blame = err instanceof NotMade ? err.blame : 'counted';
			this.end(session, messageOf(err));
			this.failed(blame, messageOf(err));
		}
	}

	/** Waits for `ready` and makes the instances. What fails here ends the process */
	private async load(session: Session<TContext>, generation: number): Promise<void> {
		let timer: NodeJS.Timeout | undefined;
		const late = new Promise<null>(resolve => {
			timer = setTimeout(() => resolve(null), this.times.readyMs);
			session.timers.add(timer);
		});
		const ready = await Promise.race([session.ready, late, session.gone.then(() => null)]);
		clearTimeout(timer);
		if (!session.alive || generation !== this.generation) return;
		if (ready === null) throw new NotMade('counted', `it did not say \`ready\` within ${this.times.readyMs}ms`);
		if (ready.compatibility !== session.code.compatibility) throw new NotMade('environment', 'it reads code of another compatibility than the code was made for');
		if (ready.refused.length > 0) {
			// As the other runner: what asks for what the host does not give is not run
			this.giveUp(shownText(`the component cannot be instantiated with what the host provides: ${ready.refused.join(', ')}`), 'it cannot be instantiated');
			return;
		}
		if (ready.vmDataKiB !== null && ready.vmDataKiB > BUDGET.runner.process.baseMiB * 1024) {
			this.tell(() => this.plugin.warn(`the plugin process takes ${ready.vmDataKiB} KiB of data before any instance, more than the ${BUDGET.runner.process.baseMiB} MiB counted for it`));
		}
		this.watch(session);
		const limits = sidecarLimitArguments(this.plugin.instanceMiB);
		const count = limits.ok ? Number(limits.args[limits.args.indexOf('--instances') + 1]) : 0;
		for (let i = 0; i < count; i++) {
			session.instances.add(await this.createInstance(session));
			if (!session.alive || generation !== this.generation) return;
		}
		this.ran(session);
	}

	/** The process is ready for calls: who waited gets an instance; a user that finds none is told it is busy */
	private ran(session: Session<TContext>): void {
		this.state = 'running';
		this.environmentFailures = 0;
		const marking = setInterval(() => void session.code.markUsed().catch(() => {}), this.times.markUsedMs);
		marking.unref();
		session.timers.add(marking);
		this.tell(() => this.plugin.onTrouble(null));
		this.tell(() => this.plugin.onPreparing(false));
		for (const starter of this.starters.splice(0)) starter.resolve();
		this.admit();
		for (const waiter of this.queue.filter(found => isUrgent(found.kind))) {
			this.queue.splice(this.queue.indexOf(waiter), 1);
			waiter.fail('busy', 'every instance is busy');
		}
	}

	/** Ends everything of this generation, for `stop` and `close`. What runs ends as a call that trapped */
	private halt(why: PluginNotRun['why'], message: string): void {
		this.generation++;
		this.preparing.abort();
		this.preparing = new AbortController();
		clearTimeout(this.restart);
		for (const waiter of this.queue.splice(0)) waiter.fail(why, message);
		for (const starter of this.starters.splice(0)) starter.reject(new Error(message));
		if (this.session !== null) this.end(this.session, message);
		for (const wake of [...this.sleepers]) wake();
		this.tell(() => this.plugin.onTrouble(null));
		this.tell(() => this.plugin.onPreparing(false));
	}

	private forgetFailures(): void {
		this.tally.forget();
		this.environmentFailures = 0;
	}

	/** Counts a failure that is the plugin's or the process's; which limit is reached when there are too many */
	private tooMany(reason: string): string | null {
		this.tell(() => this.plugin.onTrouble(reason));
		return this.tally.add();
	}

	private backoff(): number {
		const { backoffMs } = this.times;
		return backoffMs[Math.min(this.tally.streak(), backoffMs.length) - 1] ?? 0;
	}

	/** Whose fault a failure is that would be counted. That it cannot be asked is not the plugin's */
	private async blame(): Promise<Blame> {
		try {
			return await this.plugin.serverTrouble?.() === true ? 'environment' : 'counted';
		} catch {
			return 'environment';
		}
	}

	/** The process is gone or not to be used: it is started again, unless it is given up */
	private failed(blame: Blame, reason: string): void {
		if (this.state === 'closed' || this.state === 'failed' || this.state === 'idle') return;
		const shown = shownText(reason);
		for (const starter of this.starters.splice(0)) starter.reject(new Error(shown));
		if (blame === 'environment' || this.plugin.serverTrouble === undefined) return this.settle(blame, shown);
		// Nothing is started again before it is known whose fault this was
		this.state = 'pausing';
		this.tell(() => this.plugin.onTrouble(shown));
		const generation = this.generation;
		void this.blame().then(found => {
			if (generation === this.generation && this.state === 'pausing') this.settle(found, shown);
		});
	}

	/** Counts a failure or not, and starts again or gives up */
	private settle(blame: Blame, shown: string): void {
		let pause: number;
		if (blame === 'counted') {
			this.environmentFailures = 0;
			const limit = this.tooMany(shown);
			if (limit !== null) {
				this.giveUp(shown, limit);
				return;
			}
			pause = this.backoff();
		} else {
			pause = this.environmentPause(++this.environmentFailures);
			this.tell(() => this.plugin.onTrouble(shown));
		}
		this.startAgain(pause);
	}

	/** Before the `nth` try in a row after what the machine is to blame for */
	private environmentPause(nth: number): number {
		return Math.min(this.times.environmentFirstPauseMs * 2 ** (nth - 1), this.times.environmentPauseMs);
	}

	/** After a pause, unless this generation is over */
	private startAgain(pause: number): void {
		this.state = 'pausing';
		const generation = this.generation;
		clearTimeout(this.restart);
		this.restart = setTimeout(() => {
			if (generation !== this.generation || this.state !== 'pausing') return;
			this.state = 'starting';
			this.attempting = this.attempt(generation);
		}, pause);
		this.restart.unref();
	}

	private giveUp(reason: string, halted?: string): void {
		if (this.state === 'closed' || this.state === 'failed') return;
		this.state = 'failed';
		this.reason = shownText(reason);
		clearTimeout(this.restart);
		if (this.session !== null) this.end(this.session, this.reason);
		for (const waiter of this.queue.splice(0)) waiter.fail('unavailable', this.reason);
		for (const starter of this.starters.splice(0)) starter.reject(new Error(this.reason));
		this.tell(() => this.plugin.onTrouble(null));
		this.tell(() => this.plugin.onFailure(this.reason, halted));
		this.tell(() => this.plugin.onPreparing(false));
	}

	/** Every word to the host goes through here: a listener that throws must not end the server */
	private tell(word: () => void): void {
		try {
			word();
		} catch (err) {
			try {
				this.plugin.warn(`a listener of the plugin process failed: ${messageOf(err)}`);
			} catch {
				// Nothing is left to tell it to
			}
		}
	}

	//#endregion

	//#region One process

	private open(child: ChildProcess, code: MachineCode, generation: number): Session<TContext> {
		const now = performance.now();
		let gone!: () => void;
		let sayReady!: Session<TContext>['sayReady'];
		const session: Session<TContext> = {
			child,
			channel: child.stdio?.[3] as Duplex,
			code,
			alive: true,
			ready: new Promise(said => sayReady = said),
			sayReady: message => sayReady(message),
			saidReady: false,
			instances: new Set(),
			creating: new Map(),
			requests: new Map(),
			answering: new Set(),
			allowance: {
				stale: budget(this.times.staleFramesPerSecond, now),
				stderrBytes: budget(this.times.stderrBytesPerSecond, now),
				fragments: budget(this.times.fragmentsPerSecond, now),
			},
			wallet: wallet(this.times.threadUsPerSecond, now),
			restingSince: null,
			restedMs: 0,
			releases: new Set(),
			revocations: null,
			drain: () => 0,
			ping: null,
			pings: 0,
			timers: new Set(),
			createTimeouts: 0,
			stderr: Buffer.alloc(0),
			gone: new Promise<void>(done => gone = done),
		};
		this.session = session;
		child.stderr?.on('error', () => {});
		// Read to its end, the end of it kept: a full pipe would stop the process
		child.stderr?.on('data', (piece: Buffer) => {
			session.stderr = Buffer.concat([session.stderr, piece]).subarray(-this.times.stderrBytes);
			if (session.alive && !session.allowance.stderrBytes.take(piece.length, performance.now())) this.violation(session, 'more standard error in a second than allowed');
		});
		const over = (how: { exit: number | null; signal: NodeJS.Signals | null }) => {
			gone();
			if (session.alive && generation === this.generation) this.ended(session, how);
		};
		// `close` comes after the standard error was read
		child.once('close', (exit, signal) => over({ exit, signal }));
		child.on('error', err => {
			if (child.pid !== undefined) return;
			session.stderr = Buffer.from(err.message);
			over({ exit: null, signal: null });
		});
		if (session.channel === undefined || session.channel === null) {
			this.end(session, 'it was not started');
			this.failed('environment', 'the plugin process was not started');
			return session;
		}
		this.read(session);
		return session;
	}

	/** The process ended by itself: this server did not end it */
	private ended(session: Session<TContext>, { exit, signal }: { exit: number | null; signal: NodeJS.Signals | null }): void {
		// Its last part: the reason is what was said last, and a text that is shown is cut at its end
		const said = session.stderr.toString().trim().slice(-this.times.reasonChars);
		const reason = shownText(`the plugin process ended ${signal === null ? `with status ${exit}` : `by ${signal}`}: ${said}`);
		const loading = !session.saidReady;
		this.end(session, reason);
		if (signal === 'SIGKILL' || signal === 'SIGTERM' || signal === 'SIGINT' || signal === 'SIGHUP' || (exit === null && signal === null)) {
			// Killed from outside, mostly for memory or as the server is ended (a component cannot send itself these); or never started
			this.failed('environment', reason);
		} else if (loading && exit === 1) {
			const generation = this.generation;
			this.state = 'starting';
			this.attempting = this.plugin.serveFailed({ sha256: session.code.sha256 }, reason, this.preparing.signal)
				.then(prepared => this.serve(prepared, generation))
				.catch((err: unknown) => {
					if (generation === this.generation) this.failed('environment', `the plugin process could not be started: ${messageOf(err)}`);
				});
		} else {
			this.failed('counted', reason);
		}
	}

	/** Kills the process and ends whatever waits for it. Calls that were sent may have run: they end as trapped */
	private end(session: Session<TContext>, reason: string): void {
		if (!session.alive) return;
		session.alive = false;
		if (this.session === session) this.session = null;
		for (const timer of session.timers) clearTimeout(timer);
		killExecutor(session.child);
		session.channel?.destroy();
		for (const instance of session.instances) this.endCalls(session, instance.inst, reason);
		for (const request of [...session.requests.values()]) this.endCalls(session, request.inst, reason);
		session.instances.clear();
		for (const answered of [...session.creating.values()]) answered(null);
		for (const release of [...session.releases]) release();
	}

	/** Every call of one instance ends here */
	private endCalls(session: Session<TContext>, inst: number, reason: string): void {
		for (const request of [...session.requests.values()]) {
			if (request.inst === inst) request.settle({ ok: false, trap: true, error: `the plugin process failed: ${reason}` });
		}
	}

	/** The process broke a rule of the channel or a limit: it is killed, which counts */
	private violation(session: Session<TContext>, what: string): void {
		if (!session.alive) return;
		this.broken(session, `the plugin process broke a rule: ${what}`);
	}

	private broken(session: Session<TContext>, reason: string): void {
		this.end(session, reason);
		this.failed('counted', reason);
	}

	/** Pings it, so that one that no longer answers is noticed */
	private watch(session: Session<TContext>): void {
		// While it is not read from, it is this server that keeps the answer waiting
		const overdue = () => session.restingSince === null && session.ping !== null && performance.now() - session.ping.sentAt > this.times.pingTimeoutMs;
		let looked = performance.now();
		const timer = setInterval(() => {
			if (!session.alive) return;
			// A look that comes late says that this server did not run: that is not time in which the process did not answer
			const now = performance.now();
			if (session.ping !== null) session.ping.sentAt = Math.min(now, session.ping.sentAt + Math.max(0, now - looked - this.times.pingEveryMs));
			looked = now;
			if (overdue()) {
				// Answers that arrived while this event loop was busy are read first
				setImmediate(() => setImmediate(() => {
					if (session.alive && overdue()) this.broken(session, `the plugin process did not answer for ${this.times.pingTimeoutMs}ms`);
				}));
			} else {
				this.ping(session);
			}
		}, this.times.pingEveryMs);
		timer.unref();
		session.timers.add(timer);
	}

	private ping(session: Session<TContext>): void {
		if (session.ping !== null) return;
		session.ping = { n: ++session.pings, sentAt: performance.now() };
		this.send(session, { t: 'ping', n: session.ping.n });
	}

	/** The one way out to the process. False when the frame cannot be sent, and then nothing is */
	private send(session: Session<TContext>, message: Record<string, unknown>): boolean {
		const maxBytes = BUDGET.runner.process.frameKiB * 1024;
		const frame = encode(message, maxBytes);
		// NOTE: an answer of the host takes the server's thread by its size, also one that is too large to be sent
		if (message.t === 'hostReply' && session.alive) {
			const items = Array.isArray(message.value) ? message.value.length : 0;
			this.spend(session, this.times.kiBUs * (frame?.length ?? maxBytes) / 1024 + this.times.itemUs * items);
		}
		if (frame === null) return false;
		if (!session.alive) return true;
		session.channel.write(frame);
		if (session.channel.writableLength > pendingLimits(session.instances.size).writeBytes) this.violation(session, 'it does not take what is sent to it');
		return true;
	}

	/** Takes the estimated time from the process's share; one that owes is not read from until it does not */
	private spend(session: Session<TContext>, us: number): void {
		session.wallet.spend(us, performance.now());
		if (session.restingSince === null) this.pace(session);
	}

	/**
	 * Stops reading from a process that owes, until it does not, and then takes what was held in order. What it
	 * writes meanwhile waits in the channel, and then it does.
	 * NOTE: how long it still owes is read once: a second reading is a moment later, and could find nothing owed
	 * where the first found something, so that no timer would be set and the rest would never end
	 */
	private pace(session: Session<TContext>): void {
		if (!session.alive) return;
		const now = performance.now();
		const ms = session.wallet.owedMs(now);
		if (ms > 0) {
			if (session.restingSince === null) {
				session.restingSince = now;
				session.channel.pause();
				if (now - this.restSaidAt >= 60_000) {
					this.restSaidAt = now;
					this.tell(() => this.plugin.onSlowed === undefined
						? this.plugin.warn('the plugin takes more of the server than its share: its process is read more slowly')
						: this.plugin.onSlowed());
				}
			}
			const timer = setTimeout(() => {
				session.timers.delete(timer);
				this.pace(session);
			}, ms);
			session.timers.add(timer);
			return;
		}
		if (session.restingSince === null) return;
		// The time it was not read from is not time in which it did not answer
		if (session.ping !== null) session.ping.sentAt += now - Math.max(session.restingSince, session.ping.sentAt);
		session.restedMs += now - session.restingSince;
		session.restingSince = null;
		session.drain();
		if (session.alive && session.restingSince === null) session.channel.resume();
	}

	/**
	 * Calls `own` once `ms` have passed in which the process was read from: what it answers meanwhile is not read while
	 * it rests. `whole` is called instead when `wholeMs` of the clock are over before that. Returns what stops both
	 */
	private limit(session: Session<TContext>, ms: number, wholeMs: number, own: () => void, whole: () => void): () => void {
		const rested = (now: number): number => session.restedMs + (session.restingSince === null ? 0 : now - session.restingSince);
		const began = performance.now();
		const restedBefore = rested(began);
		let timer: NodeJS.Timeout;
		const arm = (delay: number): void => {
			timer = setTimeout(look, delay);
			session.timers.add(timer);
		};
		const look = (): void => {
			session.timers.delete(timer);
			const now = performance.now();
			const left = ms - (now - began - (rested(now) - restedBefore));
			if (left <= 0) return own();
			if (now - began >= wholeMs) return whole();
			// Not sooner than 10ms: while it rests, what is left does not get less
			arm(Math.max(10, Math.min(left, wholeMs - (now - began))));
		};
		arm(Math.min(ms, wholeMs));
		return () => {
			clearTimeout(timer);
			session.timers.delete(timer);
		};
	}

	private read(session: Session<TContext>): void {
		// Pieces are joined only when a whole frame is there, so the work is proportional to the bytes
		let pieces: Buffer[] = [];
		let held = 0;
		let wanted = 4;
		session.channel.on('error', () => {});
		session.drain = () => {
			let taken = 0;
			// SAFETY: nothing a process sends may throw its way out of here and end Node
			try {
				if (held < wanted) return taken;
				const all = pieces.length === 1 ? pieces[0] : Buffer.concat(pieces, held);
				let at = 0;
				for (;;) {
					wanted = 4;
					// What is left is taken when the process has rested
					if (session.restingSince !== null || all.length - at < 4) break;
					const length = all.readUInt32LE(at);
					if (length > BUDGET.runner.process.frameKiB * 1024) {
						this.violation(session, `a frame of ${length} bytes, over the limit`);
						return taken;
					}
					if (all.length - at - 4 < length) {
						wanted = 4 + length;
						break;
					}
					this.accept(session, all.subarray(at + 4, at + 4 + length));
					at += 4 + length;
					taken++;
					if (!session.alive) return taken;
				}
				const rest = all.subarray(at);
				pieces = rest.length === 0 ? [] : [rest];
				held = rest.length;
			} catch (err) {
				this.violation(session, `a frame that cannot be read: ${messageOf(err).slice(0, 200)}`);
			}
			return taken;
		};
		session.channel.on('data', (piece: Buffer) => {
			if (!session.alive) return;
			pieces.push(piece);
			held += piece.length;
			// A read that ends no frame costs a turn of the event loop for nothing
			if (session.drain() === 0 && session.alive && session.restingSince === null && !session.allowance.fragments.take(1, performance.now())) {
				this.violation(session, 'more pieces of unfinished frames in a second than allowed');
			}
		});
	}

	/** One whole frame: looked at, parsed and checked before anything of it is used, and paid for */
	private accept(session: Session<TContext>, body: Buffer): void {
		const began = performance.now();
		const shape = shapeProblem(body, this.times.jsonDepth, this.times.jsonValues);
		if (shape !== null) return this.violation(session, `a frame ${shape}`);
		const checked = check(JSON.parse(body.toString('utf8')), this.nextId, this.times);
		if (!checked.ok) return this.violation(session, checked.problem);
		// What opening it took, when that is more than the estimate by its length: a frame of very many keys takes several times it
		this.spend(session, Math.max(this.times.frameUs + this.times.kiBUs * (4 + body.length) / 1024, (performance.now() - began) * 1_000));
		this.receive(session, checked.message);
	}

	/** A frame about what is over, such as the late answer of a call that was given up */
	private stale(session: Session<TContext>): void {
		if (!session.allowance.stale.take(1, performance.now())) this.violation(session, 'more frames about calls that are over than allowed');
	}

	private receive(session: Session<TContext>, message: ExecutorMessage): void {
		switch (message.t) {
			case 'ready':
				if (session.saidReady) return this.violation(session, 'a second `ready`');
				session.saidReady = true;
				session.sayReady(message);
				return;
			case 'pong':
				if (session.ping?.n === message.n) session.ping = null;
				return;
			case 'created':
			case 'createFailed': {
				const answered = session.creating.get(message.inst);
				return answered === undefined ? this.stale(session) : answered(message);
			}
			case 'host': {
				// Every one is paid for, also one of a call that is over: each takes the server's thread
				const items = message.args.reduce<number>((sum, arg) => sum + (Array.isArray(arg) ? Math.min(arg.length, BUDGET.output.listItems) : 0), 0);
				// What an event carries is also sent on by the server, and taken in by it again
				const sentOn = message.method.startsWith('events.') ? message.args.reduce<number>((sum, arg) => sum + (typeof arg === 'string' ? arg.length : 0), 0) : 0;
				const values = argumentValues(message.method, message.args, BUDGET.output.message);
				this.spend(session, callPrice(message.method, this.times) + this.times.itemUs * (items + values) + this.times.kiBUs * sentOn / 1024);
				void this.answer(session, message).catch((err: unknown) => this.violation(session, `its call could not be answered: ${messageOf(err).slice(0, 200)}`));
				return;
			}
			case 'log': {
				const { logMessageChars, logAttributeChars } = BUDGET.runner.instance;
				const attributes = message.attributes !== null && message.attributes.length <= logAttributeChars ? message.attributes : undefined;
				this.spend(session, this.times.callUs + this.times.itemUs * jsonValues(attributes ?? '', BUDGET.output.message));
				const request = session.requests.get(message.id);
				if (request === undefined) return this.stale(session);
				// NOTE: the executor sends no more: one that does could fill the server's log
				if (++request.logLines > BUDGET.runner.instance.logLines) return this.violation(session, 'more lines of log in one request than allowed');
				this.tell(() => this.plugin.guestLog(request.context, message.level, message.message.slice(0, logMessageChars), attributes));
				return;
			}
			case 'done': {
				const request = session.requests.get(message.id);
				if (request === undefined) return this.stale(session);
				if (message.droppedLogs > 0) {
					this.tell(() => this.plugin.guestLog(request.context, 'warn', `${message.droppedLogs} more lines of this call were not logged`, undefined));
				}
				if (message.why === 'stale') return request.outdated();
				if (message.why === 'refused') {
					const why = shownText(String(message.error));
					this.tell(() => this.plugin.warn(`the plugin process refused a call: ${why}`));
					return request.refuse('host', `the plugin process refused the call: ${why}`);
				}
				// The server parses the answer of an endpoint
				if (typeof message.value === 'string') this.spend(session, this.times.itemUs * jsonValues(message.value, BUDGET.output.result));
				return request.settle(message.ok ? { ok: true, value: message.value } : { ok: false, error: message.error, trap: message.trap });
			}
		}
	}

	private async answer(session: Session<TContext>, message: Extract<ExecutorMessage, { t: 'host' }>): Promise<void> {
		const request = session.requests.get(message.id);
		if (request === undefined || request.inst !== message.inst) return this.stale(session);
		if (++request.hostCalls > this.times.hostCallsPerRequest) {
			request.settle({ ok: false, trap: true, error: 'too many calls to the host in one request' });
			return;
		}
		if (session.answering.size >= pendingLimits(session.instances.size).hostCalls) return this.violation(session, 'more calls to the host at once than allowed');
		if (session.answering.has(message.call)) return this.violation(session, 'a call number that is still being answered');
		session.answering.add(message.call);
		let ok = true;
		let value: unknown;
		try {
			// Who the call is for is taken from the record of this server, never from the frame
			value = await this.plugin.hostCall(request.context, message.method, message.args);
		} catch (err) {
			if (!(err instanceof PluginHostError)) this.tell(() => this.plugin.onHostFailure(message.method, err));
			ok = false;
			value = err instanceof PluginHostError ? err.message : 'the host could not do this';
			// What was asked of the servers behind it was done, so it costs what the answer would have
			const asAnswered = err instanceof PluginHostError ? err.asAnswered : undefined;
			if (asAnswered !== undefined) this.spend(session, this.times.itemUs * asAnswered.items + this.times.kiBUs * asAnswered.bytes / 1024);
		}
		session.answering.delete(message.call);
		// The server read, and for `getLite` packed, each user that the answer has
		const userUs = message.method === 'users.getLite' ? this.times.packedUserUs : message.method === 'users.visibleToCaller' ? this.times.foundUserUs : 0;
		if (ok && userUs > 0 && Array.isArray(value)) this.spend(session, userUs * value.length);
		if (!this.send(session, { t: 'hostReply', call: message.call, ok, value })) {
			this.send(session, { t: 'hostReply', call: message.call, ok: false, value: 'the answer of the host is too large' });
		}
	}

	//#endregion

	//#region Instances and calls

	private drop(session: Session<TContext>, inst: number): void {
		this.send(session, { t: 'drop', inst });
		// What comes before the `pong` may be of the dropped instance; none comes after it
		this.ping(session);
		this.endCalls(session, inst, 'the instance was dropped');
	}

	/** One instance, after its `init` passed. Rejects with `NotMade`, or `NoPermit` when the approval is not there */
	private async createInstance(session: Session<TContext>): Promise<Instance> {
		// Nothing would answer, and the timer of an ended process is not cleared by anything any more
		if (!session.alive) throw new NotMade('counted', 'the plugin process is gone');
		const ms = this.times.elapsedMs.create;
		const wholeMs = this.times.createWholeMs;
		const instance = await this.begin(session, async (permit): Promise<Instance | 'outdated'> => {
			// A number of its own for every try: the process is done with the one it did not start
			const instance: Instance = { inst: ++this.nextId, calls: 0, active: 0, limit: 1 };
			const answer = await new Promise<Extract<ExecutorMessage, { t: 'created' | 'createFailed' }> | 'late' | 'held' | null>(resolve => {
				const stop = this.limit(session, ms, wholeMs, () => resolve('late'), () => resolve('held'));
				session.creating.set(instance.inst, found => {
					stop();
					resolve(found);
				});
				this.send(session, { t: 'create', inst: instance.inst, deadline: earlier(permit.endsAt, deadlineIn(wholeMs)) });
			});
			session.creating.delete(instance.inst);
			if (answer === null || !session.alive) throw new NotMade('counted', 'the plugin process is gone');
			if (answer === 'held') {
				this.drop(session, instance.inst);
				throw new NotMade('environment', `an instance was not made within ${wholeMs}ms, the time the process was made to wait included`);
			}
			if (answer === 'late') {
				this.drop(session, instance.inst);
				// Counted in a row: an instance that was made starts the count over
				const reason = `an instance was not made within ${ms}ms`;
				if (++session.createTimeouts >= this.times.createTimeouts) this.broken(session, `the plugin process did not answer \`create\` ${session.createTimeouts} times`);
				throw new NotMade('counted', reason);
			}
			if (answer.t === 'createFailed') {
				this.send(session, { t: 'drop', inst: instance.inst });
				if (answer.why === 'stale') return 'outdated';
				// Too little memory is not the plugin's doing; neither is a refusal of the process
				const environment = answer.why !== 'failed' || answer.error.includes('Cannot allocate memory');
				if (answer.why === 'refused') this.tell(() => this.plugin.warn(`the plugin process refused an instance: ${shownText(answer.error)}`));
				throw new NotMade(environment ? 'environment' : 'counted', shownText(`no instance could be made: ${answer.error}`));
			}
			return instance;
		});
		session.createTimeouts = 0;
		try {
			let context: TContext;
			try {
				context = await this.contextOfInit(session);
			} catch (err) {
				throw new NotMade('environment', shownText(`what \`init\` is given could not be read: ${messageOf(err)}`));
			}
			let reply: PluginReply;
			try {
				reply = await this.begin(session, permit => this.exchange(session, instance.inst, 'init', [], context, this.times.elapsedMs.init, permit, this.times.initWholeMs));
			} catch (err) {
				if (err instanceof NoPermit || err instanceof NotMade) throw err;
				throw new NotMade(err instanceof PluginNotRun ? 'environment' : 'counted', shownText(`init failed: ${messageOf(err)}`));
			}
			if (!reply.ok) throw new NotMade('counted', shownText(`init failed: ${typeof reply.error === 'string' ? reply.error : JSON.stringify(reply.error)}`));
			return instance;
		} catch (err) {
			this.drop(session, instance.inst);
			throw err;
		}
	}

	/**
	 * Starts code with a permit that is read for it, and again while the process finds the permit ended. That the
	 * machine takes longer than a permit lasts is not the plugin's doing: it is not counted and the process goes on,
	 * tried again after a pause. Rejects with `NoPermit` when the approval is not there
	 */
	private async begin<TStarted>(session: Session<TContext>, start: (permit: Permit) => Promise<TStarted | 'outdated'>): Promise<TStarted> {
		for (let round = 1; ; round++) {
			for (let i = 0; i < PERMIT_TRIES; i++) {
				let permit: Permit;
				try {
					permit = await this.permit(session);
				} catch (err) {
					// Not read: as what `init` is given that cannot be read
					if (err instanceof NoPermit && err.why === 'host') throw new NotMade('environment', shownText(err.message));
					throw err;
				}
				const started = await start(permit);
				if (started !== 'outdated') return started;
			}
			this.tell(() => this.plugin.onTrouble('the plugin process could not start its code before the permit ended'));
			await this.rest(this.environmentPause(round));
			if (!session.alive) throw new NotMade('counted', 'the plugin process is gone');
		}
	}

	/**
	 * A permit under which code may start in this process: `given` while it lasts, else read now. Rejects with
	 * `NoPermit`, or `NotMade` when the process is gone meanwhile
	 */
	private async permit(session: Session<TContext>, given?: Permit): Promise<Permit> {
		const permit = await validPermit(() => this.within(session, () => this.plugin.readPermit()), given);
		if (!session.alive) throw new NotMade('counted', 'the plugin process is gone');
		if (permit.revocations < this.level) throw new NoPermit('revoked', 'the approval was revoked');
		// Revoked and approved again without this process having heard of it: what runs is of the old approval
		if (session.revocations !== null && permit.revocations !== session.revocations) {
			this.stop(permit.revocations);
			throw new NoPermit('revoked', 'the approval was revoked and given again');
		}
		session.revocations = permit.revocations;
		this.level = permit.revocations;
		return permit;
	}

	/** What `init` is given */
	private contextOfInit(session: Session<TContext>): Promise<TContext> {
		return this.within(session, () => this.plugin.systemContext());
	}

	/** What the server reads from its database, waited for no longer than `contextMs`, nor than the process lasts */
	private within<TRead>(session: Session<TContext>, read: () => Promise<TRead>): Promise<TRead> {
		return new Promise((resolve, reject) => {
			const over = (): void => {
				clearTimeout(timer);
				session.releases.delete(release);
			};
			const release = (): void => {
				over();
				reject(new Error('the plugin process is gone'));
			};
			const timer = setTimeout(() => {
				over();
				reject(new Error(`it did not come within ${this.times.contextMs}ms`));
			}, this.times.contextMs);
			session.releases.add(release);
			read().then(found => {
				over();
				resolve(found);
			}, (err: unknown) => {
				over();
				reject(err);
			});
		});
	}

	/**
	 * Sends one call and waits for its end, no longer than `ms` of the clock. With `wholeMs`, `ms` leaves out the rests
	 * of the process, and one that ends at `wholeMs` instead did not fail by itself (`PluginNotRun`). The code starts
	 * only while `permit` lasts: else `outdated`
	 */
	private exchange(session: Session<TContext>, inst: number, fn: PluginFunction, args: unknown[], context: TContext, ms: number, permit: Permit, wholeMs?: number): Promise<PluginReply | 'outdated'> {
		return new Promise((resolve, reject) => {
			if (!session.alive) {
				reject(new PluginNotRun('host', 'the plugin process ended before the call was sent'));
				return;
			}
			const id = ++this.nextId;
			const over = (): boolean => {
				if (!session.requests.delete(id)) return false;
				stop();
				return true;
			};
			session.requests.set(id, {
				id, inst, context, hostCalls: 0, logLines: 0,
				settle: reply => {
					if (over()) resolve(reply);
				},
				refuse: (why, message) => {
					if (over()) reject(new PluginNotRun(why, message));
				},
				outdated: () => {
					if (over()) resolve('outdated');
				},
			});
			const late = (): void => session.requests.get(id)?.settle({ ok: false, trap: true, error: `call timed out after ${ms}ms` });
			const held = (): void => session.requests.get(id)?.refuse('host', `it did not end within ${wholeMs}ms, the time the process was made to wait included`);
			const stop = this.limit(session, ms, wholeMs ?? ms, late, wholeMs === undefined ? late : held);
			// NOTE: the deadline of the frame is until when the code may start; how long it may run is `stop`
			if (!this.send(session, { t: 'call', id, inst, fn, args, deadline: earlier(permit.endsAt, deadlineIn(wholeMs ?? ms)) })) {
				session.requests.get(id)?.refuse('host', 'the request is too large to be sent');
			}
		});
	}

	/**
	 * A call in an instance that was taken for it; afterwards the instance is given on or replaced. `outdated`: its
	 * code did not start, as every permit read for it had ended before it could. `waited`: the permit that came
	 * with it is not used
	 */
	private async run(instance: Instance, fn: PluginFunction, args: unknown[], context: TContext, ms: number, given: Permit | undefined, waited: boolean): Promise<PluginReply | 'outdated'> {
		const session = this.session;
		if (session === null || !session.instances.has(instance)) throw new PluginNotRun('host', 'the plugin process ended before the call was sent');
		const generation = this.generation;
		const gone = () => new PluginNotRun(generation !== this.generation ? 'revoked' : 'host', 'the plugin process ended before the call was sent');
		let trapped = false;
		let ran = false;
		try {
			let reused = waited ? undefined : given;
			for (let i = 0; i < PERMIT_TRIES; i++) {
				let permit: Permit;
				try {
					permit = await this.permit(session, reused !== undefined && !permitEnded(reused) ? reused : undefined);
				} catch (err) {
					if (generation !== this.generation || (err instanceof NoPermit && err.why === 'revoked')) throw new PluginNotRun('revoked', messageOf(err));
					throw new PluginNotRun('host', messageOf(err));
				}
				if (generation !== this.generation || !session.instances.has(instance)) throw gone();
				const reply = await this.exchange(session, instance.inst, fn, args, context, ms, permit);
				if (reply === 'outdated') {
					reused = undefined;
					continue;
				}
				ran = true;
				trapped = !reply.ok && reply.trap;
				// NOTE: only a call the plugin answered says that it works: the calls of `init` do not
				if (!trapped) this.tally.success();
				return reply;
			}
			return 'outdated';
		} finally {
			this.vacate(session, instance, trapped, ran);
		}
	}

	private replace(session: Session<TContext>, tries = 1): void {
		const generation = this.generation;
		void this.createInstance(session).then(
			instance => {
				if (!session.alive || generation !== this.generation) return;
				session.instances.add(instance);
				this.admit();
			},
			(err: unknown) => {
				if (!session.alive || generation !== this.generation) return;
				// Revoked in the database and not told of it here: not a failure of anything
				if (err instanceof NoPermit) return this.stop();
				const counted = err instanceof NotMade && err.blame === 'counted';
				if (!counted || this.plugin.serverTrouble === undefined) return this.notReplaced(session, err, counted, tries);
				void this.blame().then(found => {
					if (session.alive && generation === this.generation) this.notReplaced(session, err, found === 'counted', tries);
				});
			});
	}

	/** With other instances left the process goes on with fewer, and tries again */
	private notReplaced(session: Session<TContext>, err: unknown, counted: boolean, tries: number): void {
		const generation = this.generation;
		const limit = counted ? this.tooMany(messageOf(err)) : null;
		if (limit !== null) return this.giveUp(messageOf(err), limit);
		if (session.instances.size === 0) {
			this.end(session, messageOf(err));
			// NOTE: a counted failure was counted just above: `failed` would count it a second time
			if (!counted) return this.failed('environment', messageOf(err));
			return this.startAgain(this.backoff());
		}
		const timer = setTimeout(() => {
			session.timers.delete(timer);
			if (session.alive && generation === this.generation) this.replace(session, counted ? 1 : tries + 1);
		}, counted ? this.backoff() : this.environmentPause(tries));
		timer.unref();
		session.timers.add(timer);
	}

	//#endregion
}
