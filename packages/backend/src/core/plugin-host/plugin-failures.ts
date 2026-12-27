/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Which failures of a plugin are counted, and when there are too many. Both runners count the same way. What this
// server's side is to blame for is not counted, and the host finds that out by itself: never by what a plugin says.

import { BUDGET } from './plugin-budget.js';

export type FailureLimits = {
	failures: number;
	failureWindowMs: number;
	failuresWithoutSuccess: number;
	failuresPerDay: number;
	dayMs: number;
};

/** The counted failures of one plugin in one process */
export class FailureTally {
	/** When they happened, newest last, only inside the day */
	private at: number[] = [];
	/** Since the last call that was answered; time does not wear this away */
	private sinceSuccess = 0;

	constructor(private readonly limits: FailureLimits = BUDGET.runner.supervision) {}

	/** Counts one. Which limit is reached, in words, or null */
	public add(now: number = performance.now()): string | null {
		const { failures, failureWindowMs, failuresWithoutSuccess, failuresPerDay, dayMs } = this.limits;
		this.at = [...this.at.filter(at => now - at < dayMs), now];
		this.sinceSuccess++;
		if (this.inWindow(now) >= failures) return `${failures} failures within ${failureWindowMs / 1000}s`;
		if (this.sinceSuccess >= failuresWithoutSuccess) return `${failuresWithoutSuccess} failures without a success`;
		if (this.at.length >= failuresPerDay) return `${failuresPerDay} failures within ${dayMs / 3_600_000}h`;
		return null;
	}

	/** How many the next pause is to grow with */
	public streak(now: number = performance.now()): number {
		return Math.max(this.inWindow(now), this.sinceSuccess);
	}

	public success(): void {
		this.sinceSuccess = 0;
	}

	public forget(): void {
		this.at = [];
		this.sinceSuccess = 0;
	}

	private inWindow(now: number): number {
		return this.at.filter(at => now - at < this.limits.failureWindowMs).length;
	}
}

/**
 * Whether what went wrong in a part of the host is the fault of a server behind it (not reached, or in a state in
 * which it refuses). What a component can bring about by what it asks for, such as a value of another type, is not
 */
export function isServerSide(error: unknown): boolean {
	if (!(error instanceof Error)) return false;
	const code = String((error as { code?: unknown }).code ?? (error as { driverError?: { code?: unknown } }).driverError?.code ?? '');
	// Node's codes for a connection, and PostgreSQL's classes for one, for resources and for a shutdown
	if (/^(ECONNREFUSED|ECONNRESET|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|08\w{3}|53\w{3}|57P\w{2})$/.test(code)) return true;
	if (error.name === 'ReplyError') return /^(OOM|LOADING|READONLY|MASTERDOWN|MISCONF|NOREPLICAS)\b/.test(error.message);
	return /Connection is closed|Connection terminated|max retries per request|Stream isn't writeable|Command timed out|timeout exceeded when trying to connect/i.test(error.message);
}

/** What the host itself saw of the servers it depends on */
export class ServerHealth {
	private troubledAt = -Infinity;

	/** `probes`: one short question to each server */
	constructor(private readonly probes: readonly (() => Promise<unknown>)[], private readonly limits: { probeMs: number; troubleWindowMs: number } = BUDGET.health) {}

	/** Something that a server behind the host is to blame for has just happened */
	public note(): void {
		this.troubledAt = performance.now();
	}

	/** Asks the servers now. True also when something went wrong with one of them a moment ago */
	public async troubled(): Promise<boolean> {
		const recently = (): boolean => performance.now() - this.troubledAt <= this.limits.troubleWindowMs;
		if (recently()) return true;
		await Promise.all(this.probes.map(async probe => {
			let timer: NodeJS.Timeout | undefined;
			try {
				await Promise.race([probe(), new Promise((_, reject) => timer = setTimeout(() => reject(new Error('no answer')), this.limits.probeMs))]);
			} catch {
				this.note();
			} finally {
				clearTimeout(timer);
			}
		}));
		return recently();
	}
}
