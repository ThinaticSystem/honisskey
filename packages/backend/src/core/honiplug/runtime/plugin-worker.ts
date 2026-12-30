/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// One WASM component instance per worker thread. Host functions are asynchronous on the main thread;
// the component calls them synchronously, so this thread sleeps (Atomics.wait) until the answer arrives.
// The component gets no filesystem, no environment variables and no network of its own (wasi-imports.ts).
// The same file also transpiles components, so that this work does not block the server's event loop.

import { parentPort, workerData, receiveMessageOnPort, type MessagePort } from 'node:worker_threads';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { FromTranspiler, FromWorker, HostReply, InstanceInput, ToWorker, TranspilerInput } from './protocol.js';
import { wasiImports } from './wasi-imports.js';

/** Memories one instance may have in all its modules together, each no larger than the limit */
const MAX_MEMORIES = 1;
/** Lines one call may log, and the length of a line. Counted here so that more never reaches the server's thread */
const MAX_LOGS_PER_CALL = 50;
const MAX_LOG_MESSAGE = 2000;
const MAX_LOG_ATTRIBUTES = 4000;

/** What one host call or one result may carry, so that a component cannot make the server's thread hold much */
const MAX_DATA_CHARS = 4 * 1024 * 1024;
const MAX_LIST_ITEMS = 10_000;

// NOTE: the backend's type libraries declare `WebAssembly` as types only
const wasm = (globalThis as unknown as {
	WebAssembly: { instantiate(module: WebAssembly.Module, imports: unknown): Promise<unknown> };
}).WebAssembly;

/** Loads one instance, and then does what the server says until the worker ends */
async function run(main: MessagePort, data: InstanceInput) {
	const tell = (message: FromWorker): void => main.postMessage(message);
	const log = callLog(tell);
	const imports = { ...wasiImports(), ...hostImports(hostCaller(data, tell), log) };

	// The generated code only: the component is not instantiated before the server says until when it may be
	const { instantiate } = await import(pathToFileURL(data.componentJs).href);
	const instantiateCore = coreInstantiator(data);
	let handler: Record<string, (...args: unknown[]) => unknown>;

	/** NOTE: looked at where the code is about to start, with the clock every thread of the machine shares */
	const ended = (deadline: bigint) => process.hrtime.bigint() >= deadline;

	const create = async (deadline: bigint) => {
		if (ended(deadline)) return tell({ type: 'outdated' });
		const instance = await instantiate((name: string) => data.modules[basename(name)], imports, instantiateCore).catch((err: unknown) => {
			// Typically an import the host does not give, such as a socket
			throw new Error(`the component cannot be instantiated with what the host provides: ${err instanceof Error ? err.message : String(err)}`);
		});
		handler = instance.handler ?? instance;
		tell({ type: 'ready' });
	};

	main.on('message', (message: ToWorker) => {
		// What it throws ends the worker, and the server is told of that
		if ('instantiate' in message) return void create(message.deadline);
		if (ended(message.deadline)) return tell({ type: 'done', outdated: true });

		log.restart();
		try {
			const value = handler[message.fn](...message.args);
			checkSize(value);
			log.reportDropped();
			tell({ type: 'done', ok: true, value });
		} catch (thrown) {
			log.reportDropped();
			tell({ type: 'done', ok: false, ...failureOf(thrown) });
		}
	});

	tell({ type: 'loaded' });
}

/** Calls a host function and sleeps until its answer is there */
function hostCaller({ port, signal: shared }: InstanceInput, tell: (message: FromWorker) => void) {
	const signal = new Int32Array(shared);

	return (method: string, args: unknown[]): unknown => {
		try {
			checkSize(args);
		} catch (err) {
			// The `err` case of the `result`, like any refusal of the host
			throw (err as Error).message;
		}

		Atomics.store(signal, 0, 0);
		tell({ type: 'host', method, args });
		waitForAnswer(signal);
		const reply = receiveMessageOnPort(port)!.message as HostReply;

		// A thrown string becomes the `err` case of the `result`
		if (!reply.ok) throw reply.value;
		return reply.value;
	};
}

/**
 * Sleeps until the server has stored the signal of an answer.
 * NOTE: the server stores the signal and then wakes this thread. When this thread reads the stored value before
 * that wake-up, the wake-up arrives during the next wait, so being woken alone does not mean an answer is there
 */
export function waitForAnswer(signal: Int32Array): void {
	while (Atomics.load(signal, 0) === 0) Atomics.wait(signal, 0, 0);
}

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

/** What the component says by its `logger`, up to the lines that one call may write */
function callLog(tell: (message: FromWorker) => void) {
	let logs = 0;

	return {
		/** The next call begins */
		restart: () => {
			logs = 0;
		},
		write: (level: string, message: string, attributes: string | undefined) => {
			if (++logs > MAX_LOGS_PER_CALL) return;
			tell({
				type: 'log',
				level,
				message: message.slice(0, MAX_LOG_MESSAGE),
				attributes: attributes !== undefined && attributes.length > MAX_LOG_ATTRIBUTES ? undefined : attributes,
			});
		},
		reportDropped: () => {
			if (logs > MAX_LOGS_PER_CALL) tell({
				type: 'log',
				level: 'warn',
				message: `${logs - MAX_LOGS_PER_CALL} more lines of this call were not logged`,
				attributes: undefined,
			});
		},
	};
}

/** The interfaces of `honiplug:host`: each function of them calls the one of the server */
function hostImports(call: (method: string, args: unknown[]) => unknown, log: ReturnType<typeof callLog>): Record<string, unknown> {
	const bridge = (iface: string, names: string[]) =>
		Object.fromEntries(names.map(name => [name, (...args: unknown[]) => call(`${iface}.${name}`, args)]));

	return {
		'honiplug:host/kv': bridge('kv', ['get', 'set', 'delete', 'expire']),
		'honiplug:host/scored-index': bridge('index', ['add', 'remove', 'count', 'range', 'removeRange']),
		'honiplug:host/events': bridge('events', ['sendToUser', 'publish', 'publishTo']),
		'honiplug:host/users': bridge('users', ['exists', 'visibleToCaller', 'getLite']),
		'honiplug:host/policies': bridge('policies', ['getOfCaller']),
		'honiplug:host/config': bridge('config', ['get', 'isSet', 'isEnabled']),
		'honiplug:host/user-settings': bridge('userSettings', ['get']),
		'honiplug:host/moderation': bridge('moderation', ['log']),
		'honiplug:host/http-out': bridge('httpOut', ['send']),
		'honiplug:host/logger': { write: log.write },
	};
}

/** Instantiates the core modules that make up the component, as long as they have no more memories than one instance may */
function coreInstantiator({ modules, memories: memoriesIn }: InstanceInput) {
	const memoriesOf = new WeakMap<WebAssembly.Module, number>();
	for (const [name, module] of Object.entries(modules)) memoriesOf.set(module, memoriesIn[name]);
	let memories = 0;

	// NOTE: each memory is capped by itself, so their number is what bounds an instance as a whole
	return (module: WebAssembly.Module, importObject: unknown) => {
		memories += memoriesOf.get(module) ?? 0;
		if (memories > MAX_MEMORIES) throw new Error(`the component has more than ${MAX_MEMORIES} memory`);
		return wasm.instantiate(module, importObject);
	};
}

/**
 * What is told of a call that threw. The `err` case of a `result` arrives as a thrown value that is not an Error (or
 * carries `payload`); an Error is a trap, and the instance cannot be trusted any more
 */
function failureOf(thrown: unknown): { error: unknown; trap: boolean } {
	const carried = typeof thrown === 'object' && thrown !== null && 'payload' in thrown;
	const trap = !carried && thrown instanceof Error;

	return {
		// Truncated: it is only ever written to the log
		error: carried ? truncated((thrown as { payload: unknown }).payload)
			: trap ? String(thrown.stack ?? thrown).slice(0, MAX_LOG_ATTRIBUTES)
			: truncated(thrown),
		trap,
	};
}

/** A failure as the component gave it (a variant), with its strings cut */
function truncated(failure: unknown): unknown {
	if (typeof failure === 'string') return failure.slice(0, MAX_LOG_ATTRIBUTES);
	if (typeof failure !== 'object' || failure === null) return failure;
	const { tag, val } = failure as { tag?: unknown; val?: unknown };
	return { tag, val: typeof val === 'string' ? val.slice(0, MAX_LOG_ATTRIBUTES) : undefined };
}

/** Transpiles one component, and is done */
async function transpile(main: MessagePort, data: TranspilerInput) {
	const { transpileBytes } = await import('@bytecodealliance/jco-transpile');
	const { files } = await transpileBytes(data.component, { name: 'component', instantiation: 'async' });

	for (const [name, content] of Object.entries(files)) {
		await mkdir(dirname(join(data.outDir, name)), { recursive: true });
		await writeFile(join(data.outDir, name), content as Uint8Array);
	}

	await writeFile(join(data.outDir, 'package.json'), '{"type":"module"}');
	main.postMessage({ type: 'transpiled' } satisfies FromTranspiler);
}

if (parentPort != null && workerData?.pluginWorker === true) {
	await run(parentPort, workerData as InstanceInput);
} else if (parentPort != null && workerData?.pluginTranspiler === true) {
	await transpile(parentPort, workerData as TranspilerInput);
}
