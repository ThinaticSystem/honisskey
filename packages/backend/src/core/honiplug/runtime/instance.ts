/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// One instance of a component, in a worker thread of its own (plugin-worker.ts): starts the thread, gives it code to
// run, and answers the host functions that the code calls. How many there are, and what is done with one that fails, is
// decided in runtime.ts.

import { MessageChannel, Worker, type MessagePort, type WorkerOptions } from 'node:worker_threads';
import { HoniPlugError } from '../misc/error.js';
import { within } from '../misc/timing.js';
import type { Compiled } from './compile.js';
import type { Permit } from './permit.js';
import type { FromWorker, HostReply, InstanceInput, ToWorker } from './protocol.js';
import type { PluginReply } from './runner.js';

/** JavaScript heap of a worker: the generated glue code and what a component keeps outside linear memory */
const WORKER_HEAP_MB = 256;

/** What an instance takes from the server that runs it, and tells it. The context is that of the call it runs */
export type InstanceHost<TContext> = {
	hostCall: (context: TContext, method: string, args: unknown[]) => Promise<unknown>;
	log: (context: TContext | null, level: string, message: string, attributes: string | undefined) => void;
	/** Told what a host function ran into that the component is not told */
	onHostFailure: (method: string, error: unknown) => void;
};

/** A worker with no standard streams of the server's, and a bounded heap */
export function isolatedWorker(options: WorkerOptions): Worker {
	const worker = new Worker(new URL('./plugin-worker.js', import.meta.url), { ...options, env: {}, stdout: true, stderr: true });
	worker.stdout.resume();
	worker.stderr.resume();
	return worker;
}

export class PluginInstance<TContext> {
	/** The calls it has run. Whoever makes it starts the count over after `init` */
	public calls = 0;
	private readonly worker: Worker;

	/** Answers of the host functions go here, and the signal says that one is there */
	private readonly answers: MessagePort;
	private readonly signal: Int32Array;

	/** Resolves once the worker has loaded everything */
	private readonly loading: Promise<void>;

	private context: TContext | null = null;
	private finish: ((reply: PluginReply | 'outdated') => void) | null = null;
	/** Told that the component was instantiated, or that its permit had ended */
	private instantiated: ((answer: 'ready' | 'outdated') => void) | null = null;

	/** `startWorker` starts it in a worker that ends with the runtime */
	constructor(
		{ componentJs, modules, memories }: Compiled,
		private readonly prepareTimeoutMs: number,
		startWorker: (options: WorkerOptions) => Worker,
		private readonly host: InstanceHost<TContext>,
	) {
		const { port1, port2 } = new MessageChannel();
		const signal = new SharedArrayBuffer(4);
		this.answers = port1;
		this.signal = new Int32Array(signal);

		this.worker = startWorker({
			workerData: { pluginWorker: true, componentJs, modules, memories, port: port2, signal } satisfies InstanceInput,
			transferList: [port2],
			resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB },
		});

		this.loading = new Promise((resolve, reject) => {
			this.worker.on('message', (message: FromWorker) => message.type === 'loaded' ? resolve() : this.receive(message));
			this.worker.on('error', (error: Error) => {
				reject(error);
				this.finish?.({ ok: false, trap: true, error: String(error.stack ?? error) });
			});
			this.worker.on('exit', () => {
				reject(new Error('plugin worker exited'));
				this.finish?.({ ok: false, trap: true, error: 'plugin worker exited' });
				this.answers.close();
			});
		});
	}

	/** Resolves when everything is loaded, before any code of the plugin has run. Ends the worker when it rejects */
	public async loaded(): Promise<void> {
		try {
			await within(this.loading, this.prepareTimeoutMs, 'preparation');
		} catch (err) {
			void this.terminate();
			throw err;
		}
	}

	/** Instantiates the component: the first code of the plugin that runs */
	public async instantiate(permit: Permit): Promise<'ready' | 'outdated'> {
		let ended: (() => void) | undefined;
		try {
			return await within(new Promise<'ready' | 'outdated'>((resolve, reject) => {
				this.instantiated = resolve;
				ended = () => reject(new Error('plugin worker exited'));
				this.worker.once('error', reject);
				this.worker.once('exit', ended);
				this.send({ instantiate: true, deadline: permit.endsAt });
			}), this.prepareTimeoutMs, 'preparation');
		} finally {
			if (ended !== undefined) this.worker.off('exit', ended);
			this.instantiated = null;
		}
	}

	/** `outdated`: the worker did not start the code, as `permit` had ended */
	public async run(fn: string, args: unknown[], context: TContext, timeoutMs: number, permit: Permit): Promise<PluginReply | 'outdated'> {
		this.context = context;
		let timer: NodeJS.Timeout | undefined;
		const reply = await new Promise<PluginReply | 'outdated'>(resolve => {
			timer = setTimeout(() => resolve({ ok: false, trap: true, error: `call timed out after ${timeoutMs}ms` }), timeoutMs);
			this.finish = resolve;
			this.send({ fn, args, deadline: permit.endsAt });
		});

		clearTimeout(timer);
		this.finish = null;
		this.context = null;
		if (reply !== 'outdated') this.calls++;

		return reply;
	}

	public async terminate(): Promise<void> {
		await this.worker.terminate();
	}

	private send(message: ToWorker): void {
		this.worker.postMessage(message);
	}

	private async receive(message: Exclude<FromWorker, { type: 'loaded' }>): Promise<void> {
		switch (message.type) {
			case 'host':
				this.answer(await this.hostReply(message.method, message.args));
				break;
			case 'log':
				this.host.log(this.context, message.level, message.message, message.attributes);
				break;
			case 'ready':
			case 'outdated':
				this.instantiated?.(message.type);
				break;
			case 'done':
				this.finish?.(message.outdated === true ? 'outdated' : message);
				break;
		}
	}

	private async hostReply(method: string, args: unknown[]): Promise<HostReply> {
		try {
			if (this.context == null) throw new Error('no invocation context');
			return { ok: true, value: await this.host.hostCall(this.context, method, args) };
		} catch (err) {
			if (!(err instanceof HoniPlugError)) this.host.onHostFailure(method, err);
			return { ok: false, value: err instanceof HoniPlugError ? err.message : 'the host could not do this' };
		}
	}

	/** Wakes the thread of the component, which sleeps until then */
	private answer(reply: HostReply): void {
		this.answers.postMessage(reply);
		Atomics.store(this.signal, 0, 1);
		Atomics.notify(this.signal, 0);
	}
}
