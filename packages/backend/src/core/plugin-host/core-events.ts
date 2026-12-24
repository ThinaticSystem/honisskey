/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Things that happened in core, told once, in the process that did them (not broadcast to every process).
// Core services only call `emitCoreEvent`; they do not depend on the plugin host.

import { EventEmitter } from 'node:events';

export type CoreEvents = {
	userSuspended: { userId: string };
	userDeleted: { userId: string };
};

const emitter = new EventEmitter();

export function emitCoreEvent<TName extends keyof CoreEvents>(name: TName, payload: CoreEvents[TName]): void {
	emitter.emit(name, payload);
}

export function onCoreEvent<TName extends keyof CoreEvents>(name: TName, listener: (payload: CoreEvents[TName]) => void): () => void {
	emitter.on(name, listener);
	return () => emitter.off(name, listener);
}
