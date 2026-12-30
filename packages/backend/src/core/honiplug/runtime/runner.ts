/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// How `HoniPlugService` runs the component of one plugin, so that what runs it can be replaced without
// touching what decides whether it may run. `PluginRuntime` (worker threads of this process) does it.

import type { PluginManifest } from '../manifest/manifest.js';
import type { Permit } from './permit.js';

/** The functions a component exports that the host calls */
export type PluginFunction = 'init' | 'handleRequest' | 'onEvent' | 'onTimer';

/** How a call that started ended. `trap`: the instance cannot be used any more */
export type PluginReply =
	| { ok: true; value: unknown }
	| { ok: false; error: unknown; trap: boolean };

export type CallOptions = {
	/** For an `event` and a `timer`: `performance.now()` after which a call that could not start is given up */
	until?: number;
	/** What was read of the approval with the context. A call is not run under another number of revocations */
	permit?: Permit;
};

/** A call whose code did not start. `message` says why, for the log: it can quote the plugin */
export class PluginNotRun extends Error {
	constructor(
		/**
		 * `busy`: no free instance. `preparing`: not ready yet, or a start that failed is still tried again.
		 * `unavailable`: it cannot run. `revoked`: stopped. `host`: this server's side kept it from starting
		 */
		public readonly why: 'busy' | 'preparing' | 'unavailable' | 'revoked' | 'host',
		message: string,
		options?: ErrorOptions,
	) {
		super(message, options);
		this.name = 'PluginNotRun';
	}
}

export interface PluginRunner<TContext> {
	/** Makes the instances now instead of at the first call. Rejects while the plugin cannot run, with the reason */
	start(revocations?: number): Promise<void>;
	/**
	 * Rejects with `PluginNotRun` when the code of this call did not start. Resolves when it did, also when it
	 * then failed. After `close` it rejects with `unavailable`.
	 * Someone waits for the answer of a `handleRequest`, so its wait for a free instance is limited; `onEvent` and
	 * `onTimer` wait until one is free.
	 */
	call(fn: PluginFunction, args: unknown[], context: TContext, options?: CallOptions): Promise<PluginReply>;
	/** Forgets a failure, so that the next call tries again */
	reset(): void;
	/**
	 * Ends every instance, also in the middle of a call. The next call starts over. With `revocations`, only what
	 * was started under fewer of them is ended, and from then on a permit of fewer starts nothing
	 */
	stop(revocations?: number): void;
	close(): Promise<void>;
}

export type LoadedPlugin<TContext> = {
	manifest: PluginManifest;
	/** Null for a plugin without a component: nothing of it runs on the server */
	runtime: PluginRunner<TContext> | null;
};
