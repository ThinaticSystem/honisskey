/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * モゴモゴ: 自分の部屋を開いて音声を配信したり、他の人の部屋を匿名で聴いたりする
 *
 * 通話の中身（WebRTC、音声の取り込みと音楽向けの設定、キープアライブ、再生）は mogomogo/client が持つ。
 * ここでは Misskey の API への橋渡しと、画面に出す状態（Vue のリアクティブな値）だけを扱う。
 */

import { computed, reactive, ref } from 'vue';
import { MutteringSession, TappingSession } from 'mogomogo/client';
import { apiUrl } from '@@/js/config.js';
import { apiErrorCode } from './api.js';
import type { ChannelMode, MutteringTransport, SessionEndReason, TappingTransport } from 'mogomogo/client';
import type * as Misskey from 'misskey-js';
import type { MogomogoClientConfig } from './api.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';

export { CHANNEL_MODES, listAudioInputDevices } from 'mogomogo/client';
export type { ChannelMode } from 'mogomogo/client';

const ROOMS_REFRESH_INTERVAL = 1000 * 60;

const config = ref<MogomogoClientConfig | null>(null);
let configPromise: Promise<MogomogoClientConfig> | null = null;

function loadConfig(): Promise<MogomogoClientConfig> {
	configPromise ??= misskeyApi('mogomogo/config', {}).then(res => {
		config.value = res;
		return res;
	}, err => {
		configPromise = null;
		throw err;
	});
	return configPromise;
}

export const mogomogoEnabled = computed(() => config.value?.enabled ?? false);

function sessionOptions(cfg: MogomogoClientConfig) {
	return {
		rtcConfiguration: { iceServers: cfg.iceServers, bundlePolicy: 'max-bundle' } satisfies RTCConfiguration,
		keepAliveInterval: cfg.keepAliveIntervalSec * 1000,
	};
}

//#region 部屋を開いている人

/** 部屋を開いている（モゴモゴ中の）ユーザーのID */
export const mogomogoingUserIds = reactive(new Set<string>());

export function isMogomogoing(userId: string): boolean {
	return mogomogoingUserIds.has(userId);
}

async function refreshRooms(): Promise<Misskey.entities.UserLite[]> {
	const users = await misskeyApi('mogomogo/rooms', { limit: 100 });
	mogomogoingUserIds.clear();
	for (const user of users) mogomogoingUserIds.add(user.id);
	if (hosting.status === 'live' && $i) mogomogoingUserIds.add($i.id);
	return users;
}

/** 部屋の一覧を取り直す（一覧ページ用） */
export async function fetchRooms(): Promise<Misskey.entities.UserLite[]> {
	return await refreshRooms();
}

let initialized = false;

/** 起動時に呼ぶ */
export async function initMogomogo({ stream }: { stream: Misskey.IStream | null; }): Promise<void> {
	if (initialized) return;
	initialized = true;

	const { enabled } = await loadConfig();
	if (!enabled) return;

	await refreshRooms().catch(() => {});
	window.setInterval(() => {
		if (window.document.visibilityState !== 'visible') return;
		refreshRooms().catch(() => {});
	}, ROOMS_REFRESH_INTERVAL);

	if (stream) {
		stream.on('mogomogoStarted', ({ userId }) => {
			mogomogoingUserIds.add(userId);
		});
		stream.on('mogomogoEnded', ({ userId }) => {
			mogomogoingUserIds.delete(userId);
		});
	}

	// タブを閉じたときに後片付けする（失敗してもタイムアウトで閉じられる）
	window.addEventListener('pagehide', () => {
		if (muttering != null) beacon('mogomogo/host/close', { hostSessionId: muttering.mogomogoSessionId });
		for (const session of tappingSessions.values()) {
			if (session != null) beacon('mogomogo/listen/leave', { listenerSessionId: session.mogomogoSessionId });
		}
	});
}

function beacon(endpoint: string, data: Record<string, unknown>) {
	const body = JSON.stringify({ ...data, i: $i?.token });
	window.navigator.sendBeacon(`${apiUrl}/${endpoint}`, new Blob([body], { type: 'application/json' }));
}

//#endregion

//#region 部屋を開く（配信する）

export type HostingStatus = 'idle' | 'starting' | 'live' | 'stopping';

export const hosting = reactive({
	status: 'idle' as HostingStatus,
	listenersCount: 0,
	deviceId: null as string | null,
	/** 入力のどのチャンネルを送るか */
	channelMode: 'stereo' as ChannelMode,
	/** 入力デバイスのチャンネル数（配信中のみ）。1 ならどのモードでも同じ音が送られる */
	inputChannelCount: null as number | null,
	/** 配信が止まった理由（エラー時） */
	error: null as string | null,
});

let muttering: MutteringSession | null = null;

const hostTransport: MutteringTransport = {
	start: async ({ sessionDescription, tracks }) => {
		const res = await misskeyApi('mogomogo/host/open', { sdp: sessionDescription.sdp, tracks });
		return { mogomogoSessionId: res.hostSessionId, sessionDescription: res.sessionDescription };
	},
	keepAlive: async ({ mogomogoSessionId }) => {
		try {
			const { listenersCount } = await misskeyApi('mogomogo/host/keep-alive', { hostSessionId: mogomogoSessionId });
			return { isActive: true, tappersCount: listenersCount };
		} catch (err) {
			if (apiErrorCode(err) === 'NO_SUCH_ROOM') return { isActive: false };
			throw err;
		}
	},
	stop: async ({ mogomogoSessionId }) => {
		await misskeyApi('mogomogo/host/close', { hostSessionId: mogomogoSessionId });
	},
};

function endReasonText(reason: SessionEndReason): string | null {
	switch (reason) {
		case 'stopped': return null;
		case 'sessionLost': return 'timedOut';
		case 'connectionFailed': return 'connectionFailed';
	}
}

/** 自分の部屋を開いて配信を始める */
export async function startHosting(deviceId: string | null = hosting.deviceId): Promise<void> {
	if (!$i) throw new Error('Not signed in');
	if (hosting.status !== 'idle') return;

	hosting.status = 'starting';
	hosting.error = null;
	hosting.listenersCount = 0;
	try {
		const cfg = await loadConfig();
		// 音楽向け（ノイズ抑制などを切ってステレオ高音質）が既定
		const session = await MutteringSession.start({
			transport: hostTransport,
			maxBitrate: cfg.maxBitrate,
			deviceId: deviceId ?? undefined,
			channelMode: hosting.channelMode,
			...sessionOptions(cfg),
		});
		muttering = session;
		session.on('tappersCount', count => {
			hosting.listenersCount = count;
		});
		session.on('end', reason => {
			if (muttering === session) muttering = null;
			hosting.status = 'idle';
			hosting.listenersCount = 0;
			hosting.inputChannelCount = null;
			hosting.error = endReasonText(reason);
			if ($i) mogomogoingUserIds.delete($i.id);
		});

		hosting.deviceId = deviceId;
		hosting.inputChannelCount = session.inputChannelCount;
		hosting.listenersCount = session.tappersCount;
		hosting.status = 'live';
		mogomogoingUserIds.add($i.id);
	} catch (err) {
		hosting.status = 'idle';
		throw err;
	}
}

/** 配信中に入力デバイスを切り替える */
export async function switchHostingDevice(deviceId: string | null): Promise<void> {
	if (muttering != null) {
		await muttering.switchInputDevice(deviceId ?? undefined);
		hosting.inputChannelCount = muttering.inputChannelCount;
	}
	hosting.deviceId = deviceId;
}

/** 送るチャンネルを切り替える（配信中でも途切れずに切り替わる） */
export async function setHostingChannelMode(mode: ChannelMode): Promise<void> {
	if (muttering != null) await muttering.setChannelMode(mode);
	hosting.channelMode = mode;
}

/** 部屋を閉じる */
export async function stopHosting(): Promise<void> {
	if (hosting.status !== 'live' || muttering == null) return;
	hosting.status = 'stopping';
	// 失敗しても部屋はタイムアウトで閉じられる
	await muttering.stop().catch(() => {});
}

//#endregion

//#region 部屋に入る（聴く）

/*
 * 複数の部屋を同時に聴ける。自分が部屋を開いている間も聴ける
 * （ハウリングを防ぐため、配信中はヘッドホンで聴くのがおすすめ）
 */

export type ListeningStatus = 'connecting' | 'live';
export type ListeningEndedReason = 'ended' | 'connectionFailed';

export type ListeningRoom = {
	host: Misskey.entities.UserLite;
	status: ListeningStatus;
	listenersCount: number;
	volume: number;
	/** ブラウザの自動再生制限で再生できていない */
	needsUserGesture: boolean;
};

/** 聴いている部屋（キー: ホストのユーザーID） */
export const listeningRooms = reactive(new Map<string, ListeningRoom>());

/** 聴いていた部屋が終わったときのお知らせ（トースト用） */
export const listeningEnded = ref<{ host: Misskey.entities.UserLite; reason: ListeningEndedReason; } | null>(null);

/** 聴いている部屋のセッション（接続中は null） */
const tappingSessions = new Map<string, TappingSession | null>();
/** 接続中に退出したときに止めるため */
const connectingControllers = new Map<string, AbortController>();

function listenerTransport(hostId: string): TappingTransport {
	return {
		start: async () => {
			const res = await misskeyApi('mogomogo/listen/join', { userId: hostId });
			const common = { mogomogoSessionId: res.listenerSessionId, tracks: res.tracks };
			return res.requiresImmediateRenegotiation && res.sessionDescription != null
				? { ...common, requiresImmediateRenegotiation: true, sessionDescription: res.sessionDescription }
				: { ...common, requiresImmediateRenegotiation: false };
		},
		renegotiate: async ({ mogomogoSessionId, sessionDescription }) => {
			await misskeyApi('mogomogo/listen/renegotiate', { listenerSessionId: mogomogoSessionId, sdp: sessionDescription.sdp });
		},
		keepAlive: async ({ mogomogoSessionId }) => {
			try {
				const { isRoomOpen, listenersCount } = await misskeyApi('mogomogo/listen/keep-alive', { listenerSessionId: mogomogoSessionId });
				return isRoomOpen ? { isActive: true, tappersCount: listenersCount } : { isActive: false };
			} catch (err) {
				if (apiErrorCode(err) === 'NO_SUCH_LISTENER_SESSION') return { isActive: false };
				throw err;
			}
		},
		stop: async ({ mogomogoSessionId }) => {
			await misskeyApi('mogomogo/listen/leave', { listenerSessionId: mogomogoSessionId });
		},
	};
}

export function isListening(hostId: string): boolean {
	return listeningRooms.has(hostId);
}

/** 部屋に入って聴き始める。誰にも通知されない。既に聴いている部屋なら何もしない */
export async function startListening(host: Misskey.entities.UserLite): Promise<void> {
	if (!$i) throw new Error('Not signed in');
	if (host.id === $i.id) throw new Error('Cannot listen to your own room');
	if (tappingSessions.has(host.id)) return;

	const controller = new AbortController();
	tappingSessions.set(host.id, null);
	connectingControllers.set(host.id, controller);
	listeningRooms.set(host.id, {
		host,
		status: 'connecting',
		listenersCount: 0,
		volume: 1,
		needsUserGesture: false,
	});

	let session: TappingSession;
	try {
		const cfg = await loadConfig();
		session = await TappingSession.start({
			transport: listenerTransport(host.id),
			volume: listeningRooms.get(host.id)?.volume ?? 1,
			signal: controller.signal,
			...sessionOptions(cfg),
		});
	} catch (err) {
		connectingControllers.delete(host.id);
		// 接続中に退出した
		if (controller.signal.aborted) return;
		tappingSessions.delete(host.id);
		listeningRooms.delete(host.id);
		throw err;
	}
	connectingControllers.delete(host.id);
	tappingSessions.set(host.id, session);

	const room = listeningRooms.get(host.id);
	if (room) {
		room.status = 'live';
		room.listenersCount = session.tappersCount;
		room.needsUserGesture = session.playbackBlocked;
	}
	session.on('tappersCount', count => {
		const current = listeningRooms.get(host.id);
		if (current) current.listenersCount = count;
	});
	session.on('playbackBlocked', blocked => {
		const current = listeningRooms.get(host.id);
		if (current) current.needsUserGesture = blocked;
	});
	session.on('end', reason => {
		if (tappingSessions.get(host.id) !== session) return;
		const current = listeningRooms.get(host.id);
		tappingSessions.delete(host.id);
		listeningRooms.delete(host.id);
		if (reason === 'sessionLost') mogomogoingUserIds.delete(host.id);
		if (reason !== 'stopped' && current) {
			listeningEnded.value = { host: current.host, reason: reason === 'sessionLost' ? 'ended' : 'connectionFailed' };
		}
	});
}

/** 自動再生が止められていたら、ユーザー操作から呼んで再生する。hostId を省くと全部 */
export async function resumePlayback(hostId?: string): Promise<void> {
	const targets = hostId != null ? [hostId] : [...tappingSessions.keys()];
	await Promise.all(targets.map(id => tappingSessions.get(id)?.resume()));
}

export function setListeningVolume(hostId: string, volume: number): void {
	const room = listeningRooms.get(hostId);
	if (room) room.volume = volume;
	const session = tappingSessions.get(hostId);
	if (session) session.volume = volume;
}

/** 部屋から出る */
export async function stopListening(hostId: string): Promise<void> {
	connectingControllers.get(hostId)?.abort();
	connectingControllers.delete(hostId);
	const session = tappingSessions.get(hostId);
	tappingSessions.delete(hostId);
	listeningRooms.delete(hostId);
	if (session) await session.stop().catch(() => {});
}

/** 全部の部屋から出る */
export async function stopAllListening(): Promise<void> {
	await Promise.all([...tappingSessions.keys()].map(id => stopListening(id)));
}

//#endregion

/** KT（聞き耳を立てる）/ kt（聞き耳を畳む）を切り替える。失敗したら知らせる */
export async function toggleListening(host: Misskey.entities.UserLite): Promise<void> {
	if (isListening(host.id)) {
		await stopListening(host.id);
		return;
	}
	try {
		await startListening(host);
	} catch (err) {
		os.alert({ type: 'error', title: i18n.ts._mogomogo.failedToListen, text: err instanceof Error ? err.message : String(err) });
	}
}
