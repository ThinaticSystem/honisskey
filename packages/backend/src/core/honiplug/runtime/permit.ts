/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Whether the code of a plugin may start. A permit is what was read of the approval in the database: it can start
// code until `permitMs()` after the reading began, and no longer. A revocation is answered only once every permit
// read before it has ended, so no code of the plugin starts after the answer, in any process and whether or not
// that process heard of the revocation. Every start of code (`create` and every call, `init` too) checks one at
// the place where the code starts.

import { BUDGET } from '../misc/budget.js';
import { messageOf } from '../misc/error.js';

/** `endsAt`: nanoseconds of CLOCK_MONOTONIC, the clock of `process.hrtime.bigint()` in every process of the machine */
export type Permit = { revocations: number; endsAt: bigint };

/** Reads the approval from the database; null when there is none */
export type PermitRead = () => Promise<Permit | null>;

/** How often a permit that was already over when it came is read again */
export const PERMIT_TRIES = 3;

/**
 * Why no code is started: `revoked`, the approval is not there; `host`, it, or what else the server has to read
 * before code starts, could not be read in time
 */
export class NoPermit extends Error {
	constructor(public readonly why: 'revoked' | 'host', message: string) {
		super(message);
		this.name = 'NoPermit';
	}
}

/**
 * How long a permit starts code, from when its reading began. A test can set a shorter time for the server.
 * Every process of the server has to have the same value: a revocation is answered after the time of the process
 * that answers it, and a permit of a process with a longer one would still start code then
 */
export function permitMs(): number {
	const set = Number(process.env.HONIPLUG_PERMIT_MS);
	return set > 0 ? Math.min(set, BUDGET.permit.ms) : BUDGET.permit.ms;
}

/** How long the answer of a revocation is held back, after the database has it */
export const revocationWaitMs = (): number => permitMs() + BUDGET.permit.marginMs;

/** A permit of a reading that began at `readAt` (`process.hrtime.bigint()`) */
export const permitOf = (revocations: number, readAt: bigint): Permit => ({
	revocations,
	endsAt: readAt + BigInt(Math.round(permitMs() * 1_000_000)),
});

/** The permit of a status that was read with a request or an event */
export const permitFrom = ({ revocations, readAt }: { revocations: number; readAt: bigint }): Permit => permitOf(revocations, readAt);

export const permitEnded = (permit: Permit): boolean => process.hrtime.bigint() >= permit.endsAt;

/**
 * `given` while it lasts, else one that is read now. Rejects with `NoPermit`, also when `read` rejects, which
 * has to give up by itself when it takes too long
 */
export async function validPermit(read: PermitRead, given?: Permit): Promise<Permit> {
	if (given !== undefined && !permitEnded(given)) return given;

	for (let i = 0; i < PERMIT_TRIES; i++) {
		let permit: Permit | null;
		try {
			permit = await read();
		} catch (err) {
			throw new NoPermit('host', `the approval could not be read: ${messageOf(err)}`);
		}

		if (permit === null) throw new NoPermit('revoked', 'the plugin is not approved');
		if (!permitEnded(permit)) return permit;
	}

	throw new NoPermit('host', 'the approval could not be read fast enough');
}
