/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { once } from 'node:events';
import * as os from 'node:os';
import * as v8 from 'node:v8';
import { MessageChannel, Worker, type MessagePort, type WorkerOptions } from 'node:worker_threads';
import { bindThis } from '@/decorators.js';
import { HoniPlugNotRun, type HoniPlugFunction, type HoniPlugInvocation, type HoniPlugReply, type HoniPlugRunner } from './runner.js';
import type { CompiledComponent, HostAnswer, InstanceData, InstanceMessage } from './plugin-worker.js';

const MAX_INSTANCES = Math.min(4, Math.max(2, os.availableParallelism()));
const MAX_WAITING = 32;
const MAX_HEAP_MB = 256;
const CALL_TIMEOUT = 1000 * 30;
const RETRY_AFTER = 1000 * 30;

// 256 MiB. Growing further fails inside the component. This holds for the whole process, but nothing else in it uses
// WebAssembly with that much memory
v8.setFlagsFromString('--wasm-max-mem-pages=4096');

type HostCall = (invocation: HoniPlugInvocation, name: string, args: unknown[]) => Promise<unknown>;

class Instance {
	private readonly worker: Worker;
	private readonly port: MessagePort;
	private readonly signal = new Int32Array(new SharedArrayBuffer(4));
	private invocation: HoniPlugInvocation | null = null;
	private finish: (reply: HoniPlugReply) => void = () => {};

	constructor(component: CompiledComponent, startWorker: (options: WorkerOptions) => Worker, private hostCall: HostCall) {
		const { port1, port2 } = new MessageChannel();
		this.port = port1;
		this.worker = startWorker({
			workerData: { ...component, port: port2, signal: this.signal } satisfies InstanceData,
			transferList: [port2],
			resourceLimits: { maxOldGenerationSizeMb: MAX_HEAP_MB },
		});

		this.worker.on('error', (err: Error) => this.breakDown(err.message));
		this.worker.on('exit', () => this.breakDown('The worker ended'));
		this.worker.on('message', (message: InstanceMessage) => {
			if (message.type === 'reply') this.finish(message.reply);
			else void this.answer(message.name, message.args);
		});
	}

	/** The first answer says that the component can be called */
	public async start(): Promise<HoniPlugReply> {
		return await this.nextReply();
	}

	public async run(fn: HoniPlugFunction, args: unknown[], invocation: HoniPlugInvocation): Promise<HoniPlugReply> {
		this.invocation = invocation;
		const reply = this.nextReply();
		this.worker.postMessage({ fn, args });
		return await reply;
	}

	private async nextReply(): Promise<HoniPlugReply> {
		const timer = setTimeout(() => this.breakDown(`No answer within ${CALL_TIMEOUT}ms`), CALL_TIMEOUT);

		try {
			return await new Promise(resolve => { this.finish = resolve; });
		} finally {
			clearTimeout(timer);
		}
	}

	private breakDown(error: string): void {
		this.finish({ ok: false, error, trap: true });
	}

	private async answer(name: string, args: unknown[]): Promise<void> {
		const answer = await (this.invocation == null ? Promise.reject(new Error('The host is there only during a call')) : this.hostCall(this.invocation, name, args))
			.then((value): HostAnswer => ({ ok: true, value }), (err: Error): HostAnswer => ({ ok: false, value: err.message }));

		this.port.postMessage(answer);
		Atomics.store(this.signal, 0, 1);
		Atomics.notify(this.signal, 0);
	}

	public terminate(): void {
		this.port.close();
		void this.worker.terminate();
	}
}

/** Runs a component in worker threads, one call at a time in each. A thread is started when all others are at work */
export class HoniPlugWorkerRunner implements HoniPlugRunner {
	private component: Promise<CompiledComponent> | null = null;
	private count = 0;
	private idle: Instance[] = [];
	private waiting: { resolve: (instance: Instance) => void; reject: (err: Error) => void }[] = [];
	private workers = new Set<Worker>();
	private closed = false;
	private failedAt = 0;
	public failure: string | null = null;

	constructor(
		private wasm: Uint8Array,
		private hostCall: HostCall,
	) {
	}

	@bindThis
	public async call(fn: HoniPlugFunction, args: unknown[], invocation: HoniPlugInvocation, maxWait: number): Promise<HoniPlugReply> {
		const instance = await this.acquire(maxWait);
		const reply = await instance.run(fn, args, invocation);

		if (reply.ok || !reply.trap) {
			this.release(instance);
		} else {
			instance.terminate();
			this.count--;
			// Whoever waits would otherwise wait for an instance that is gone
			const next = this.waiting.shift();
			if (next != null) this.start().then(next.resolve, next.reject);
		}

		return reply;
	}

	@bindThis
	public async warmUp(): Promise<void> {
		// Asked for after an admin changed something, which can be what kept it from starting
		this.failure = null;
		this.release(await this.acquire(CALL_TIMEOUT));
	}

	@bindThis
	public async close(): Promise<void> {
		this.closed = true;
		for (const { reject } of this.waiting.splice(0)) reject(new HoniPlugNotRun('unavailable', 'The plugin was stopped'));
		await Promise.all([...this.workers].map(worker => worker.terminate()));
	}

	private async acquire(maxWait: number): Promise<Instance> {
		if (this.closed) throw new HoniPlugNotRun('unavailable', 'The plugin was stopped');

		const idle = this.idle.pop();
		if (idle != null) return idle;
		if (this.count < MAX_INSTANCES) return await this.start();
		if (this.waiting.length >= MAX_WAITING) throw new HoniPlugNotRun('busy', 'Too many calls are waiting');

		return await new Promise((resolve, reject) => {
			const waiter = {
				resolve: (instance: Instance) => { clearTimeout(timer); resolve(instance); },
				reject: (err: Error) => { clearTimeout(timer); reject(err); },
			};
			const timer = setTimeout(() => {
				this.waiting.splice(this.waiting.indexOf(waiter), 1);
				reject(new HoniPlugNotRun('busy', `No instance was free within ${maxWait}ms`));
			}, maxWait);
			this.waiting.push(waiter);
		});
	}

	private release(instance: Instance): void {
		const next = this.waiting.shift();
		if (next != null) next.resolve(instance);
		else this.idle.push(instance);
	}

	private async start(): Promise<Instance> {
		if (this.failure != null && Date.now() - this.failedAt < RETRY_AFTER) throw new HoniPlugNotRun('unavailable', this.failure);

		this.count++;
		let instance: Instance | undefined;
		try {
			instance = new Instance(await (this.component ??= this.compile()), this.startWorker, this.hostCall);
			const reply = await instance.start();
			if (!reply.ok) throw new Error(reply.error);

			this.failure = null;
			return instance;
		} catch (err) {
			instance?.terminate();
			this.count--;
			this.component = null;
			this.failure = (err as Error).message;
			this.failedAt = Date.now();
			throw new HoniPlugNotRun('unavailable', this.failure);
		}
	}

	private async compile(): Promise<CompiledComponent> {
		const worker = this.startWorker({ workerData: { component: this.wasm } });
		try {
			const signal = AbortSignal.timeout(CALL_TIMEOUT);
			return await Promise.race([
				once(worker, 'message', { signal }).then(([component]) => component),
				once(worker, 'exit', { signal }).then(() => { throw new Error('The worker ended'); }),
			]);
		} finally {
			void worker.terminate();
		}
	}

	@bindThis
	private startWorker(options: WorkerOptions): Worker {
		if (this.closed) throw new Error('The plugin was stopped');

		const worker = new Worker(new URL('./plugin-worker.js', import.meta.url), { ...options, env: {} });
		worker.once('exit', () => this.workers.delete(worker));
		this.workers.add(worker);
		return worker;
	}
}
