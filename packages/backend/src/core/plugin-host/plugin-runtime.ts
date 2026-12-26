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
import { PluginHostError } from './plugin-error.js';
import { PluginNotRun, type PluginFunction, type PluginReply, type PluginRunner } from './plugin-runner.js';

// NOTE: the backend's type libraries declare `WebAssembly` as types only
const wasm = (globalThis as unknown as { WebAssembly: { compile(bytes: Uint8Array): Promise<WebAssembly.Module> } }).WebAssembly;

/** Part of the cache path: output of another transpiler version is not reused */
const TRANSPILER = 'jco-transpile-0.25.0';
const POOL_SIZE = Math.min(4, Math.max(2, availableParallelism()));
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
	finish: ((reply: PluginReply) => void) | null;
	calls: number;
};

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
	private waiting: { resolve: (slot: Slot<TContext>) => void; reject: (error: Error) => void }[] = [];
	private starting: Promise<void> | null = null;
	private failed = false;
	private closed = false;

	constructor(
		private readonly places: PluginPlaces,
		private readonly limits: PluginLimits,
		private readonly systemContext: () => Promise<TContext>,
		private readonly hostCall: HostCall<TContext>,
		private readonly guestLog: GuestLog<TContext>,
		/** Told why the plugin cannot run, or null when it may be tried again */
		private readonly onFailure: (reason: string | null) => void,
		/** Told when the first start of the instances begins and ends */
		private readonly onPreparing: (preparing: boolean) => void,
		private readonly onHostFailure: HostFailure,
	) {}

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

	private async compile() {
		const component = await fs.readFile(this.places.componentPath);
		const hash = createHash('sha256').update(component).digest('hex');
		if (hash !== this.places.componentSha256) throw new Error('the component changed on disk since the server loaded it: restart to review it');
		const fromPlugins = relative(this.places.pluginsDir, this.places.cacheRoot);
		if (fromPlugins === '' || (!fromPlugins.startsWith('..') && !isAbsolute(fromPlugins))) {
			throw new Error('the plugin cache directory must be outside the plugins directory');
		}
		const dir = join(this.places.cacheRoot, TRANSPILER, hash);
		const componentJs = join(dir, 'component.js');
		const exists = () => fs.stat(componentJs).then(() => true, () => false);
		if (!await exists()) {
			const temporary = `${dir}.${randomUUID()}`;
			try {
				await fs.mkdir(temporary, { recursive: true, mode: 0o700 });
			} catch (err) {
				throw new Error(`the plugin cache directory cannot be written: ${err instanceof Error ? err.message : String(err)}`);
			}
			try {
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

	private async spawn(): Promise<Slot<TContext>> {
		this.compiled ??= within(this.compile(), this.limits.prepareTimeoutMs, 'preparation');
		const { componentJs, modules, memories } = await this.compiled;
		if (this.closed) throw new Error('the plugin host is closing');
		const { port1, port2 } = new MessageChannel();
		const signal = new Int32Array(new SharedArrayBuffer(4));
		const worker = this.track(isolatedWorker({
			workerData: { pluginWorker: true, componentJs, modules, memories, port: port2 as MessagePort, signal: signal.buffer },
			transferList: [port2],
			resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB },
		}));
		let ready!: () => void;
		let failed!: (error: Error) => void;
		const slot: Slot<TContext> = { worker, context: null, finish: null, calls: 0 };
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
					if (!(err instanceof PluginHostError)) this.onHostFailure(message.method, err);
					reply = { ok: false, value: err instanceof PluginHostError ? err.message : 'the host could not do this' };
				}
				port1.postMessage(reply);
				Atomics.store(signal, 0, 1);
				Atomics.notify(signal, 0);
			} else if (message.type === 'log') {
				this.guestLog(slot.context, message.level, message.message, message.attributes);
			} else if (message.type === 'ready') {
				ready();
			} else if (message.type === 'done') {
				slot.finish?.(message);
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
	public start(): Promise<void> {
		if (this.starting == null) {
			this.onPreparing(true);
			const generation = this.generation;
			this.starting = (async () => {
				try {
					for (let i = 0; i < POOL_SIZE && generation === this.generation; i++) await this.add();
				} catch (err) {
					if (generation === this.generation) this.fail(err as Error);
					throw err;
				} finally {
					this.onPreparing(false);
				}
			})();
			this.starting.catch(() => {});
		}
		return this.starting;
	}

	private fail(error: Error): void {
		if (this.closed) return;
		this.failed = true;
		this.onFailure(error.message);
		for (const slot of this.slots.splice(0)) void slot.worker.terminate();
		this.idle = [];
		for (const waiter of this.waiting.splice(0)) waiter.reject(error);
	}

	/** Forgets a failure, so that the next call tries again (the admin changed something) */
	public reset(): void {
		if (!this.failed) return;
		this.failed = false;
		this.starting = null;
		this.compiled = null;
		this.onFailure(null);
	}

	/** Ends every instance, also in the middle of a call. The next call starts over */
	public stop(): void {
		this.generation++;
		this.starting = null;
		this.failed = false;
		const stopped = new Error('the plugin was stopped');
		for (const waiter of this.waiting.splice(0)) waiter.reject(stopped);
		for (const worker of this.workers) void worker.terminate();
		this.slots = [];
		this.idle = [];
		this.onFailure(null);
	}

	private async add(): Promise<void> {
		const generation = this.generation;
		const slot = await this.spawn();
		try {
			const reply = await this.run(slot, 'init', [], await this.systemContext(), this.limits.initTimeoutMs);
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

	private release(slot: Slot<TContext>): void {
		const next = this.waiting.shift();
		if (next) next.resolve(slot);
		else this.idle.push(slot);
	}

	private async run(slot: Slot<TContext>, fn: string, args: unknown[], context: TContext, timeoutMs = CALL_TIMEOUT_MS): Promise<PluginReply> {
		slot.context = context;
		let timer: NodeJS.Timeout | undefined;
		const reply = await new Promise<PluginReply>(resolve => {
			timer = setTimeout(() => resolve({ ok: false, trap: true, error: `call timed out after ${timeoutMs}ms` }), timeoutMs);
			slot.finish = resolve;
			slot.worker.postMessage({ fn, args });
		});
		clearTimeout(timer);
		slot.finish = null;
		slot.context = null;
		slot.calls++;
		return reply;
	}

	// NOTE: the `options` of the interface are not read: a call waits for a free instance without limit and then has
	// `CALL_TIMEOUT_MS`. So `busy`, `preparing` and `host` never happen here
	public async call(fn: PluginFunction, args: unknown[], context: TContext): Promise<PluginReply> {
		const generation = this.generation;
		let slot: Slot<TContext>;
		try {
			await this.start();
			if (generation !== this.generation) throw new Error('the plugin was stopped');
			// Before it could wait for an instance: nobody frees one after `close`
			if (this.closed) throw new Error('the plugin host is closing');
			slot = this.idle.pop() ?? await new Promise<Slot<TContext>>((resolve, reject) => this.waiting.push({ resolve, reject }));
		} catch (err) {
			// Nothing of this call was given to an instance
			throw new PluginNotRun(generation === this.generation ? 'unavailable' : 'revoked', err instanceof Error ? err.message : String(err), { cause: err });
		}
		const reply = await this.run(slot, fn, args, context);
		// `stop` has ended this instance already: nothing replaces it
		if (generation !== this.generation) return reply;
		if ((!reply.ok && reply.trap) || slot.calls >= RECYCLE_AFTER_CALLS) {
			const index = this.slots.indexOf(slot);
			if (index >= 0) this.slots.splice(index, 1);
			void slot.worker.terminate();
			void this.add().catch((err: Error) => {
				// With instances left, go on with fewer; with none, the plugin is unusable
				if (this.slots.length > 0 || this.closed) return;
				this.fail(err);
				this.starting = Promise.reject(err);
				this.starting.catch(() => {});
			});
		} else {
			this.release(slot);
		}
		return reply;
	}

	public async close(): Promise<void> {
		this.closed = true;
		for (const waiter of this.waiting.splice(0)) waiter.reject(new Error('the plugin host is closing'));
		await Promise.all([...this.workers].map(worker => worker.terminate()));
		this.slots = [];
		this.idle = [];
	}
}
