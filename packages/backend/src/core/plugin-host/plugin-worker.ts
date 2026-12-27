/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// One WASM component instance per worker thread. Host functions are asynchronous on the main thread;
// the component calls them synchronously, so this thread sleeps (Atomics.wait) until the answer arrives.
// The component gets no filesystem, no environment variables and no network of its own.
// The same file also transpiles components, so that this work does not block the server's event loop.

import { parentPort, workerData, receiveMessageOnPort, type MessagePort } from 'node:worker_threads';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomFillSync } from 'node:crypto';
import { WASIShim } from '@bytecodealliance/preview2-shim/instantiation';

/** Memories one instance may have in all its modules together, each no larger than the limit */
const MAX_MEMORIES = 1;
/** Lines one call may log, and the length of a line. Counted here so that more never reaches the server's thread */
const MAX_LOGS_PER_CALL = 50;
const MAX_LOG_MESSAGE = 2000;
const MAX_LOG_ATTRIBUTES = 4000;

/** The only WASI interfaces a component is given. No sockets and no outgoing HTTP: those would bypass `http-out` */
/** What one host call or one result may carry, so that a component cannot make the server's thread hold much */
const MAX_DATA_CHARS = 4 * 1024 * 1024;
const MAX_LIST_ITEMS = 10_000;
/** `wasi:random` allocates what is asked outside the component's memory, so what it may ask is bounded */
const MAX_RANDOM_BYTES = 64n * 1024n;

/** Throws when what a component hands to the server is larger than the server is willing to take */
function checkSize(value: unknown): void {
	let chars = 0;
	const visit = (item: unknown): void => {
		if (typeof item === 'string') chars += item.length;
		else if (Array.isArray(item)) {
			if (item.length > MAX_LIST_ITEMS) throw new Error('too many items');
			item.forEach(visit);
		} else if (typeof item === 'object' && item !== null) Object.values(item).forEach(visit);
		if (chars > MAX_DATA_CHARS) throw new Error('too much data');
	};
	visit(value);
}

/**
 * The parts of the shim that would hold memory of the server for the component are replaced: random bytes are
 * bounded, and `wasi:http/types` (which the engine links but a plugin has no use for, as requests go through
 * `http-out`) is there by name only.
 */
function boundedShim(imports: Record<string, unknown>): Record<string, unknown> {
	const bytes = (length: bigint) => {
		if (length > MAX_RANDOM_BYTES) throw new Error(`at most ${MAX_RANDOM_BYTES} random bytes at once`);
		return randomFillSync(new Uint8Array(Number(length)));
	};
	class Refused {
		constructor() {
			throw new Error('wasi:http is not given to plugins');
		}
	}
	const random = imports['wasi:random/random'] as { getRandomU64: () => bigint };
	const insecure = imports['wasi:random/insecure'] as { getInsecureRandomU64: () => bigint } | undefined;
	const httpTypes = imports['wasi:http/types'] as Record<string, unknown> | undefined;
	return {
		'wasi:random/random': { getRandomBytes: bytes, getRandomU64: random.getRandomU64 },
		...(insecure ? { 'wasi:random/insecure': { getInsecureRandomBytes: bytes, getInsecureRandomU64: insecure.getInsecureRandomU64 } } : {}),
		...(httpTypes ? { 'wasi:http/types': Object.fromEntries(Object.getOwnPropertyNames(httpTypes).map(name => [name, Refused])) } : {}),
	};
}

// NOTE: the backend's type libraries declare `WebAssembly` as types only
const wasm = (globalThis as unknown as { WebAssembly: { instantiate(module: WebAssembly.Module, imports: unknown): Promise<unknown> } }).WebAssembly;

const WASI_ALLOWED = /^wasi:(cli|clocks|filesystem|io|random)\/|^wasi:http\/types$/;

if (parentPort != null && workerData?.pluginWorker === true) {
	await run(parentPort, workerData as WorkerInput);
} else if (parentPort != null && workerData?.pluginTranspiler === true) {
	await transpile(parentPort, workerData as { component: Uint8Array; outDir: string });
}

/**
 * Sleeps until the server has stored the signal of an answer.
 * NOTE: the server stores the signal and then wakes this thread. When this thread reads the stored value before
 * that wake-up, the wake-up arrives during the next wait, so being woken alone does not mean an answer is there
 */
export function waitForAnswer(signal: Int32Array): void {
	while (Atomics.load(signal, 0) === 0) Atomics.wait(signal, 0, 0);
}

async function transpile(main: MessagePort, data: { component: Uint8Array; outDir: string }) {
	const { transpileBytes } = await import('@bytecodealliance/jco-transpile');
	const { files } = await transpileBytes(data.component, { name: 'component', instantiation: 'async' });
	for (const [name, content] of Object.entries(files)) {
		await mkdir(dirname(join(data.outDir, name)), { recursive: true });
		await writeFile(join(data.outDir, name), content as Uint8Array);
	}
	await writeFile(join(data.outDir, 'package.json'), '{"type":"module"}');
	main.postMessage({ type: 'transpiled' });
}

type WorkerInput = { componentJs: string; modules: Record<string, WebAssembly.Module>; memories: Record<string, number>; port: MessagePort; signal: SharedArrayBuffer };

/**
 * The component's standard streams, working directory, arguments and environment: nothing. The shim's own
 * would be the server's. What a component writes is thrown away (it has `logger` to say something).
 */
function closedCli(streams: { InputStream: { prototype: object }; OutputStream: { prototype: object } }, monotonicClock: { subscribeDuration: (ns: bigint) => unknown }) {
	const stream = (prototype: object, methods: Record<string, unknown>): object => {
		const dispose = () => {};
		return Object.assign(Object.create(prototype), methods, {
			subscribe: () => monotonicClock.subscribeDuration(0n),
			[Symbol.dispose]: dispose,
			[Symbol.for('dispose')]: dispose,
		});
	};
	const sink = () => stream(streams.OutputStream.prototype, {
		checkWrite: () => 65_536n,
		write: () => {},
		blockingWriteAndFlush: () => {},
		flush: () => {},
		blockingFlush: () => {},
		writeZeroes: () => {},
		blockingWriteZeroesAndFlush: () => {},
		splice: () => 0n,
		blockingSplice: () => 0n,
	});
	const closed = () => {
		// The `payload` of an Error is the `err` case of the `result`
		throw Object.assign(new Error('closed'), { payload: { tag: 'closed' } });
	};
	const empty = () => stream(streams.InputStream.prototype, { read: closed, blockingRead: closed, skip: closed, blockingSkip: closed });
	return {
		'wasi:cli/environment': { getEnvironment: () => [], getArguments: () => [], initialCwd: () => undefined },
		'wasi:cli/stdin': { getStdin: empty },
		'wasi:cli/stdout': { getStdout: sink },
		'wasi:cli/stderr': { getStderr: sink },
		'wasi:cli/terminal-stdin': { getTerminalStdin: () => undefined },
		'wasi:cli/terminal-stdout': { getTerminalStdout: () => undefined },
		'wasi:cli/terminal-stderr': { getTerminalStderr: () => undefined },
	};
}

async function run(main: MessagePort, data: WorkerInput) {
	const signal = new Int32Array(data.signal);

	const call = (method: string, args: unknown[]): unknown => {
		try {
			checkSize(args);
		} catch (err) {
			// The `err` case of the `result`, like any refusal of the host
			throw (err as Error).message;
		}
		Atomics.store(signal, 0, 0);
		main.postMessage({ type: 'host', method, args });
		waitForAnswer(signal);
		const reply = receiveMessageOnPort(data.port)!.message as { ok: boolean; value: unknown };
		// A thrown string becomes the `err` case of the `result`
		if (!reply.ok) throw reply.value;
		return reply.value;
	};
	const bridge = (iface: string, names: string[]) =>
		Object.fromEntries(names.map(name => [name, (...args: unknown[]) => call(`${iface}.${name}`, args)]));

	const shim = new WASIShim({ sandbox: { preopens: {}, env: {}, args: [], enableNetwork: false } } as never).getImportObject() as unknown as Record<string, unknown>;
	const imports: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(shim)) {
		const name = key.replace(/@.*$/, '');
		if (WASI_ALLOWED.test(name)) imports[name] = value;
	}
	// The engine links wasi:filesystem, so hand it an empty list of directories
	imports['wasi:filesystem/preopens'] = { getDirectories: () => [] };
	Object.assign(imports, boundedShim(imports));
	Object.assign(imports, closedCli(imports['wasi:io/streams'] as never, imports['wasi:clocks/monotonic-clock'] as never));
	imports['honi:plugin-host/kv'] = bridge('kv', ['get', 'set', 'delete', 'expire']);
	imports['honi:plugin-host/scored-index'] = bridge('index', ['add', 'remove', 'count', 'range', 'removeRange']);
	imports['honi:plugin-host/events'] = bridge('events', ['sendToUser', 'publish', 'publishTo']);
	imports['honi:plugin-host/users'] = bridge('users', ['exists', 'visibleToCaller', 'getLite']);
	imports['honi:plugin-host/policies'] = bridge('policies', ['getOfCaller']);
	imports['honi:plugin-host/config'] = bridge('config', ['get', 'isSet', 'isEnabled']);
	imports['honi:plugin-host/user-settings'] = bridge('userSettings', ['get']);
	imports['honi:plugin-host/moderation'] = bridge('moderation', ['log']);
	imports['honi:plugin-host/http-out'] = bridge('httpOut', ['send']);
	let logs = 0;
	imports['honi:plugin-host/logger'] = {
		write: (level: string, message: string, attributes: string | undefined) => {
			if (++logs > MAX_LOGS_PER_CALL) return;
			main.postMessage({ type: 'log', level, message: message.slice(0, MAX_LOG_MESSAGE), attributes: attributes !== undefined && attributes.length > MAX_LOG_ATTRIBUTES ? undefined : attributes });
		},
	};

	// The generated code only: the component is not instantiated before the server says until when it may be
	const { instantiate } = await import(pathToFileURL(data.componentJs).href);
	const memoriesOf = new WeakMap<WebAssembly.Module, number>();
	for (const [name, module] of Object.entries(data.modules)) memoriesOf.set(module, data.memories[name]);
	let memories = 0;
	// NOTE: each memory is capped by itself, so their number is what bounds an instance as a whole
	const instantiateCore = (module: WebAssembly.Module, importObject: unknown) => {
		memories += memoriesOf.get(module) ?? 0;
		if (memories > MAX_MEMORIES) throw new Error(`the component has more than ${MAX_MEMORIES} memory`);
		return wasm.instantiate(module, importObject);
	};
	let handler: Record<string, (...args: unknown[]) => unknown>;
	/** NOTE: looked at where the code is about to start, with the clock every thread of the machine shares */
	const ended = (deadline: bigint) => process.hrtime.bigint() >= deadline;
	const create = async (deadline: bigint) => {
		if (ended(deadline)) return main.postMessage({ type: 'outdated' });
		const instance = await instantiate((name: string) => data.modules[basename(name)], imports, instantiateCore).catch((err: unknown) => {
			// Typically an import the host does not give, such as a socket
			throw new Error(`the component cannot be instantiated with what the host provides: ${err instanceof Error ? err.message : String(err)}`);
		});
		handler = instance.handler ?? instance;
		main.postMessage({ type: 'ready' });
	};

	/** A failure as the component gave it (a variant), with its strings cut */
	const truncated = (failure: unknown): unknown => {
		if (typeof failure === 'string') return failure.slice(0, MAX_LOG_ATTRIBUTES);
		if (typeof failure !== 'object' || failure === null) return failure;
		const { tag, val } = failure as { tag?: unknown; val?: unknown };
		return { tag, val: typeof val === 'string' ? val.slice(0, MAX_LOG_ATTRIBUTES) : undefined };
	};

	const reportDroppedLogs = () => {
		if (logs > MAX_LOGS_PER_CALL) main.postMessage({ type: 'log', level: 'warn', message: `${logs - MAX_LOGS_PER_CALL} more lines of this call were not logged`, attributes: undefined });
	};

	main.on('message', (message: { instantiate: true; deadline: bigint } | { fn: string; args: unknown[]; deadline: bigint }) => {
		// What it throws ends the worker, and the server is told of that
		if ('instantiate' in message) return void create(message.deadline);
		if (ended(message.deadline)) return main.postMessage({ type: 'done', outdated: true });
		logs = 0;
		try {
			const value = handler[message.fn](...message.args);
			checkSize(value);
			reportDroppedLogs();
			main.postMessage({ type: 'done', ok: true, value });
		} catch (error) {
			// The `err` case of a `result` arrives as a thrown value that is not an Error (or carries `payload`);
			// an Error is a trap, and the instance cannot be trusted any more
			const carried = typeof error === 'object' && error !== null && 'payload' in error;
			const trap = !carried && error instanceof Error;
			reportDroppedLogs();
			main.postMessage({
				type: 'done',
				ok: false,
				// Truncated: it is only ever written to the log
				error: carried ? truncated((error as { payload: unknown }).payload) : trap ? String((error as Error).stack ?? error).slice(0, MAX_LOG_ATTRIBUTES) : truncated(error),
				trap,
			});
		}
	});
	main.postMessage({ type: 'loaded' });
}
