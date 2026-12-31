/**
 * The server half of mogomogo as a plugin: its endpoints and what it does on the events and the timer of the host,
 * written against the generic host interfaces only.
 * The call logic itself is the library (ThinaticSystem/mogomogo), unchanged.
 */
import * as config from 'honiplug:host/config@0.2.0';
import { publish, publishTo, sendToUser } from 'honiplug:host/events@0.2.0';
import { exists, getLite, visibleToCaller } from 'honiplug:host/users@0.2.0';
import { getOfCaller } from 'honiplug:host/policies@0.2.0';
import { log as moderationLog } from 'honiplug:host/moderation@0.2.0';
import { isMogomogoNotFoundError, isMogomogoSessionNotFoundError } from 'mogomogo';
import { CHANNEL, type Config, core, Declared, describe, isConfigured, keepAliveIntervalSec, log, readConfig, warn } from './core.ts';
import { cleanUp, closeAndTell, tellStopped } from './ending.ts';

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
		if (!complete) {
			log('warn', 'A TURN server is left out: it has no username or no credential (is its environment variable set?)', { urls: server.urls });
		}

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
		if (closedMogomogoKey !== null) tellStopped(me);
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
		if (!config.isEnabled() || !(await core().getMogomogo({ mogomogoKey: blockerId })).isOpen) return;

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
		if (name === 'timer') {
			// The only timer of the manifest
			await cleanUp();
			return;
		}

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
};
