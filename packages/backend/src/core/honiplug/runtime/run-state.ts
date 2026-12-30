/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What one process has seen of running each plugin, by id. Gone with the process

type RunState = {
	/** Why this process could not run it, or null */
	failure: string | null;
	/** Why the last start failed while it is still tried again, or null */
	trouble: string | null;
	/** Since when there is a `failure` or a `trouble`, or null */
	since: Date | null;
	/** It is being started: not yet known whether it can run */
	preparing: boolean;
};

export class RunStates {
	private failures = new Map<string, string>();
	private troubles = new Map<string, string>();
	private sinces = new Map<string, Date>();
	private preparing = new Set<string>();

	public of(name: string): RunState {
		return {
			failure: this.failures.get(name) ?? null,
			trouble: this.troubles.get(name) ?? null,
			since: this.sinces.get(name) ?? null,
			preparing: this.preparing.has(name),
		};
	}

	public setPreparing(name: string, preparing: boolean): void {
		if (preparing) this.preparing.add(name);
		else this.preparing.delete(name);
	}

	public setFailure(name: string, reason: string | null): void {
		if (reason == null) this.failures.delete(name);
		else this.failures.set(name, reason);
		this.mark(name);
	}

	public setTrouble(name: string, reason: string | null): void {
		if (reason == null) this.troubles.delete(name);
		else this.troubles.set(name, reason);
		this.mark(name);
	}

	/** Keeps since when something is wrong, over the tries of which each has a reason of its own */
	private mark(name: string): void {
		if (!this.failures.has(name) && !this.troubles.has(name)) this.sinces.delete(name);
		else if (!this.sinces.has(name)) this.sinces.set(name, new Date());
	}
}
