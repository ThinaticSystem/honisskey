/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What the server and its worker threads (plugin-worker.ts) say to each other. Types only: the worker is built apart from
// the server, and nothing is shared between the two at run time

import type { MessagePort } from 'node:worker_threads';
import type { PluginReply } from './runner.js';

/** `workerData` of a worker that runs one instance */
export type InstanceInput = {
	pluginWorker: true;
	componentJs: string;
	modules: Record<string, WebAssembly.Module>;
	/** How many memories each module defines */
	memories: Record<string, number>;
	/** Where the answers of the host functions arrive */
	port: MessagePort;
	/** Set to 1 when an answer is there */
	signal: SharedArrayBuffer;
};

/** `workerData` of a worker that transpiles one component into `outDir` */
export type TranspilerInput = { pluginTranspiler: true; component: Uint8Array; outDir: string };

/** `deadline`: when the permit ends (see permit.ts). Later than that, no code is started */
export type ToWorker =
	| { instantiate: true; deadline: bigint }
	| { fn: string; args: unknown[]; deadline: bigint };

export type FromWorker =
	/** The component calls a host function, and its thread sleeps until a `HostReply` is there */
	| { type: 'host'; method: string; args: unknown[] }
	| { type: 'log'; level: string; message: string; attributes: string | undefined }
	/** Everything is loaded, and no code of the plugin has run yet */
	| { type: 'loaded' }
	/** Answers of `instantiate` */
	| { type: 'ready' | 'outdated' }
	/** Answers of a call */
	| { type: 'done'; outdated: true }
	| { type: 'done'; outdated?: undefined } & PluginReply;

/** The only word of a transpiler: the files are written */
export type FromTranspiler = { type: 'transpiled' };

/** `value` is what the host function gives, or what it says when it refuses */
export type HostReply = { ok: boolean; value: unknown };
