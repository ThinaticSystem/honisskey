/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Executes a plugin's WASM component: transpiles it when the server first needs it (no rebuild of Misskey),
// keeps a pool of instances, gives each call a time limit, and replaces instances that fail, stop answering
// or have served many calls (their memory never shrinks).

import * as fs from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { MessageChannel, Worker, type MessagePort } from 'node:worker_threads';

// NOTE: the backend's type libraries declare `WebAssembly` as types only
const wasm = (globalThis as unknown as { WebAssembly: { compile(bytes: Uint8Array): Promise<WebAssembly.Module> } }).WebAssembly;

const POOL_SIZE = Math.min(4, Math.max(2, availableParallelism()));
const CALL_TIMEOUT_MS = 30_000;
const RECYCLE_AFTER_CALLS = 500;

export type PluginReply =
	| { ok: true; value: unknown }
	| { ok: false; error: unknown; trap: boolean };

export type HostCall<TContext> = (context: TContext, method: string, args: unknown[]) => Promise<unknown>;
export type GuestLog<TContext> = (context: TContext | null, level: string, message: string, attributes: string | undefined) => void;

type Slot<TContext> = {
	worker: Worker;
	ready: Promise<void>;
	context: TContext | null;
	finish: ((reply: PluginReply) => void) | null;
	calls: number;
};

export class PluginRuntime<TContext> {
	private compiled: Promise<{ componentJs: string; modules: Record<string, WebAssembly.Module> }> | null = null;
	private slots: Slot<TContext>[] = [];
	private idle: Slot<TContext>[] = [];
	private waiting: { resolve: (slot: Slot<TContext>) => void; reject: (error: Error) => void }[] = [];
	private starting: Promise<void> | null = null;
	private closed = false;

	constructor(
		private readonly componentPath: string,
		private readonly systemContext: () => Promise<TContext>,
		private readonly hostCall: HostCall<TContext>,
		private readonly guestLog: GuestLog<TContext>,
	) {}

	private async compile() {
		const component = await fs.readFile(this.componentPath);
		const hash = createHash('sha256').update(component).digest('hex');
		// Below the plugin's own directory: only who may install plugins may write there
		const dir = join(dirname(this.componentPath), '.cache', hash);
		const componentJs = join(dir, 'component.js');
		if (!await fs.stat(componentJs).then(() => true, () => false)) {
			const { transpileBytes } = await import('@bytecodealliance/jco-transpile');
			const { files } = await transpileBytes(component, { name: 'component', instantiation: 'async' });
			const temporary = `${dir}.${randomUUID()}`;
			await fs.mkdir(temporary, { recursive: true });
			for (const [name, content] of Object.entries(files)) {
				await fs.mkdir(dirname(join(temporary, name)), { recursive: true });
				await fs.writeFile(join(temporary, name), content);
			}
			await fs.writeFile(join(temporary, 'package.json'), '{"type":"module"}');
			// Another process may have written the same directory meanwhile
			await fs.rename(temporary, dir).catch(async err => {
				if (!await fs.stat(componentJs).then(() => true, () => false)) throw err;
			});
		}
		const modules: Record<string, WebAssembly.Module> = {};
		for (const file of await fs.readdir(dir)) {
			if (file.endsWith('.wasm')) modules[file] = await wasm.compile(await fs.readFile(join(dir, file)));
		}
		return { componentJs, modules };
	}

	private async spawn(): Promise<Slot<TContext>> {
		this.compiled ??= this.compile();
		const { componentJs, modules } = await this.compiled;
		const { port1, port2 } = new MessageChannel();
		const signal = new Int32Array(new SharedArrayBuffer(4));
		const worker = new Worker(new URL('./plugin-worker.js', import.meta.url), {
			workerData: { pluginWorker: true, componentJs, modules, port: port2 as MessagePort, signal: signal.buffer },
			transferList: [port2],
			env: {},
		});
		let ready!: () => void;
		let failed!: (error: Error) => void;
		const slot: Slot<TContext> = {
			worker,
			context: null,
			finish: null,
			calls: 0,
			ready: new Promise((resolve, reject) => {
				ready = resolve;
				failed = reject;
			}),
		};
		worker.on('message', async message => {
			if (message.type === 'host') {
				let reply: { ok: boolean; value: unknown };
				try {
					if (slot.context == null) throw new Error('no invocation context');
					reply = { ok: true, value: await this.hostCall(slot.context, message.method, message.args) };
				} catch (err) {
					reply = { ok: false, value: err instanceof Error ? err.message : String(err) };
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
		worker.unref();
		await slot.ready;
		return slot;
	}

	/** Creates the instances. Throws when the component cannot be run. */
	public start(): Promise<void> {
		this.starting ??= (async () => {
			for (let i = 0; i < POOL_SIZE; i++) await this.add();
		})();
		return this.starting;
	}

	private async add(): Promise<void> {
		const slot = await this.spawn();
		if (this.closed) {
			await slot.worker.terminate();
			return;
		}
		this.slots.push(slot);
		await this.run(slot, 'init', [], await this.systemContext());
		this.release(slot);
	}

	private release(slot: Slot<TContext>): void {
		const next = this.waiting.shift();
		if (next) next.resolve(slot);
		else this.idle.push(slot);
	}

	private async run(slot: Slot<TContext>, fn: string, args: unknown[], context: TContext): Promise<PluginReply> {
		slot.context = context;
		let timer: NodeJS.Timeout | undefined;
		const reply = await new Promise<PluginReply>(resolve => {
			timer = setTimeout(() => resolve({ ok: false, trap: true, error: 'call timed out' }), CALL_TIMEOUT_MS);
			slot.finish = resolve;
			slot.worker.postMessage({ fn, args });
		});
		clearTimeout(timer);
		slot.finish = null;
		slot.context = null;
		slot.calls++;
		return reply;
	}

	public async call(fn: string, args: unknown[], context: TContext): Promise<PluginReply> {
		await this.start();
		const slot = this.idle.pop() ?? await new Promise<Slot<TContext>>((resolve, reject) => this.waiting.push({ resolve, reject }));
		const reply = await this.run(slot, fn, args, context);
		if ((!reply.ok && reply.trap) || slot.calls >= RECYCLE_AFTER_CALLS) {
			this.slots.splice(this.slots.indexOf(slot), 1);
			void slot.worker.terminate();
			void this.add().catch((err: Error) => {
				// With nothing left, fail the waiting calls; the next call starts the pool again
				if (this.slots.length > 0) return;
				this.starting = null;
				for (const waiter of this.waiting.splice(0)) waiter.reject(err);
			});
		} else {
			this.release(slot);
		}
		return reply;
	}

	public async close(): Promise<void> {
		this.closed = true;
		await Promise.all(this.slots.map(slot => slot.worker.terminate()));
		this.slots = [];
		this.idle = [];
	}
}
