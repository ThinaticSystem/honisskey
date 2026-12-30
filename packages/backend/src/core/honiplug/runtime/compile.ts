/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// From the component of a plugin to what an instance is made of: its JavaScript and its compiled modules. Transpiles it
// when the server first needs it, and keeps the output for the next start.
//
// The transpiled JavaScript runs with the server's rights, so it is only ever read from a directory that the
// host alone writes (never from the plugin's directory).

import * as fs from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { randomUUID } from 'node:crypto';
import { sha256Of } from '../misc/digest.js';
import { messageOf } from '../misc/error.js';
import { within } from '../misc/timing.js';
import type { TranspilerInput } from './protocol.js';
import { capModule } from './wasm-limits.js';
import type { Worker, WorkerOptions } from 'node:worker_threads';

// NOTE: the backend's type libraries declare `WebAssembly` as types only
const wasm = (globalThis as unknown as { WebAssembly: { compile(bytes: Uint8Array): Promise<WebAssembly.Module> } }).WebAssembly;

/**
 * Part of the cache path: output of another transpiler version is not reused. It names the version of
 * @bytecodealliance/jco-transpile in package.json; test/unit/honiplug/worker-threads.ts compares them
 */
export const TRANSPILER = 'jco-transpile-0.25.0';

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

export type Compiled = { componentJs: string; modules: Record<string, WebAssembly.Module>; memories: Record<string, number> };

/** Trying again gives the same, and it is not what the component does */
export class Unfit extends Error {}

/**
 * Reads, transpiles and compiles the component. `startWorker` starts the transpiler in a worker that ends with the
 * runtime; `stopped` says that the runtime has no use for the result any more
 */
export async function compileComponent(
	places: PluginPlaces,
	limits: PluginLimits,
	startWorker: (options: WorkerOptions) => Worker,
	stopped: () => boolean,
): Promise<Compiled> {
	const component = await fs.readFile(places.componentPath);
	const hash = sha256Of(component);
	if (hash !== places.componentSha256) throw new Unfit('the component changed on disk since the server loaded it: restart to review it');

	const fromPlugins = relative(places.pluginsDir, places.cacheRoot);
	if (fromPlugins === '' || (!fromPlugins.startsWith('..') && !isAbsolute(fromPlugins))) {
		throw new Unfit('the plugin cache directory must be outside the plugins directory');
	}

	const dir = join(places.cacheRoot, TRANSPILER, hash);
	const componentJs = join(dir, 'component.js');
	const exists = () => fs.stat(componentJs).then(() => true, () => false);

	if (!await exists()) {
		const temporary = `${dir}.${randomUUID()}`;
		try {
			await fs.mkdir(temporary, { recursive: true, mode: 0o700 });
		} catch (err) {
			throw new Error(`the plugin cache directory cannot be written: ${messageOf(err)}`, { cause: err });
		}

		try {
			if (stopped()) throw new Error('the plugin was stopped');
			await transpile(component, temporary, limits.prepareTimeoutMs, startWorker);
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
		const capped = capModule(await fs.readFile(join(dir, file)), limits.memoryBytes);
		modules[file] = await wasm.compile(capped.bytes);
		memories[file] = capped.memories;
	}

	return { componentJs, modules, memories };
}

async function transpile(
	component: Buffer,
	outDir: string,
	timeoutMs: number,
	startWorker: (options: WorkerOptions) => Worker,
): Promise<void> {
	const worker = startWorker({ workerData: { pluginTranspiler: true, component, outDir } satisfies TranspilerInput });
	try {
		await within(new Promise<void>((resolve, reject) => {
			worker.on('message', () => resolve());
			worker.on('error', reject);
			worker.on('exit', () => reject(new Error('transpiler exited')));
		}), timeoutMs, 'preparation');
	} finally {
		await worker.terminate();
	}
}
