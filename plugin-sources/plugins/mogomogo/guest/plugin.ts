/**
 * The server half of mogomogo as a plugin: its endpoints and its stream channel, written against the generic
 * host interfaces only.
 * The call logic itself is the library (ThinaticSystem/mogomogo), unchanged.
 */
import * as config from 'honiplug:host/config@0.2.0';
import { delete as remove, expire, set } from 'honiplug:host/kv@0.2.0';
import * as scoredIndex from 'honiplug:host/scored-index@0.2.0';
import { publish, publishTo, sendToUser } from 'honiplug:host/events@0.2.0';
import { exists, getLite, visibleToCaller } from 'honiplug:host/users@0.2.0';
import { getOfCaller } from 'honiplug:host/policies@0.2.0';
import { log as moderationLog } from 'honiplug:host/moderation@0.2.0';
import { send } from 'honiplug:host/http-out@0.2.0';
import { write } from 'honiplug:host/logger@0.2.0';
import { isMogomogoNotFoundError, isMogomogoSessionNotFoundError, Mogomogo, type WebRtcServerProvider } from 'mogomogo';
import { RedisStorageProvider } from 'mogomogo/redis';
import { createWebRtcServerProvider, requiredSettings } from './call-server.ts';
import { createHostRedisClient } from './redis-over-kv.ts';

const CHANNEL = 'mogomogoingUsers';

/** A browser says every so often that it still speaks or listens: after this many times in a row without a word it is gone */
const KEEP_ALIVE_INTERVAL_SEC = 20;
const KEEP_ALIVE_TRIES = 3;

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

/** What this file reads of the settings; those of the call server are read by call-server.ts */
type Config = {
	iceServers: { urls: string | string[]; username?: string; credential?: string }[];
	/** Not declared by the manifest: only a test gives it, to not wait for minutes */
	keepAliveIntervalSec?: number;
	audio: { maxBitrate: number };
};

/** An error declared for the endpoint in the manifest */
class Declared extends Error {
	readonly declared: string;
	constructor(declared: string) {
		super(declared);
		this.declared = declared;
	}
}

const describe = (error: unknown): string => error instanceof Error ? `${error.name}: ${error.message}` : String(error);
const log = (level: 'info' | 'warn' | 'error', message: string, attributes?: Record<string, unknown>) =>
	write(level, message, attributes === undefined ? undefined : JSON.stringify(attributes));
const warn = (message: string, error: unknown) => log('warn', `${message}: ${describe(error)}`);

const readConfig = (): Config => JSON.parse(config.get()) as Config;
const isConfigured = () => requiredSettings.every(path => config.isSet(path));

/** The library's `fetch` option on top of the host's outbound HTTP (the adapter uses `ok`, `status`, `text` and `json`) */
const hostFetch = (async (input: URL | string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
	const response = send(
		init.method ?? 'GET',
		String(input),
		Object.entries(init.headers ?? {}).map(([name, value]) => ({ name, value })),
		init.body,
	);
	return {
		ok: response.status >= 200 && response.status < 300,
		status: response.status,
		text: async () => response.body,
		json: async () => JSON.parse(response.body) as unknown,
	};
}) as unknown as typeof fetch;

const keepAliveIntervalSec = (current: Config): number => current.keepAliveIntervalSec ?? KEEP_ALIVE_INTERVAL_SEC;
// Half an interval more than the tries, so that the last of them can still arrive
const sessionTimeoutMs = (current: Config): number => keepAliveIntervalSec(current) * 1000 * (KEEP_ALIVE_TRIES + 0.5);

const callServer = (current: Config): WebRtcServerProvider => createWebRtcServerProvider({ config: current, fetch: hostFetch });

const storageOptions = () => ({ redis: createHostRedisClient(), keyPrefix: 'mogomogo' });

const createCore = (
	current: Config,
	webRtcServerProvider: WebRtcServerProvider = callServer(current),
	storageProvider: RedisStorageProvider = new RedisStorageProvider(storageOptions()),
) => new Mogomogo({
	webRtcServerProvider,
	storageProvider,
	config: {
		sessionTimeout: sessionTimeoutMs(current),
		reportError: error => warn('Recovered from a mogomogo error', error),
	},
});

let cached: { key: string; core: Mogomogo } | null = null;

/** Also usable while the plugin is turned off: stopping and cleaning up must still work */
const core = (): Mogomogo => {
	if (!isConfigured()) throw new Declared('MOGOMOGO_DISABLED');
	const key = config.get();
	if (cached?.key === key) return cached.core;
	cached = { key, core: createCore(JSON.parse(key) as Config) };
	return cached.core;
};

const sfuUnavailable = (action: string, error: { operation: string | undefined; details: unknown }) => {
	log('error', `The WebRTC server failed to ${action} (${error.operation ?? 'unknown operation'})`, {
		operation: error.operation,
		details: error.details ?? null,
		error: describe(error),
	});
	return new Declared('MOGOMOGO_UNAVAILABLE');
};

const allowed = (policy: 'canMogomogo' | 'canListenMogomogo'): boolean => JSON.parse(getOfCaller(policy)) === true;

/** The user blocks the caller (or is gone): look as if they were not mogomogo-ing */
const isHiddenFromCaller = (userId: string): boolean => visibleToCaller([userId], false).length === 0;

/** Says once of each broadcast that it has ended, whichever call finds that out and however many do */
const tellStopped = (hostId: string, sessionId: string) => {
	if (set(`mogomogo:told:${sessionId}`, '1', DAY_MS, true)) publish(CHANNEL, 'stopped', JSON.stringify({ userId: hostId }), undefined);
};

/**
 * Closes the mogomogo of a user and says so, also when its time was already up: once its record is gone, the
 * clean-up would not say it any more. `closing` is for what else to say when it was open.
 *
 * Not `closeMogomogo` of the library: the record goes first here, and all is said before the call server is
 * told, which can take long.
 */
const closeAndTell = async (userId: string, closing?: () => void): Promise<{ wasOpen: boolean }> => {
	const mogomogo = core();
	const storage = new RedisStorageProvider(storageOptions());
	const record = await storage.loadMogomogo(userId);
	if (record === null) return { wasOpen: false };
	const wasOpen = record.lastActiveAt.getTime() >= Date.now() - sessionTimeoutMs(readConfig());
	// Only that record: when another one is saved there by now, the user goes on and nothing is said of an end
	if (await storage.deleteMogomogoOfMutterer(userId, record.muttererMogomogoSessionId)) {
		tellStopped(userId, record.muttererMogomogoSessionId);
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

	override async deleteMogomogo(mogomogoKey: string): Promise<void> {
		// Looked at again: since it was listed it may have been started anew, or closed by a call that says so
		const record = await this.loadMogomogo(mogomogoKey);
		if (record !== null && record.lastActiveAt.getTime() >= this.#olderThan.getTime()) return;
		await super.deleteMogomogo(mogomogoKey);
		if (record === null) return;
		try {
			tellStopped(mogomogoKey, record.muttererMogomogoSessionId);
		} catch (error) {
			warn('Failed to tell that a mogomogo is gone', error);
		}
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

const cleanUp = async (): Promise<void> => {
	if (!isConfigured()) return;
	const began = Date.now();
	const current = readConfig();
	// One at a time, so that nothing is said twice. Should this call be cut off, the lock ends by itself
	if (!set(CLEANING, '1', 30_000n, true)) return;
	try {
		await createCore(current, closingLater(callServer(current)), new CleaningStorage(storageOptions())).cleanUpOutdatedSessions({ limit: MAX_OUTDATED_TAPPERS });
		await closeWaiting(current, began);
	} finally {
		remove([CLEANING]);
	}
};

const publishListenersCount = async (userId: string, count?: number) => {
	try {
		const listenersCount = count ?? (await core().getMogomogo({ mogomogoKey: userId })).tappersCount;
		sendToUser(userId, 'mogomogoListenersCountUpdated', JSON.stringify({ listenersCount }));
	} catch (error) {
		warn('Failed to publish the listeners count', error);
	}
};

type Params = {
	sessionId?: string;
	userId?: string;
	sdp?: string;
	limit?: number;
	offset?: number;
	tracks?: { trackName: string; mid: string }[];
};
type Endpoint = (params: Params, me: string) => Promise<unknown>;

/** A browser refuses a connection altogether when a TURN server comes without a name or a password */
const iceServersFor = (current: Config) => current.iceServers
	.map(server => ({ ...server, urls: Array.isArray(server.urls) ? server.urls : [server.urls] }))
	.filter(server => {
		const complete = Boolean(server.username) && Boolean(server.credential) || !server.urls.some(url => /^turns?:/i.test(url));
		if (!complete) log('warn', 'A TURN server is left out: it has no username or no credential (is its environment variable set?)', { urls: server.urls });
		return complete;
	});

const clientConfig: Endpoint = async () => {
	const current = readConfig();
	const configured = isConfigured();
	return {
		iceServers: configured ? iceServersFor(current) : [],
		maxBitrate: configured ? Math.min(Math.max(current.audio.maxBitrate, 32_000), 510_000) : 0,
		keepAliveIntervalSec: keepAliveIntervalSec(current),
	};
};

/** Also without credential: `me` may be undefined */
const listUsers = async (params: Params) => {
	if (!config.isEnabled()) return [];
	const offset = params.offset ?? 0;
	const userIds = (await core().listOpenMogomogos({ limit: offset + (params.limit ?? 30) })).slice(offset);
	if (userIds.length === 0) return [];
	return getLite(visibleToCaller(userIds, true)).map(json => JSON.parse(json) as unknown);
};

const show = async (params: Params) => {
	const userId = params.userId ?? '';
	if (!config.isEnabled() || isHiddenFromCaller(userId)) return { isMogomogoing: false };
	return { isMogomogoing: (await core().getMogomogo({ mogomogoKey: userId })).isOpen };
};

const start: Endpoint = async (params, me) => {
	if (!allowed('canMogomogo')) throw new Declared('MOGOMOGO_NOT_ALLOWED');
	const mogomogo = core();
	let opened;
	try {
		opened = await mogomogo.openMogomogo({
			mogomogoKey: me,
			fromBrowser: { sessionDescription: { sdp: params.sdp ?? '' }, tracks: params.tracks ?? [] },
		});
	} catch (error) {
		if (mogomogo.isWebRtcServerProviderError(error)) throw sfuUnavailable('start mogomogo', error);
		throw error;
	}
	const [user] = getLite([me]);
	if (user !== undefined) publish(CHANNEL, 'started', user, me);
	return { sessionId: opened.session.mogomogoSessionId, sessionDescription: opened.toBrowser.sessionDescription };
};

const stop: Endpoint = async (params, me) => {
	const mogomogo = core();
	if (params.sessionId === undefined) {
		await closeAndTell(me);
		return null;
	}
	try {
		// Refuse to stop the session of somebody else
		await mogomogo.keepMutteringAlive({ mogomogoSessionId: params.sessionId, mogomogoKey: me });
		const { closedMogomogoKey } = await mogomogo.stopMuttering({ mogomogoSessionId: params.sessionId });
		if (closedMogomogoKey !== null) tellStopped(me, params.sessionId);
	} catch (error) {
		if (!isMogomogoSessionNotFoundError(error)) warn('Failed to stop mogomogo', error);
	}
	return null;
};

const keepAlive: Endpoint = async (params, me) => {
	if (!allowed('canMogomogo')) {
		await stop(params, me);
		throw new Declared('MOGOMOGO_NOT_ALLOWED');
	}
	try {
		const { tappersCount } = await core().keepMutteringAlive({ mogomogoSessionId: params.sessionId ?? '', mogomogoKey: me });
		return { listenersCount: tappersCount };
	} catch (error) {
		if (isMogomogoSessionNotFoundError(error)) throw new Declared(error.reason === 'replaced' ? 'MOGOMOGO_REPLACED' : 'NOT_MOGOMOGOING');
		throw error;
	}
};

const startListening: Endpoint = async (params, me) => {
	if (!allowed('canListenMogomogo')) throw new Declared('MOGOMOGO_LISTEN_NOT_ALLOWED');
	const userId = params.userId ?? '';
	if (me === userId || isHiddenFromCaller(userId)) throw new Declared('NOT_MOGOMOGOING');
	const mogomogo = core();
	try {
		const { session, toBrowser } = await mogomogo.tapMogomogo({ mogomogoKey: userId });
		// Awaited (fire-and-forget on Node): nothing may be left running after the export returns
		await publishListenersCount(userId);
		return {
			sessionId: session.mogomogoSessionId,
			tracks: toBrowser.tracks.map(({ mid }) => ({ mid })),
			requiresImmediateRenegotiation: toBrowser.requiresImmediateRenegotiation,
			sessionDescription: toBrowser.requiresImmediateRenegotiation ? toBrowser.sessionDescription : null,
		};
	} catch (error) {
		if (isMogomogoNotFoundError(error)) throw new Declared('NOT_MOGOMOGOING');
		if (mogomogo.isWebRtcServerProviderError(error)) throw sfuUnavailable('start listening', error);
		throw error;
	}
};

const renegotiate: Endpoint = async params => {
	const mogomogo = core();
	try {
		await mogomogo.renegotiateTapperSession({ mogomogoSessionId: params.sessionId ?? '', sessionDescription: { sdp: params.sdp ?? '' } });
		return null;
	} catch (error) {
		if (isMogomogoSessionNotFoundError(error)) throw new Declared('NO_SUCH_LISTEN_SESSION');
		if (mogomogo.isWebRtcServerProviderError(error)) throw sfuUnavailable('renegotiate listening', error);
		throw error;
	}
};

const stopListening: Endpoint = async params => {
	try {
		const { mogomogoKey, tappersCount } = await core().stopTapping({ mogomogoSessionId: params.sessionId ?? '' });
		if (mogomogoKey !== null) await publishListenersCount(mogomogoKey, tappersCount);
	} catch (error) {
		if (!isMogomogoSessionNotFoundError(error)) warn('Failed to stop listening', error);
	}
	return null;
};

const keepListeningAlive: Endpoint = async (params, me) => {
	if (!allowed('canListenMogomogo')) {
		await stopListening(params, me);
		throw new Declared('MOGOMOGO_LISTEN_NOT_ALLOWED');
	}
	try {
		let blockedBy: string | null = null;
		const { isMuttererActive, tappersCount } = await core().keepTappingAlive({
			mogomogoSessionId: params.sessionId ?? '',
			canKeepTapping: ({ mogomogoKey }) => {
				if (mogomogoKey === null || !isHiddenFromCaller(mogomogoKey)) return true;
				blockedBy = mogomogoKey;
				return false;
			},
		});
		if (blockedBy !== null) await publishListenersCount(blockedBy);
		return { isMogomogoing: isMuttererActive, listenersCount: tappersCount };
	} catch (error) {
		if (isMogomogoSessionNotFoundError(error)) throw new Declared('NO_SUCH_LISTEN_SESSION');
		throw error;
	}
};

const stopByModerator: Endpoint = async params => {
	const userId = params.userId ?? '';
	if (!exists(userId)) throw new Declared('NO_SUCH_USER');
	// Told before the call server is: one who starts again meanwhile must not take it to be about the new one
	const { wasOpen } = await closeAndTell(userId, () => sendToUser(userId, 'mogomogoStoppedByModerator', '{}'));
	if (!wasOpen) return { wasMogomogoing: false };
	moderationLog('stopMogomogo', userId, '{}');
	return { wasMogomogoing: true };
};

const ANONYMOUS: Record<string, (params: Params) => Promise<unknown>> = {
	'mogomogo/users': listUsers,
	'mogomogo/show': show,
};

const AUTHENTICATED: Record<string, Endpoint> = {
	'mogomogo/config': clientConfig,
	'mogomogo/speak/start': start,
	'mogomogo/speak/keep-alive': keepAlive,
	'mogomogo/speak/stop': stop,
	'mogomogo/listen/start': startListening,
	'mogomogo/listen/renegotiate': renegotiate,
	'mogomogo/listen/keep-alive': keepListeningAlive,
	'mogomogo/listen/stop': stopListening,
	'admin/mogomogo/stop': stopByModerator,
};

const dispatch = async (endpoint: string, me: string | undefined, params: Params): Promise<unknown> => {
	const anonymous = ANONYMOUS[endpoint];
	if (anonymous !== undefined) return anonymous(params);
	const run = AUTHENTICATED[endpoint];
	if (run === undefined || me === undefined) throw new Error(`Cannot handle ${endpoint}`);
	return run(params, me);
};

/**
 * To someone who was just unblocked and may see it again: the mogomogo of the one who unblocked them, if there is
 * one. To that user alone: nobody else was kept from seeing it.
 */
const showToUnblocked = async (blockerId: string, blockeeId: string): Promise<void> => {
	try {
		if (!(await core().getMogomogo({ mogomogoKey: blockerId })).isOpen) return;
		const users = getLite([blockerId, blockeeId]).map(json => ({ json, user: JSON.parse(json) as { id: string; host: string | null } }));
		const blocker = users.find(({ user }) => user.id === blockerId);
		// Only a user of this server has a stream here
		if (blocker === undefined || users.find(({ user }) => user.id === blockeeId)?.user.host !== null) return;
		publishTo(blockeeId, CHANNEL, 'started', blocker.json, blockerId);
	} catch (error) {
		warn('Failed to show the mogomogo to the unblocked user', error);
	}
};

/** componentize-js turns a thrown value into the `err` case of the `result` through `payload` */
const failure = (payload: unknown) => Object.assign(new Error('failure'), { payload });

export const handler = {
	init(): void {},
	async handleRequest(endpoint: string, callerId: string | undefined, params: string): Promise<string> {
		try {
			return JSON.stringify((await dispatch(endpoint, callerId, JSON.parse(params) as Params)) ?? null);
		} catch (error) {
			if (error instanceof Declared) throw failure({ tag: 'declared', val: error.declared });
			log('error', `${endpoint} failed: ${describe(error)}`);
			throw failure({ tag: 'internal', val: describe(error) });
		}
	},
	/** A suspended or deleted user stops mogomogo-ing at once. Their listening ends at the next clean-up. */
	async onEvent(name: string, payload: string): Promise<void> {
		if (name === 'blockingDeleted') {
			const { blockerId, blockeeId } = JSON.parse(payload) as { blockerId: string; blockeeId: string };
			await showToUnblocked(blockerId, blockeeId);
			return;
		}
		if (name !== 'userSuspended' && name !== 'userDeleted') return;
		const { userId } = JSON.parse(payload) as { userId: string };
		try {
			await closeAndTell(userId);
		} catch (error) {
			warn('Failed to stop the mogomogo of a suspended or deleted user', error);
		}
	},
	async onTimer(name: string): Promise<void> {
		if (name === 'cleanup') await cleanUp();
	},
	shutdown(): void {
		cached = null;
	},
};
