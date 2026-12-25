/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Things that happened in core, told once, in the process that did them (not broadcast to every process).
// Core services only call `emitCoreEvent`; they do not depend on the plugin host.

export type CoreEvents = {
	userSuspended: { userId: string };
	userDeleted: { userId: string };
	blockingDeleted: { blockerId: string; blockeeId: string };
};

export type CoreEventName = keyof CoreEvents;

/**
 * What a manifest can subscribe to, as the admin is told before approving it.
 * `whileOff`: also delivered to a plugin that is turned off, so that it can clean up.
 * `betweenUsers`: a matter between the signed-in users it names, who are shown to each other as such (not as to a visitor).
 */
export const CORE_EVENTS: Record<CoreEventName, { receives: string; whileOff: boolean; betweenUsers: boolean }> = {
	userSuspended: { receives: 'which user was suspended (the user id)', whileOff: true, betweenUsers: false },
	userDeleted: { receives: 'which user was deleted (the user id)', whileOff: true, betweenUsers: false },
	blockingDeleted: { receives: 'who unblocked whom (the ids of the blocker and of the user who was unblocked)', whileOff: false, betweenUsers: true },
};

type Listeners = { [TName in keyof CoreEvents]: ((payload: CoreEvents[TName]) => void)[] };

const listeners: Listeners = { userSuspended: [], userDeleted: [], blockingDeleted: [] };

/**
 * Tells one listener. A process that runs the API server and the job queue together has two application
 * contexts, so two listeners; the first one registered (the server's) handles the event.
 */
export function emitCoreEvent<TName extends keyof CoreEvents>(name: TName, payload: CoreEvents[TName]): void {
	listeners[name][0]?.(payload);
}

export function onCoreEvent<TName extends keyof CoreEvents>(name: TName, listener: (payload: CoreEvents[TName]) => void): () => void {
	listeners[name].push(listener);
	return () => {
		const index = listeners[name].indexOf(listener);
		if (index >= 0) listeners[name].splice(index, 1);
	};
}
