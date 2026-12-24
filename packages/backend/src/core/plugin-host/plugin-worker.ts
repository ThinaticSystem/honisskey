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
import { WASIShim } from '@bytecodealliance/preview2-shim/instantiation';

/** The only WASI interfaces a component is given. No sockets and no outgoing HTTP: those would bypass `http-out` */
const WASI_ALLOWED = /^wasi:(cli|clocks|filesystem|io|random)\/|^wasi:http\/types$/;

if (parentPort != null && workerData?.pluginWorker === true) {
	await run(parentPort, workerData as { componentJs: string; modules: Record<string, WebAssembly.Module>; port: MessagePort; signal: SharedArrayBuffer });
} else if (parentPort != null && workerData?.pluginTranspiler === true) {
	await transpile(parentPort, workerData as { component: Uint8Array; outDir: string });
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

async function run(main: MessagePort, data: { componentJs: string; modules: Record<string, WebAssembly.Module>; port: MessagePort; signal: SharedArrayBuffer }) {
	const signal = new Int32Array(data.signal);

	const call = (method: string, args: unknown[]): unknown => {
		Atomics.store(signal, 0, 0);
		main.postMessage({ type: 'host', method, args });
		Atomics.wait(signal, 0, 0);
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
	imports['honi:plugin-host/kv'] = bridge('kv', ['get', 'set', 'delete', 'expire']);
	imports['honi:plugin-host/scored-index'] = bridge('index', ['add', 'remove', 'count', 'range', 'removeRange']);
	imports['honi:plugin-host/events'] = bridge('events', ['sendToUser', 'publish']);
	imports['honi:plugin-host/users'] = bridge('users', ['exists', 'visibleToCaller', 'getLite']);
	imports['honi:plugin-host/policies'] = bridge('policies', ['getOfCaller']);
	imports['honi:plugin-host/config'] = bridge('config', ['get', 'isSet', 'isEnabled']);
	imports['honi:plugin-host/user-settings'] = bridge('userSettings', ['get']);
	imports['honi:plugin-host/moderation'] = bridge('moderation', ['log']);
	imports['honi:plugin-host/http-out'] = bridge('httpOut', ['send']);
	imports['honi:plugin-host/logger'] = {
		write: (level: string, message: string, attributes: string | undefined) =>
			main.postMessage({ type: 'log', level, message, attributes }),
	};

	const { instantiate } = await import(pathToFileURL(data.componentJs).href);
	const instance = await instantiate((name: string) => data.modules[basename(name)], imports).catch((err: unknown) => {
		// Typically an import the host does not give, such as a socket
		throw new Error(`the component cannot be instantiated with what the host provides: ${err instanceof Error ? err.message : String(err)}`);
	});
	const handler = instance.handler ?? instance;

	main.on('message', (message: { fn: string; args: unknown[] }) => {
		try {
			const value = handler[message.fn](...message.args);
			main.postMessage({ type: 'done', ok: true, value });
		} catch (error) {
			// The `err` case of a `result` arrives as a thrown value that is not an Error (or carries `payload`);
			// an Error is a trap, and the instance cannot be trusted any more
			const carried = typeof error === 'object' && error !== null && 'payload' in error;
			const trap = !carried && error instanceof Error;
			main.postMessage({
				type: 'done',
				ok: false,
				error: carried ? (error as { payload: unknown }).payload : trap ? String((error as Error).stack ?? error) : error,
				trap,
			});
		}
	});
	main.postMessage({ type: 'ready' });
}
