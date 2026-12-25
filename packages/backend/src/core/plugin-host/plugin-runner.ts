/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// How `PluginHostService` runs the component of one plugin, so that what runs it can be replaced without
// touching what decides whether it may run. `PluginRuntime` (worker threads of this process) does it now.

/** The functions a component exports that the host calls */
export type PluginFunction = 'init' | 'handleRequest' | 'onEvent' | 'onTimer';

/** How a call that started ended. `trap`: the instance cannot be used any more */
export type PluginReply =
	| { ok: true; value: unknown }
	| { ok: false; error: unknown; trap: boolean };

/** How long a call may wait for an instance, and how long it may then run. Left out: the runner's own limits */
export type CallOptions = { waitMs?: number; runMs?: number };

/** A call whose code did not start. `message` says why, for the log: it can quote the plugin */
export class PluginNotRun extends Error {
	constructor(
		/** `busy`: no free instance. `preparing`: not ready yet. `unavailable`: it cannot run. `revoked`: stopped */
		public readonly why: 'busy' | 'preparing' | 'unavailable' | 'revoked',
		message: string,
		options?: ErrorOptions,
	) {
		super(message, options);
		this.name = 'PluginNotRun';
	}
}

export interface PluginRunner<TContext> {
	/** Makes the instances now instead of at the first call. Rejects while the plugin cannot run, with the reason */
	start(): Promise<void>;
	/**
	 * Rejects with `PluginNotRun` when the code of this call did not start. Resolves when it did, also when it
	 * then failed.
	 */
	call(fn: PluginFunction, args: unknown[], context: TContext, options?: CallOptions): Promise<PluginReply>;
	/** Forgets a failure, so that the next call tries again */
	reset(): void;
	/** Ends every instance, also in the middle of a call. The next call starts over */
	stop(): void;
	close(): Promise<void>;
}
