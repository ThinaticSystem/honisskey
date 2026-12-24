/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Things that happened in core, told once, in the process that did them (not broadcast to every process).
// Core services only call `emitCoreEvent`; they do not depend on the plugin host.


export type CoreEvents = {
	userSuspended: { userId: string };
	userDeleted: { userId: string };
};

type Listeners = { [TName in keyof CoreEvents]: ((payload: CoreEvents[TName]) => void)[] };

const listeners: Listeners = { userSuspended: [], userDeleted: [] };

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
