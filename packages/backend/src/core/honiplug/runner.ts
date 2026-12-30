/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { MiLocalUser } from '@/models/User.js';
import type { HoniPlug } from './plugin.js';
import type { HoniPlugStatus } from './HoniPlugService.js';

/** For whom the code of a plugin runs, and about whom */
export type HoniPlugInvocation = {
	plugin: HoniPlug;
	status: HoniPlugStatus;
	caller: MiLocalUser | null;
	/** Users that the parameters or the core event name */
	subjects: Set<string>;
	/** A core event between users who may see each other */
	isEvent: boolean;
	asModerator: boolean;
};

export type HoniPlugFunction = 'init' | 'handleRequest' | 'onEvent' | 'onTimer';

/** `trap`: the code broke down, instead of returning an error */
export type HoniPlugReply = { ok: true; value: any } | { ok: false; error: any; trap: boolean };

/** What runs the code of one plugin. It could be another process than this one */
export interface HoniPlugRunner {
	/** Why it could not be started, or null */
	failure: string | null;
	/** Throws `HoniPlugNotRun` when the code did not start */
	call(fn: HoniPlugFunction, args: unknown[], invocation: HoniPlugInvocation, maxWait: number): Promise<HoniPlugReply>;
	/** Makes sure that a call can start at once */
	warmUp(invocation: HoniPlugInvocation): Promise<void>;
	/** Ends everything that runs. The runner cannot be used after this */
	close(): Promise<void>;
}

export class HoniPlugNotRun extends Error {
	constructor(public readonly why: 'busy' | 'unavailable', message: string) {
		super(message);
	}
}
