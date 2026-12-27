/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Core events on their way to one plugin. Each plugin has a list of its own, so that one that does not come back
// holds no other one. An event is given at most once: what this server's side kept from starting is tried again,
// and what may have started is not. In a process that only works on jobs, to give an event is to write it into a
// list in Valkey, from which a process that runs plugins takes it.

import { BUDGET } from './plugin-budget.js';
import { CORE_EVENTS, type CoreEventName, type CoreEvents } from './core-events.js';

export type PluginEvent = {
	name: CoreEventName;
	payload: CoreEvents[CoreEventName];
	/** `Date.now()` when it happened, the clock that processes share */
	at: number;
	/** The number of revocations when it happened, or null when the plugin was not approved then */
	revocations: Promise<number | null>;
};

export const eventListKey = (pluginId: string): string => `plugin:${pluginId}:events`;

export const writeEvent = ({ name, payload, at }: PluginEvent, revocations: number): string => JSON.stringify({ name, payload, at, revocations });

/** The event of a text that `writeEvent` made, or null */
export function readEvent(text: string): PluginEvent | null {
	try {
		const { name, payload, at, revocations } = JSON.parse(text) as { name: CoreEventName; payload: PluginEvent['payload']; at: number; revocations: number };
		if (!Object.hasOwn(CORE_EVENTS, name) || typeof payload !== 'object' || payload === null || !Number.isFinite(at) || !Number.isInteger(revocations)) return null;
		return { name, payload, at, revocations: Promise.resolve(revocations) };
	} catch {
		return null;
	}
}

/** Before what this server's side kept from starting is tried again, after try number `round` */
export const pauseMs = (round: number): number => {
	const { environmentFirstPauseMs, environmentPauseMs } = BUDGET.runner.supervision;
	return Math.min(environmentFirstPauseMs * 2 ** (round - 1), environmentPauseMs);
};

/** The events of one plugin, given one after another */
export class EventList {
	private waiting: PluginEvent[] = [];
	private working = false;
	/** Something may have come since the lists were last looked into */
	private again = false;
	private closed = false;
	private wake: (() => void) | null = null;

	constructor(
		/** False: not given, and to be tried again. Does not reject */
		private readonly give: (event: PluginEvent) => Promise<boolean>,
		/** The next event that another process has written, or null. Does not reject */
		private readonly take: () => Promise<PluginEvent | null>,
		private readonly thrownAway: (why: string) => void,
	) {}

	public add(event: PluginEvent): void {
		this.waiting.push(event);
		if (this.waiting.length > BUDGET.events.waiting) {
			this.thrownAway(`more than ${BUDGET.events.waiting} events wait: the oldest, ${this.waiting.shift()!.name}, was thrown away`);
		}
		this.look();
	}

	/** Gives what waits here, and then what other processes have written */
	public look(): void {
		this.again = true;
		if (!this.working) void this.work();
	}

	public close(): void {
		this.closed = true;
		this.waiting = [];
		this.wake?.();
	}

	private async work(): Promise<void> {
		this.working = true;
		while (!this.closed && this.again) {
			this.again = false;
			for (let event; !this.closed && (event = this.waiting.shift() ?? await this.take()) !== null;) await this.deliver(event);
		}
		this.working = false;
	}

	private async deliver(event: PluginEvent): Promise<void> {
		for (let round = 1; !this.closed; round++) {
			if (Date.now() - event.at > BUDGET.events.maxAgeMs) {
				return this.thrownAway(`${event.name} is older than ${BUDGET.events.maxAgeMs}ms and was thrown away`);
			}
			if (await this.give(event)) return;
			await new Promise<void>(resolve => {
				const timer = setTimeout(resolve, pauseMs(round));
				timer.unref();
				this.wake = () => {
					clearTimeout(timer);
					resolve();
				};
			});
		}
	}
}
