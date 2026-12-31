/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * Everything that ends a mogomogo and says so, once: a stop, the event of the host, and the clean-up of those that
 * nobody keeps alive any more.
 */
import { delete as remove, expire, set } from 'honiplug:host/kv@0.2.0';
import * as scoredIndex from 'honiplug:host/scored-index@0.2.0';
import { publish } from 'honiplug:host/events@0.2.0';
import { isMogomogoSessionNotFoundError, type WebRtcServerProvider } from 'mogomogo';
import { RedisStorageProvider } from 'mogomogo/redis';
import {
	callServer,
	CHANNEL,
	type Config,
	core,
	createCore,
	isConfigured,
	readConfig,
	sessionTimeoutMs,
	storageOptions,
	warn,
} from './core.ts';

/** What one clean-up does at most: the rest waits for the next one */
const MAX_CLOSED_MOGOMOGOS = 50;
const MAX_OUTDATED_TAPPERS = 100;
const MAX_SFU_CLOSES = 20;
/** No further close is begun after this long: each may take the 10s of the upstream, and the call has 30s */
const SFU_CLOSES_BEGIN_WITHIN_MS = 10_000;
/** What the clean-up has still to close on the call server, oldest first */
const CLOSING = 'mogomogo:closing';
const CLEANING = 'mogomogo:cleaning';
const DAY_MS = 86_400_000n;

/** Says that a broadcast has ended: to be called only by the one call that removed its record */
export const tellStopped = (hostId: string) => {
	publish(CHANNEL, 'stopped', JSON.stringify({ userId: hostId }), undefined);
};

/**
 * Closes the mogomogo of a user and says so, also when its time was already up: once its record is gone, the
 * clean-up would not say it any more. `closing` is for what else to say when it was open.
 *
 * Not `closeMogomogo` of the library: the record goes first here, and all is said before the call server is
 * told, which can take long.
 */
export const closeAndTell = async (userId: string, closing?: () => void): Promise<{ wasOpen: boolean }> => {
	const mogomogo = core();
	const storage = new RedisStorageProvider(storageOptions());
	const record = await storage.loadMogomogo(userId);
	if (record === null) return { wasOpen: false };

	const wasOpen = record.lastActiveAt.getTime() >= Date.now() - sessionTimeoutMs(readConfig());
	// Only that record: when another one is saved there by now, the user goes on and nothing is said of an end
	if (await storage.deleteMogomogoOfMutterer(userId, record.muttererMogomogoSessionId)) {
		tellStopped(userId);
	}
	if (wasOpen) closing?.();

	try {
		await mogomogo.stopMuttering({ mogomogoSessionId: record.muttererMogomogoSessionId });
	} catch (error) {
		if (!isMogomogoSessionNotFoundError(error)) throw error;
	}

	return { wasOpen };
};

type Close = Parameters<WebRtcServerProvider['closeTrack']>[0];

/** For the clean-up: what the library would close is only written down, so that nobody waits for the call server */
const closingLater = (server: WebRtcServerProvider): WebRtcServerProvider => ({
	createSession: server.createSession.bind(server),
	createTrack: server.createTrack.bind(server),
	renegotiateSession: server.renegotiateSession.bind(server),
	closeTrack: async (close: Close) => {
		scoredIndex.add(CLOSING, Date.now(), JSON.stringify(close));
		expire(CLOSING, DAY_MS);
	},
});

/** For the clean-up: tells of each mogomogo as soon as it is found gone, before anything else can fail */
class CleaningStorage extends RedisStorageProvider {
	#olderThan = new Date(0);

	override async listOutdatedMogomogos(olderThan: Date) {
		this.#olderThan = olderThan;
		return (await super.listOutdatedMogomogos(olderThan)).slice(0, MAX_CLOSED_MOGOMOGOS);
	}

	/** The library deletes what it listed without looking again */
	override async deleteMogomogo(mogomogoKey: string): Promise<void> {
		const record = await this.loadMogomogo(mogomogoKey);
		if (record === null) return super.deleteMogomogo(mogomogoKey);
		if (record.lastActiveAt.getTime() >= this.#olderThan.getTime()) return;
		await this.deleteMogomogoOfMutterer(mogomogoKey, record.muttererMogomogoSessionId);
	}

	override async deleteMogomogoOfMutterer(mogomogoKey: string, muttererMogomogoSessionId: string): Promise<boolean> {
		if (!await super.deleteMogomogoOfMutterer(mogomogoKey, muttererMogomogoSessionId)) return false;

		try {
			tellStopped(mogomogoKey);
		} catch (error) {
			warn('Failed to tell that a mogomogo is gone', error);
		}

		return true;
	}

	/** `cleanUp` holds a lock of its own only while it runs: the library's would outlast the time between two timers */
	override async tryLock(): Promise<boolean> {
		return true;
	}
}

const closeWaiting = async (current: Config, began: number): Promise<void> => {
	const sfu = callServer(current);
	for (const written of scoredIndex.range(CLOSING, { tag: 'unbounded' }, { tag: 'unbounded' }, false, 0, MAX_SFU_CLOSES)) {
		if (Date.now() - began >= SFU_CLOSES_BEGIN_WITHIN_MS) return;

		// Forgotten first: a close that does not come back is not tried again, as in the library
		scoredIndex.remove(CLOSING, [written]);

		try {
			await sfu.closeTrack(JSON.parse(written) as Close);
		} catch (error) {
			warn('Recovered from a mogomogo error', error);
		}
	}
};

export const cleanUp = async (): Promise<void> => {
	if (!isConfigured()) return;

	const began = Date.now();
	const current = readConfig();
	// One at a time, so that nothing is said twice. Should this call be cut off, the lock ends by itself
	if (!set(CLEANING, '1', 30_000n, true)) return;

	try {
		const cleaning = createCore(current, closingLater(callServer(current)), new CleaningStorage(storageOptions()));
		await cleaning.cleanUpOutdatedSessions({ limit: MAX_OUTDATED_TAPPERS });
		await closeWaiting(current, began);
	} finally {
		remove([CLEANING]);
	}
};
