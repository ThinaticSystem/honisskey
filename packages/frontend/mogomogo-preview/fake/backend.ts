/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * @/utility/misskey-api.js の代わりの、ブラウザの中だけで動くダミーのサーバー
 *
 * mogomogo/* API を backend の MogomogoService と同じく、本物の mogomogo サーバーコア
 * (Mogomogo の API + MemoryStorageProvider) への橋渡しとして実装している。
 * WebRTC サーバー (SFU) だけダミーにしている。
 */

import { reactive, ref } from 'vue';
import { MemoryStorageProvider, Mogomogo } from 'mogomogo';
import type { WebRtcServerProvider } from 'mogomogo';
import { ALL_USERS, ME, MOCK_HOSTS } from './users.js';

export const pendingApiRequestsCount = ref(0);

/** プレビューの遅延とタイムアウト（本番より短くしている） */
const LATENCY_MS = 120;
const SESSION_TIMEOUT_SEC = 12;
const KEEP_ALIVE_INTERVAL_SEC = 3;

const tuneOf = (hostId: string) => MOCK_HOSTS.find(h => h.user.id === hostId)?.tune ?? 'tone';

// どのユーザーの曲かを offer に書いて返すダミーの SFU
let webRtcSessions = 0;
const webRtcSessionHost = new Map<string, string>();
const fakeSfu: WebRtcServerProvider = {
	createSession: async () => ({ sessionId: `sfu-${++webRtcSessions}` }),
	// @ts-expect-error オーバーロードをゆるく実装している
	createTrack: async (opts: { kind: 'send' | 'receive'; sessionId: string; tracks: readonly { sessionId?: string; }[] }) => {
		if (opts.kind === 'send') return { sessionDescription: { type: 'answer', sdp: 'preview-answer' } };
		const hostId = webRtcSessionHost.get(opts.tracks[0]?.sessionId ?? '') ?? '';
		return {
			tracks: opts.tracks.map((_, i) => ({ mid: `${i}` })),
			requiresImmediateRenegotiation: true,
			sessionDescription: { type: 'offer', sdp: `preview-offer:${tuneOf(hostId)}` },
		};
	},
	renegotiateSession: async () => {},
	closeTrack: async () => {},
};

const core = new Mogomogo({
	webRtcServerProvider: fakeSfu,
	storageProvider: new MemoryStorageProvider(),
	// debugMode: SFU のセッションIDを返させて、どのユーザーの曲かを引けるようにする
	config: { debugMode: true, sessionTimeout: SESSION_TIMEOUT_SEC * 1000 },
});

//#region ストリーム（mogomogoingUsers チャンネルの started / stopped）

const channelListeners = new Map<string, Set<(payload: any) => void>>();
export const fakeStream = {
	on() {
		// プレビューではつなぎ直さないので、_connected_ などは何もしない
	},
	useChannel() {
		return {
			on(type: string, listener: (payload: any) => void) {
				if (!channelListeners.has(type)) channelListeners.set(type, new Set());
				channelListeners.get(type)!.add(listener);
			},
		};
	},
};
const emit = (type: string, body: unknown) => {
	for (const listener of channelListeners.get(type) ?? []) listener(body);
};
const started = (hostId: string) => {
	const user = ALL_USERS.find(u => u.id === hostId);
	if (user) emit('started', user);
};
const stopped = (hostId: string) => emit('stopped', { userId: hostId });

//#endregion

class ApiError extends Error {
	constructor(public code: string) {
		super(code);
	}
}

async function startMockMogomogo(hostId: string): Promise<string> {
	const result = await core.openMogomogo({
		mogomogoKey: hostId,
		fromBrowser: { sessionDescription: { sdp: 'preview-offer' }, tracks: [{ trackName: 'audio', mid: '0' }] },
	});
	webRtcSessionHost.set(result.session.webRtcServerSessionId, hostId);
	started(hostId);
	return result.session.mogomogoSessionId;
}

async function stopMockMogomogo(hostId: string): Promise<void> {
	const { wasOpen } = await core.closeMogomogo({ mogomogoKey: hostId });
	if (wasOpen) stopped(hostId);
}

/** モゴモゴしている mutterer セッション（モックユーザーのキープアライブ用） */
const mockHostSessions = new Map<string, string>();

async function call(endpoint: string, data: Record<string, any>): Promise<unknown> {
	switch (endpoint) {
		case 'mogomogo/config':
			return { enabled: true, iceServers: [{ urls: ['stun:stun.cloudflare.com:3478'] }], maxBitrate: 256000, keepAliveIntervalSec: KEEP_ALIVE_INTERVAL_SEC };

		case 'mogomogo/users': {
			const ids = await core.listOpenMogomogos({ limit: data.limit ?? 30 });
			return ids.map(id => ALL_USERS.find(u => u.id === id)).filter(u => u != null);
		}

		case 'mogomogo/start': {
			const sessionId = await startMockMogomogo(ME.id);
			return { sessionId, sessionDescription: { type: 'answer', sdp: 'preview-answer' } };
		}

		case 'mogomogo/keep-alive': {
			const { tappersCount } = await core.keepMutteringAlive({ mogomogoSessionId: data.sessionId, mogomogoKey: ME.id }).catch(() => {
				throw new ApiError('NOT_MOGOMOGOING');
			});
			return { listenersCount: tappersCount };
		}

		case 'mogomogo/stop':
			if (data.sessionId == null) {
				await stopMockMogomogo(ME.id);
			} else {
				const { closedMogomogoKey } = await core.stopMuttering({ mogomogoSessionId: data.sessionId }).catch(() => ({ closedMogomogoKey: null }));
				if (closedMogomogoKey != null) stopped(closedMogomogoKey);
			}
			return undefined;

		case 'mogomogo-listen/start': {
			if (data.userId === ME.id) throw new ApiError('NOT_MOGOMOGOING');
			const { session, toBrowser } = await core.tapMogomogo({ mogomogoKey: data.userId }).catch(() => {
				throw new ApiError('NOT_MOGOMOGOING');
			});
			return {
				sessionId: session.mogomogoSessionId,
				tracks: toBrowser.tracks,
				requiresImmediateRenegotiation: toBrowser.requiresImmediateRenegotiation,
				sessionDescription: toBrowser.requiresImmediateRenegotiation ? toBrowser.sessionDescription : null,
			};
		}

		case 'mogomogo-listen/renegotiate':
			await core.renegotiateTapperSession({ mogomogoSessionId: data.sessionId, sessionDescription: { sdp: data.sdp } }).catch(() => {
				throw new ApiError('NO_SUCH_LISTEN_SESSION');
			});
			return undefined;

		case 'mogomogo-listen/keep-alive': {
			const { isMuttererActive, tappersCount } = await core.keepTappingAlive({ mogomogoSessionId: data.sessionId }).catch(() => {
				throw new ApiError('NO_SUCH_LISTEN_SESSION');
			});
			return { isMogomogoing: isMuttererActive, listenersCount: tappersCount };
		}

		case 'mogomogo-listen/stop':
			await core.stopTapping({ mogomogoSessionId: data.sessionId }).catch(() => {});
			return undefined;

		default:
			throw new ApiError('NO_SUCH_ENDPOINT');
	}
}

/** misskeyApi と同じ形。エラーは { code } で返す */
export async function misskeyApi(endpoint: string, data: Record<string, any> = {}): Promise<any> {
	pendingApiRequestsCount.value++;
	try {
		await new Promise(r => window.setTimeout(r, LATENCY_MS));
		apiLog.unshift({ at: new Date().toLocaleTimeString(), endpoint });
		if (apiLog.length > 30) apiLog.pop();
		return await call(endpoint, data);
	} catch (err) {
		throw err instanceof ApiError ? { code: err.code, message: err.code } : err;
	} finally {
		pendingApiRequestsCount.value--;
	}
}

//#region デモ操作（モックユーザーのモゴモゴと、架空の聞き手）

/** 呼ばれた API の記録（デモ操作パネルに出す） */
export const apiLog = reactive<{ at: string; endpoint: string; }[]>([]);

/** モックユーザーごとの架空の聞き手（tapper セッションID） */
const virtualListeners = new Map<string, string[]>();

export const demo = reactive({
	openMockHosts: new Set<string>(),
});

export async function setMockMogomogoing(hostId: string, open: boolean): Promise<void> {
	if (open) {
		mockHostSessions.set(hostId, await startMockMogomogo(hostId));
		demo.openMockHosts.add(hostId);
	} else {
		demo.openMockHosts.delete(hostId);
		virtualListeners.delete(hostId);
		mockHostSessions.delete(hostId);
		await stopMockMogomogo(hostId);
	}
}

/** 架空の聴き手を増やす・減らす（人数表示の確認用） */
export async function changeVirtualListeners(hostId: string, delta: number): Promise<void> {
	if (!(await core.getMogomogo({ mogomogoKey: hostId })).isOpen) return;
	const list = virtualListeners.get(hostId) ?? [];
	virtualListeners.set(hostId, list);
	if (delta > 0) {
		for (let i = 0; i < delta; i++) {
			const { session } = await core.tapMogomogo({ mogomogoKey: hostId });
			list.push(session.mogomogoSessionId);
		}
	} else {
		for (const id of list.splice(0, -delta)) await core.stopTapping({ mogomogoSessionId: id }).catch(() => {});
	}
}

export function virtualListenersCount(hostId: string): number {
	return virtualListeners.get(hostId)?.length ?? 0;
}

// モックユーザーと架空の聞き手のキープアライブ（本物のブラウザがすること）
window.setInterval(async () => {
	for (const hostId of demo.openMockHosts) {
		const sessionId = mockHostSessions.get(hostId);
		if (sessionId) await core.keepMutteringAlive({ mogomogoSessionId: sessionId }).catch(() => {});
	}
	for (const list of virtualListeners.values()) {
		for (const id of list) await core.keepTappingAlive({ mogomogoSessionId: id }).catch(() => {});
	}
	const { closedMogomogoKeys } = await core.cleanUpOutdatedSessions();
	for (const hostId of closedMogomogoKeys) stopped(hostId);
}, KEEP_ALIVE_INTERVAL_SEC * 1000);

/** 最初に2人をモゴモゴさせておく */
export async function seedDemo(): Promise<void> {
	await setMockMogomogoing(MOCK_HOSTS[0].user.id, true);
	await changeVirtualListeners(MOCK_HOSTS[0].user.id, 4);
	await setMockMogomogoing(MOCK_HOSTS[1].user.id, true);
	await changeVirtualListeners(MOCK_HOSTS[1].user.id, 1);
}

//#endregion
