/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Runs the component of one plugin: keeps a pool of instances, gives preparation, `init` and each call a time limit, and
// replaces instances that fail, stop answering or have served many calls (their memory never shrinks). What an
// instance is made of is in compile.ts, and what one does in instance.ts.

import { availableParallelism } from 'node:os';
import { bindThis } from '@/decorators.js';
import { BUDGET } from '../misc/budget.js';
import { messageOf } from '../misc/error.js';
import { pauseMs, within } from '../misc/timing.js';
import { compileComponent, Unfit, type Compiled, type PluginLimits, type PluginPlaces } from './compile.js';
import { FailureTally } from './failures.js';
import { isolatedWorker, PluginInstance, type InstanceHost } from './instance.js';
import { NoPermit, PERMIT_TRIES, validPermit, type Permit, type PermitRead } from './permit.js';
import { PluginNotRun, type CallOptions, type PluginFunction, type PluginReply, type PluginRunner } from './runner.js';
import type { Worker, WorkerOptions } from 'node:worker_threads';

/** Instances of one plugin, each in a worker of its own */
export const POOL_SIZE = Math.min(4, Math.max(2, availableParallelism()));
const CALL_TIMEOUT_MS = 30_000;
const RECYCLE_AFTER_CALLS = 500;

/** What a runtime takes from the server that runs it, and tells it */
export type RuntimeHost<TContext> = InstanceHost<TContext> & {
	systemContext: () => Promise<TContext>;
	/** Told why the plugin cannot run, or null when it may be tried again. `halted`: too many failures, in words */
	onFailure: (reason: string | null, halted?: string) => void;
	/** Told when the first start of the instances begins and ends */
	onPreparing: (preparing: boolean) => void;
	/** Read before code is started, when the permit that came with a call has ended or there is none */
	readPermit: PermitRead;
	/**
	 * True when this server's side is to blame for what has just failed. A failure to start the instances is counted
	 * and tried again until there are too many, unless the machine or a server behind this one is to blame
	 */
	serverTrouble: () => Promise<boolean>;
	/** Why the last start failed while it is still being tried, or null. Calls are not refused because of it */
	onTrouble: (reason: string | null) => void;
};

/** What Node says when the machine lacks something. Only the host's own steps give an error a code */
const MACHINE_CODES = /^(ENOSPC|ENOMEM|EAGAIN|EMFILE|ENFILE|EROFS|EACCES|ERR_WORKER_INIT_FAILED)$/;
const machineError = (error: Error): boolean => [error, error.cause].some(found => MACHINE_CODES.test(String((found as { code?: unknown } | undefined)?.code ?? '')));

type Waiter<TContext> = { resolve: (instance: PluginInstance<TContext>) => void; reject: (error: Error) => void };

export class PluginRuntime<TContext> implements PluginRunner<TContext> {
	private compiled: Promise<Compiled> | null = null;

	/** Raised by `stop`: instances started before it are thrown away */
	private generation = 0;

	private instances: PluginInstance<TContext>[] = [];
	private idle: PluginInstance<TContext>[] = [];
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
	private readonly tally = new FailureTally();
	/** Failures of the machine in a row since it last started */
	private machineFailures = 0;
	/** Between a failure to start instances and the success or giving up: it counts as being prepared */
	private retrying = false;

	/** How often the approval had been revoked when code was first started in this generation; null before that */
	private bound: number | null = null;

	constructor(
		private readonly places: PluginPlaces,
		private readonly limits: PluginLimits,
		private readonly host: RuntimeHost<TContext>,
	) {}

	/** Creates the instances. Rejects when the component cannot be run, and keeps rejecting until `reset`. */
	public start(revocations?: number): Promise<void> {
		if (revocations !== undefined) this.stop(revocations);

		if (this.starting == null) {
			this.host.onPreparing(true);
			const generation = this.generation;
			this.starting = (async () => {
				try {
					while (generation === this.generation && this.instances.length + this.making < POOL_SIZE) await this.add();
					if (generation === this.generation) this.started();
				} catch (err) {
					if (generation === this.generation) {
						if (!(err instanceof NoPermit)) this.fail(err as Error);
						// Revoked in the database and not told of it here: nothing has failed
						else if (err.why === 'revoked') this.stop();
						else {
							// This server's side kept it from starting: it goes on with what was made, and the rest is made later
							this.refill(err);
							if (this.instances.length > 0) return;
							// The next call tries again
							this.starting = null;
						}
					}
					throw err;
				} finally {
					if (!this.retrying) this.host.onPreparing(false);
				}
			})();
			this.starting.catch(() => {});
		}

		return this.starting;
	}

	public async call(fn: PluginFunction, args: unknown[], context: TContext, options: CallOptions = {}): Promise<PluginReply> {
		const { permit } = options;

		// What was started before a revocation that this call was made after ends first
		if (permit !== undefined) {
			this.stop(permit.revocations);
			if (permit.revocations < this.level) throw new PluginNotRun('revoked', 'the approval this call was made under was revoked');
		}

		const urgent = fn === 'handleRequest';
		const generation = this.generation;

		// Without a permit it is as that says. A start that failed and is still tried again is `preparing`
		const notRun = (err: unknown) => new PluginNotRun(
			generation !== this.generation ? 'revoked'
				: err instanceof NoPermit ? err.why
				: this.failed || this.closed ? 'unavailable'
				: 'preparing',
			messageOf(err), { cause: err });

		const asked = performance.now();
		for (let round = 1; ; round++) {
			let instance: PluginInstance<TContext>;
			let waited = round > 1;

			try {
				await this.start();
				if (generation !== this.generation) throw new Error('the plugin was stopped');

				// Before it could wait for an instance: nobody frees one after `close`
				if (this.closed) throw new Error('HoniPlug is closing');

				const free = this.idle.pop();
				waited ||= free === undefined;
				// An event and a timer that are tried again go first
				instance = free ?? await this.nextFree(round > 1, urgent);
			} catch (err) {
				// Refused, not failed: there is nothing to try again here
				if (err instanceof PluginNotRun) throw err;

				// While the instances are tried again, a request waits as long as for a plugin that is being prepared, and
				// an event and a timer are not lost
				const until = urgent ? asked + BUDGET.runner.call.prepareWaitMs : options.until;
				if (!(err instanceof NoPermit) && !this.failed && !this.closed && generation === this.generation
					&& (until === undefined || performance.now() < until)) {
					await (urgent ? this.pause(BUDGET.runner.supervision.backoffMs[0]) : this.rest(round));
					if (generation !== this.generation) throw new PluginNotRun('revoked', 'the plugin was stopped');
					continue;
				}

				// Nothing of this call was given to an instance
				throw notRun(err);
			}

			const reply = await this.runIn(instance, fn, args, context, generation, waited ? undefined : permit, notRun);
			if (reply !== 'outdated') return reply;
			if (urgent) throw new PluginNotRun('host', 'the call could not be started before its permit ended');

			await this.rest(round);
			if (generation !== this.generation) throw new PluginNotRun('revoked', 'the plugin was stopped');
			if (options.until !== undefined && performance.now() >= options.until) throw new PluginNotRun('host', 'the call could not be started before its permit ended');
		}
	}

	/** Forgets a failure, so that the next call tries again (the admin changed something) */
	public reset(): void {
		if (!this.failed) return;
		this.failed = false;
		this.tally.forget();
		this.starting = null;
		this.compiled = null;
		this.host.onFailure(null);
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
		this.host.onTrouble(null);

		const stopped = new Error('the plugin was stopped');
		for (const waiter of this.waiting.splice(0)) waiter.reject(stopped);
		for (const worker of this.workers) void worker.terminate();
		for (const wake of [...this.sleepers]) wake();

		this.instances = [];
		this.idle = [];
		this.host.onFailure(null);
	}

	public async close(): Promise<void> {
		this.closed = true;
		for (const wake of [...this.sleepers]) wake();
		for (const waiter of this.waiting.splice(0)) waiter.reject(new Error('HoniPlug is closing'));
		await Promise.all([...this.workers].map(worker => worker.terminate()));
		this.instances = [];
		this.idle = [];
	}

	/**
	 * A permit under which code may start: `given` while it lasts, else read now. Rejects with `NoPermit`, or
	 * when `generation` is over
	 */
	private async permit(generation: number, given?: Permit): Promise<Permit> {
		const permit = await validPermit(() => within(this.host.readPermit(), BUDGET.runner.supervision.contextMs, 'reading the approval'), given);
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

	/** Waits longer after each round, or until this generation ends */
	private rest(round: number): Promise<void> {
		return this.pause(pauseMs(round));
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

	private async make(generation: number): Promise<void> {
		const instance = await this.spawn();
		try {
			await this.begin(generation, permit => instance.instantiate(permit));

			const context = await this.contextOfInit();
			const reply = await this.begin(generation, permit => instance.run('init', [], context, this.limits.initTimeoutMs, permit));
			if (!reply.ok) throw new Error(`init failed: ${typeof reply.error === 'string' ? reply.error : JSON.stringify(reply.error)}`);
		} catch (err) {
			void instance.terminate();
			throw err;
		}

		if (this.closed || generation !== this.generation) {
			await instance.terminate();
			return;
		}

		instance.calls = 0;
		this.instances.push(instance);
		this.release(instance);
	}

	/** An instance that has loaded everything but has not run any code of the plugin yet */
	private async spawn(): Promise<PluginInstance<TContext>> {
		const generation = this.generation;
		this.compiled ??= within(
			compileComponent(this.places, this.limits, this.startWorker, () => generation !== this.generation),
			this.limits.prepareTimeoutMs, 'preparation');

		const compiled = await this.compiled;
		if (this.closed) throw new Error('HoniPlug is closing');
		if (generation !== this.generation) throw new Error('the plugin was stopped');

		const instance = new PluginInstance(compiled, this.limits.prepareTimeoutMs, this.startWorker, this.host);
		await instance.loaded();
		return instance;
	}

	/** Every worker, that of the transpiler too, ends with `stop` and `close` */
	@bindThis
	private startWorker(options: WorkerOptions): Worker {
		const worker = isolatedWorker(options);
		this.workers.add(worker);
		worker.once('exit', () => this.workers.delete(worker));
		worker.unref();
		return worker;
	}

	/** What `init` is given. That it cannot be read is this server's doing, as with the approval */
	private async contextOfInit(): Promise<TContext> {
		try {
			return await within(this.host.systemContext(), BUDGET.runner.supervision.contextMs, 'reading it');
		} catch (err) {
			throw new NoPermit('host', `what \`init\` is given could not be read: ${messageOf(err)}`);
		}
	}

	/**
	 * The next instance that becomes free. `urgent` is for someone who is waiting for an answer: rejects with `busy`
	 * after `BUDGET.runner.call.waitMs`, and at once when too many wait already. An event and a timer are not urgent:
	 * nobody would try them again, so they wait however long it takes
	 */
	private nextFree(ahead: boolean, urgent: boolean): Promise<PluginInstance<TContext>> {
		if (urgent && this.waiting.length >= BUDGET.runner.call.maxWaiting) {
			return Promise.reject(new PluginNotRun('busy', 'too many calls already wait for an instance'));
		}

		return new Promise((resolve, reject) => {
			const waiter: Waiter<TContext> = {
				resolve: instance => {
					clearTimeout(timer);
					resolve(instance);
				},
				reject: error => {
					clearTimeout(timer);
					reject(error);
				},
			};

			this.waiting[ahead ? 'unshift' : 'push'](waiter);
			const timer = !urgent ? undefined : setTimeout(() => {
				this.waiting.splice(this.waiting.indexOf(waiter), 1);
				reject(new PluginNotRun('busy', `no instance became free within ${BUDGET.runner.call.waitMs}ms`));
			}, BUDGET.runner.call.waitMs);
		});
	}

	private release(instance: PluginInstance<TContext>): void {
		const next = this.waiting.shift();
		if (next) next.resolve(instance);
		else this.idle.push(instance);
	}

	/** A call in an instance that was taken for it, which is then given on or replaced */
	private async runIn(
		instance: PluginInstance<TContext>,
		fn: PluginFunction,
		args: unknown[],
		context: TContext,
		generation: number,
		given: Permit | undefined,
		notRun: (err: unknown) => PluginNotRun,
	): Promise<PluginReply | 'outdated'> {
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
				reply = await instance.run(fn, args, context, CALL_TIMEOUT_MS, permit);
				reused = undefined;
			}

			// Only a call the plugin answered says that it works: the calls of `init` do not
			if (reply !== 'outdated' && (reply.ok || !reply.trap)) this.tally.success();
			return reply;
		} finally {
			// `stop` has ended this instance already: nothing replaces it
			if (generation === this.generation) this.giveBack(instance, reply !== 'outdated' && !reply.ok && reply.trap);
		}
	}

	private giveBack(instance: PluginInstance<TContext>, trapped: boolean): void {
		if (!trapped && instance.calls < RECYCLE_AFTER_CALLS) return this.release(instance);
		const index = this.instances.indexOf(instance);
		if (index >= 0) this.instances.splice(index, 1);
		void instance.terminate();
		const generation = this.generation;
		void this.add().catch((err: Error) => this.notReplaced(generation, err));
	}

	/** An instance that was to be made in place of another one was not */
	private notReplaced(generation: number, err: Error): void {
		if (generation !== this.generation || this.closed) return;

		if (err instanceof NoPermit) {
			if (err.why === 'revoked') return this.stop();

			// With none, and none being made, nobody would free an instance for who waits
			if (this.instances.length === 0 && this.making === 0) {
				this.starting = null;
				for (const waiter of this.waiting.splice(0)) waiter.reject(err);
			}

			return this.refill(err);
		}

		if (this.instances.length === 0) {
			// The next call is answered with this failure until it is tried again
			this.starting = Promise.reject(err);
			this.starting.catch(() => {});
			for (const waiter of this.waiting.splice(0)) waiter.reject(err);
		}

		void this.recover(err, generation);
	}

	/**
	 * Makes the instances that are missing as this server's side kept them from being made (`why`), resting longer
	 * after each try, until there are as many as there should be or this generation ends
	 */
	private refill(why: Error): void {
		const generation = this.generation;
		if (this.refilling === generation) return;

		this.refilling = generation;
		this.host.onHostFailure('making an instance (it is tried again)', why);

		const over = () => generation !== this.generation || this.closed || this.failed;

		void (async () => {
			for (let round = 1; ; round++) {
				await this.rest(round);
				if (over() || (this.instances.length >= POOL_SIZE)) break;
				if (this.instances.length + this.making >= POOL_SIZE) continue;

				// With no instance it is a start, which calls that come meanwhile share
				if (this.instances.length === 0) await this.start().catch(() => {});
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

	private fail(error: Error): void {
		if (this.closed) return;
		if (error instanceof Unfit) return this.giveUp(error);
		this.retrying = true;
		this.endInstances(error);
		void this.recover(error, this.generation);
	}

	/**
	 * After instances could not be made: counts it unless this server's side is to blame, then gives up or, after a
	 * pause, makes what is missing. Until then `starting` answers with the failure
	 */
	private async recover(error: Error, generation: number): Promise<void> {
		const over = () => generation !== this.generation || this.closed || this.failed;

		this.host.onTrouble(error.message);
		const environment = machineError(error) || await this.host.serverTrouble().catch(() => true);
		if (over()) return;

		let pause: number;
		if (environment) {
			pause = pauseMs(++this.machineFailures);
		} else {
			this.machineFailures = 0;
			const limit = this.tally.add();
			if (limit !== null) {
				this.host.onTrouble(null);
				this.starting = Promise.reject(error);
				this.starting.catch(() => {});
				return this.giveUp(error, limit);
			}

			const { backoffMs } = BUDGET.runner.supervision;
			pause = backoffMs[Math.min(this.tally.streak(), backoffMs.length) - 1];
		}

		await this.pause(pause);
		if (over()) return;

		if (this.instances.length === 0) {
			// A failure to prepare is not kept for the next try
			this.compiled = null;
			this.starting = null;
			await this.start().catch(() => {});
		} else if (this.instances.length + this.making < POOL_SIZE) {
			await this.add().then(() => this.started(), (err: Error) => this.notReplaced(generation, err));
		}
	}

	private started(): void {
		this.machineFailures = 0;
		this.settled();
		this.host.onTrouble(null);
	}

	/** Ends the preparing that lasted over the tries */
	private settled(): void {
		if (!this.retrying) return;
		this.retrying = false;
		this.host.onPreparing(false);
	}

	private giveUp(error: Error, halted?: string): void {
		this.settled();
		this.failed = true;
		this.host.onFailure(error.message, halted);
		this.endInstances(error);
	}

	private endInstances(error: Error): void {
		for (const instance of this.instances.splice(0)) void instance.terminate();
		this.idle = [];
		for (const waiter of this.waiting.splice(0)) waiter.reject(error);
	}
}
