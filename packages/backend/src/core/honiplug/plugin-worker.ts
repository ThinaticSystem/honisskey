/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Runs one instance of a component. The component calls the host synchronously, so this thread sleeps until the main
// thread has answered. A worker without `js` in its data only compiles the component for the others

import { basename } from 'node:path';
import { parentPort, receiveMessageOnPort, workerData, type MessagePort } from 'node:worker_threads';
import type { HoniPlugFunction, HoniPlugReply } from './runner.js';

export type CompiledComponent = { js: string; modules: Record<string, WebAssembly.Module> };
export type InstanceData = CompiledComponent & { port: MessagePort; signal: Int32Array };
export type InstanceMessage = { type: 'call'; name: string; args: unknown[] } | { type: 'reply'; reply: HoniPlugReply };
export type HostAnswer = { ok: boolean; value: unknown };

// The types of `WebAssembly` in the libraries of the backend have no functions
const wasm = (globalThis as any).WebAssembly;

const HOST_INTERFACES = ['kv', 'scored-index', 'events', 'users', 'policies', 'config', 'moderation', 'http-out', 'logger'];
// No sockets and no outgoing HTTP, which would bypass `http-out`
const WASI_INTERFACES = /^wasi:(cli|clocks|filesystem|io|random)\/|^wasi:http\/types$/;

async function compile(component: Uint8Array): Promise<CompiledComponent> {
	const { transpileBytes } = await import('@bytecodealliance/jco-transpile');
	const { files } = await transpileBytes(component, { name: 'component', instantiation: 'async' });

	const modules = Object.entries(files).filter(([name]) => name.endsWith('.wasm'))
		.map(async ([name, content]) => [name, await wasm.compile(content)] as const);
	return { js: Buffer.from(files['component.js']).toString('base64'), modules: Object.fromEntries(await Promise.all(modules)) };
}

async function instantiate({ js, modules, port, signal }: InstanceData) {
	const { WASIShim } = await import('@bytecodealliance/preview2-shim/instantiation');
	const component = await import(`data:text/javascript;base64,${js}`);

	const callHost = (name: string, args: unknown[]) => {
		Atomics.store(signal, 0, 0);
		parentPort!.postMessage({ type: 'call', name, args } satisfies InstanceMessage);
		// The wake-up for the last answer can come this late, so it alone says nothing
		while (Atomics.load(signal, 0) === 0) Atomics.wait(signal, 0, 0);

		const answer = receiveMessageOnPort(port)!.message as HostAnswer;
		// This is how an error of a `result` is given to a component
		if (!answer.ok) throw answer.value;
		return answer.value;
	};

	const wasi = new WASIShim({ sandbox: { preopens: {}, env: {}, args: [], enableNetwork: false } }).getImportObject();
	const imports = {
		...Object.fromEntries(Object.entries(wasi).filter(([name]) => WASI_INTERFACES.test(name))),
		...Object.fromEntries(HOST_INTERFACES.map(name => [`honiplug:host/${name}`, new Proxy({}, {
			get: (_, fn) => (...args: unknown[]) => callHost(`${name}.${String(fn)}`, args),
		})])),
	};

	return (await component.instantiate((path: string) => modules[basename(path)], imports, wasm.instantiate)).handler;
}

// The code is in the URL of its module, which would be on every line of a stack trace
Error.stackTraceLimit = 0;

if (workerData.js == null) {
	parentPort!.postMessage(await compile(workerData.component));
} else {
	const handler = await instantiate(workerData as InstanceData);

	const run = (fn: HoniPlugFunction, args: unknown[]): HoniPlugReply => {
		try {
			return { ok: true, value: handler[fn](...args) };
		} catch (err: any) {
			// What a `result` holds is thrown as it is or as `payload`. Any other error means that the instance broke down
			const trap = err instanceof Error && !('payload' in err);
			return { ok: false, error: trap ? err.message : err.payload ?? err, trap };
		}
	};

	const answer = (reply: HoniPlugReply) => parentPort!.postMessage({ type: 'reply', reply } satisfies InstanceMessage);

	parentPort!.on('message', ({ fn, args }) => answer(run(fn, args)));
	// It can be called from now on
	answer({ ok: true, value: null });
}
