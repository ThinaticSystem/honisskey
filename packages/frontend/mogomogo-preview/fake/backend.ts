/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * @/utility/misskey-api.js の代わりの、ブラウザの中だけで動くダミーのサーバー
 *
 * mogomogo/* API を backend の MogomogoService と同じ考え方で実装している。
 * 人数の数え方やタイムアウトには本物の mogomogo サーバーコア (Mogomogo + MemoryStorageProvider) を使い、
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

// どの部屋の曲かを offer に書いて返すダミーの SFU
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
	// debugMode: SFU のセッションIDを返させて、どの部屋の曲かを引けるようにする
	config: { debugMode: true, sessionTimeout: SESSION_TIMEOUT_SEC * 1000 },
});

/** 部屋（キー: ホストのユーザーID, 値: mutterer セッションID）。開いた順 */
const rooms = new Map<string, string>();

//#region ストリーム（mogomogoStarted / mogomogoEnded のブロードキャスト）

const streamListeners = new Map<string, Set<(payload: any) => void>>();
export const fakeStream = {
	on(type: string, listener: (payload: any) => void) {
		if (!streamListeners.has(type)) streamListeners.set(type, new Set());
		streamListeners.get(type)!.add(listener);
	},
};
const broadcast = (type: string, body: unknown) => {
	for (const listener of streamListeners.get(type) ?? []) listener(body);
};

//#endregion

class ApiError extends Error {
	constructor(public code: string) {
		super(code);
	}
}

async function openRoom(hostId: string): Promise<string> {
	const existing = rooms.get(hostId);
	if (existing) await core.stopMuttering({ mogomogoSessionId: existing }).catch(() => {});
	const result = await core.startMuttering({
		fromBrowser: { sessionDescription: { sdp: 'preview-offer' }, tracks: [{ trackName: 'audio', mid: '0' }] },
	});
	webRtcSessionHost.set(result.session.webRtcServerSessionId, hostId);
	rooms.delete(hostId);
	rooms.set(hostId, result.session.mogomogoSessionId);
	broadcast('mogomogoStarted', { userId: hostId });
	return result.session.mogomogoSessionId;
}

async function closeRoom(hostId: string): Promise<void> {
	const sessionId = rooms.get(hostId);
	if (!sessionId) return;
	rooms.delete(hostId);
	await core.stopMuttering({ mogomogoSessionId: sessionId }).catch(() => {});
	broadcast('mogomogoEnded', { userId: hostId });
}

async function call(endpoint: string, data: Record<string, any>): Promise<unknown> {
	switch (endpoint) {
		case 'mogomogo/config':
			return { enabled: true, iceServers: [{ urls: ['stun:stun.cloudflare.com:3478'] }], maxBitrate: 256000, keepAliveIntervalSec: KEEP_ALIVE_INTERVAL_SEC };

		case 'mogomogo/rooms': {
			const ids = [...rooms.keys()].reverse();
			return ids.map(id => ALL_USERS.find(u => u.id === id)).filter(u => u != null);
		}

		case 'mogomogo/room': {
			const sessionId = rooms.get(data.userId);
			if (!sessionId || !(await core.isMutteringActive({ mogomogoSessionId: sessionId }))) return { isOpen: false, listenersCount: 0 };
			return { isOpen: true, listenersCount: await core.countTappers({ muttererMogomogoSessionId: sessionId }) };
		}

		case 'mogomogo/host/open': {
			await openRoom(ME.id);
			return { sessionDescription: { type: 'answer', sdp: 'preview-answer' } };
		}

		case 'mogomogo/host/keep-alive': {
			const sessionId = rooms.get(ME.id);
			if (!sessionId) throw new ApiError('NO_SUCH_ROOM');
			const { tappersCount } = await core.keepMutteringAlive({ mogomogoSessionId: sessionId }).catch(() => {
				throw new ApiError('NO_SUCH_ROOM');
			});
			return { listenersCount: tappersCount };
		}

		case 'mogomogo/host/close':
			await closeRoom(ME.id);
			return undefined;

		case 'mogomogo/listen/join': {
			if (data.userId === ME.id) throw new ApiError('NO_SUCH_ROOM');
			const sessionId = rooms.get(data.userId);
			if (!sessionId) throw new ApiError('NO_SUCH_ROOM');
			const { session, toBrowser } = await core.startTapping({ muttererMogomogoSessionId: sessionId }).catch(() => {
				throw new ApiError('NO_SUCH_ROOM');
			});
			return {
				listenerSessionId: session.mogomogoSessionId,
				tracks: toBrowser.tracks,
				requiresImmediateRenegotiation: toBrowser.requiresImmediateRenegotiation,
				sessionDescription: toBrowser.requiresImmediateRenegotiation ? toBrowser.sessionDescription : null,
			};
		}

		case 'mogomogo/listen/renegotiate':
			await core.renegotiateTapperSession({ mogomogoSessionId: data.listenerSessionId, sessionDescription: { sdp: data.sdp } }).catch(() => {
				throw new ApiError('NO_SUCH_LISTENER_SESSION');
			});
			return undefined;

		case 'mogomogo/listen/keep-alive': {
			const { isMuttererActive, tappersCount } = await core.keepTappingAlive({ mogomogoSessionId: data.listenerSessionId }).catch(() => {
				throw new ApiError('NO_SUCH_LISTENER_SESSION');
			});
			return { isRoomOpen: isMuttererActive, listenersCount: tappersCount };
		}

		case 'mogomogo/listen/leave':
			await core.stopTapping({ mogomogoSessionId: data.listenerSessionId }).catch(() => {});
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

//#region デモ操作（モックユーザーの部屋と、架空の聴き手）

/** 呼ばれた API の記録（デモ操作パネルに出す） */
export const apiLog = reactive<{ at: string; endpoint: string; }[]>([]);

/** 部屋ごとの架空の聴き手（tapper セッションID） */
const virtualListeners = new Map<string, string[]>();

export const demo = reactive({
	openMockHosts: new Set<string>(),
});

export async function setMockRoomOpen(hostId: string, open: boolean): Promise<void> {
	if (open) {
		await openRoom(hostId);
		demo.openMockHosts.add(hostId);
	} else {
		demo.openMockHosts.delete(hostId);
		virtualListeners.delete(hostId);
		await closeRoom(hostId);
	}
}

/** 架空の聴き手を増やす・減らす（人数表示の確認用） */
export async function changeVirtualListeners(hostId: string, delta: number): Promise<void> {
	const sessionId = rooms.get(hostId);
	if (!sessionId) return;
	const list = virtualListeners.get(hostId) ?? [];
	virtualListeners.set(hostId, list);
	if (delta > 0) {
		for (let i = 0; i < delta; i++) {
			const { session } = await core.startTapping({ muttererMogomogoSessionId: sessionId });
			list.push(session.mogomogoSessionId);
		}
	} else {
		for (const id of list.splice(0, -delta)) await core.stopTapping({ mogomogoSessionId: id }).catch(() => {});
	}
}

export function virtualListenersCount(hostId: string): number {
	return virtualListeners.get(hostId)?.length ?? 0;
}

// モックの部屋と架空の聴き手のキープアライブ（本物のホストや聴き手のブラウザがすること）
window.setInterval(async () => {
	for (const hostId of demo.openMockHosts) {
		const sessionId = rooms.get(hostId);
		if (sessionId) await core.keepMutteringAlive({ mogomogoSessionId: sessionId }).catch(() => {});
	}
	for (const list of virtualListeners.values()) {
		for (const id of list) await core.keepTappingAlive({ mogomogoSessionId: id }).catch(() => {});
	}
	await core.cleanUpOutdatedSessions();
}, KEEP_ALIVE_INTERVAL_SEC * 1000);

/** 最初に2つの部屋を開いておく */
export async function seedDemo(): Promise<void> {
	await setMockRoomOpen(MOCK_HOSTS[0].user.id, true);
	await changeVirtualListeners(MOCK_HOSTS[0].user.id, 4);
	await setMockRoomOpen(MOCK_HOSTS[1].user.id, true);
	await changeVirtualListeners(MOCK_HOSTS[1].user.id, 1);
}

//#endregion
