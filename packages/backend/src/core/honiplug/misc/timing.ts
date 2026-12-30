/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Waiting: for a time, and no longer than a time

import { BUDGET } from './budget.js';

/** How long to wait before the next try after failures in a row, `round` of them so far */
export const pauseMs = (round: number): number => {
	const { environmentFirstPauseMs, environmentPauseMs } = BUDGET.runner.supervision;
	return Math.min(environmentFirstPauseMs * 2 ** (round - 1), environmentPauseMs);
};

/** The wait before the next try. It keeps no process running */
export const pause = (round: number): Promise<void> => new Promise(resolve => setTimeout(resolve, pauseMs(round)).unref());

/** The answer of `promise`, or a rejection that says `what` took longer than `ms`. What it does is not stopped */
export async function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
	let timer: NodeJS.Timeout | undefined;
	const late = new Promise<never>((_, reject) => timer = setTimeout(() => reject(new Error(`${what} did not finish within ${ms}ms`)), ms));

	try {
		return await Promise.race([promise, late]);
	} finally {
		clearTimeout(timer);
	}
}
