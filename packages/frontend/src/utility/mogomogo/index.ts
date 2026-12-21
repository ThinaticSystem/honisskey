/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * モゴモゴ: 自分の部屋を開いて音声を配信したり、他の人の部屋を匿名で聴いたりする
 *
 * - 聴いても誰にも通知されず、誰が聴いているかは誰にも分からない（人数だけ分かる）
 * - 音楽向けにエコーキャンセル・ノイズ抑制・自動ゲイン・DTX を切り、ステレオ高ビットレートで送る
 */

import { computed, reactive, ref } from 'vue';
import { AUDIO_PROFILES, Mutterer, Tapper, getAudioStream } from 'mogomogo/client';
import type { AudioProfile } from 'mogomogo/client';
import type * as Misskey from 'misskey-js';
import { apiErrorCode } from './api.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import type { MogomogoClientConfig } from './api.js';
import { $i } from '@/i.js';
import { apiUrl } from '@@/js/config.js';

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
		if (hosting.status === 'live') beacon('mogomogo/host/close', {});
		for (const session of listeningSessions.values()) {
			if (session.listenerSessionId != null) beacon('mogomogo/listen/leave', { listenerSessionId: session.listenerSessionId });
		}
	});
}

function beacon(endpoint: string, data: Record<string, unknown>) {
	const body = JSON.stringify({ ...data, i: $i?.token });
	window.navigator.sendBeacon(`${apiUrl}/${endpoint}`, new Blob([body], { type: 'application/json' }));
}

function rtcConfiguration(cfg: MogomogoClientConfig): RTCConfiguration {
	return {
		iceServers: cfg.iceServers,
		bundlePolicy: 'max-bundle',
	};
}

//#endregion

//#region 部屋を開く（配信する）

export type HostingStatus = 'idle' | 'starting' | 'live' | 'stopping';

export const hosting = reactive({
	status: 'idle' as HostingStatus,
	listenersCount: 0,
	deviceId: null as string | null,
	/** 配信が止まった理由（エラー時） */
	error: null as string | null,
});

let mutterer: Mutterer | null = null;
let hostKeepAliveTimer: number | null = null;

function musicProfile(cfg: MogomogoClientConfig): AudioProfile {
	return {
		...AUDIO_PROFILES.music,
		opus: {
			...AUDIO_PROFILES.music.opus,
			maxAverageBitrate: cfg.maxBitrate,
		},
		maxBitrate: cfg.maxBitrate,
	};
}

/** 音声入力デバイスの一覧。ラベルはマイクの許可後でないと取れないことがある */
export async function listAudioInputDevices(): Promise<MediaDeviceInfo[]> {
	const devices = await window.navigator.mediaDevices.enumerateDevices();
	return devices.filter(device => device.kind === 'audioinput');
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
		const profile = musicProfile(cfg);
		const stream = await getAudioStream({ profile, deviceId: deviceId ?? undefined });

		mutterer = await Mutterer.start({
			stream,
			profile,
			rtcConfiguration: rtcConfiguration(cfg),
			signaling: {
				startMuttering: ({ sessionDescription, tracks }) => misskeyApi('mogomogo/host/open', { sdp: sessionDescription.sdp, tracks }),
				stopMuttering: () => misskeyApi('mogomogo/host/close', {}),
			},
		}).catch(err => {
			for (const track of stream.getTracks()) track.stop();
			throw err;
		});

		mutterer.onConnectionStateChange(state => {
			if (state === 'failed') stopHosting('connectionFailed');
		});

		hosting.deviceId = deviceId;
		hosting.status = 'live';
		mogomogoingUserIds.add($i.id);

		hostKeepAliveTimer = window.setInterval(async () => {
			try {
				const { listenersCount } = await misskeyApi('mogomogo/host/keep-alive', {});
				hosting.listenersCount = listenersCount;
			} catch (err) {
				if (apiErrorCode(err) === 'NO_SUCH_ROOM') stopHosting('timedOut');
			}
		}, cfg.keepAliveIntervalSec * 1000);
	} catch (err) {
		hosting.status = 'idle';
		mutterer = null;
		throw err;
	}
}

/** 配信中に入力デバイスを切り替える */
export async function switchHostingDevice(deviceId: string | null): Promise<void> {
	if (!mutterer || hosting.status !== 'live') {
		hosting.deviceId = deviceId;
		return;
	}
	const cfg = await loadConfig();
	const oldStream = mutterer.stream;
	const stream = await getAudioStream({ profile: musicProfile(cfg), deviceId: deviceId ?? undefined });
	await mutterer.replaceStream(stream);
	for (const track of oldStream.getTracks()) track.stop();
	hosting.deviceId = deviceId;
}

/** 部屋を閉じる */
export async function stopHosting(reason: string | null = null): Promise<void> {
	if (hosting.status !== 'live' || !mutterer) return;
	hosting.status = 'stopping';
	hosting.error = reason;

	if (hostKeepAliveTimer != null) window.clearInterval(hostKeepAliveTimer);
	hostKeepAliveTimer = null;

	try {
		await mutterer.stop();
	} catch {
		// 部屋はタイムアウトで閉じられる
	} finally {
		mutterer = null;
		hosting.status = 'idle';
		hosting.listenersCount = 0;
		if ($i) mogomogoingUserIds.delete($i.id);
	}
}

//#endregion

//#region 部屋に入る（聴く）

/*
 * 複数の部屋を同時に聴ける。自分が部屋を開いている間も聴ける
 * （ハウリングを防ぐため、配信中はヘッドホンで聴くのがおすすめ）
 */

export type ListeningStatus = 'connecting' | 'live';
export type ListeningEndedReason = 'roomClosed' | 'connectionFailed';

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

type ListeningSession = {
	tapper: Tapper | null;
	listenerSessionId: string | null;
	audioElement: HTMLAudioElement | null;
	keepAliveTimer: number | null;
};

const listeningSessions = new Map<string, ListeningSession>();

export function isListening(hostId: string): boolean {
	return listeningRooms.has(hostId);
}

/** 部屋に入って聴き始める。誰にも通知されない。既に聴いている部屋なら何もしない */
export async function startListening(host: Misskey.entities.UserLite): Promise<void> {
	if (!$i) throw new Error('Not signed in');
	if (host.id === $i.id) throw new Error('Cannot listen to your own room');
	if (listeningSessions.has(host.id)) return;

	const session: ListeningSession = { tapper: null, listenerSessionId: null, audioElement: null, keepAliveTimer: null };
	listeningSessions.set(host.id, session);
	listeningRooms.set(host.id, {
		host,
		status: 'connecting',
		listenersCount: 0,
		volume: 1,
		needsUserGesture: false,
	});

	try {
		const cfg = await loadConfig();
		const tapper = await Tapper.start({
			// 受信側の answer にも stereo=1 を入れてステレオで復号させる
			opus: { stereo: true },
			rtcConfiguration: rtcConfiguration(cfg),
			signaling: {
				startTapping: async () => {
					const res = await misskeyApi('mogomogo/listen/join', { userId: host.id });
					session.listenerSessionId = res.listenerSessionId;
					return res.requiresImmediateRenegotiation && res.sessionDescription != null
						? { tracks: res.tracks, requiresImmediateRenegotiation: true, sessionDescription: res.sessionDescription }
						: { tracks: res.tracks, requiresImmediateRenegotiation: false };
				},
				renegotiate: async ({ sessionDescription }) => {
					if (session.listenerSessionId == null) throw new Error('No listener session');
					await misskeyApi('mogomogo/listen/renegotiate', { listenerSessionId: session.listenerSessionId, sdp: sessionDescription.sdp });
				},
				stopTapping: async () => {
					const id = session.listenerSessionId;
					session.listenerSessionId = null;
					if (id != null) await misskeyApi('mogomogo/listen/leave', { listenerSessionId: id });
				},
			},
		});
		session.tapper = tapper;

		// 開始中に退出された
		if (listeningSessions.get(host.id) !== session) {
			await tapper.stop().catch(() => {});
			return;
		}

		tapper.onConnectionStateChange(state => {
			if (state === 'failed') stopListening(host.id, 'connectionFailed');
		});

		session.audioElement = new Audio();
		session.audioElement.srcObject = tapper.stream;
		session.audioElement.volume = listeningRooms.get(host.id)?.volume ?? 1;
		await resumePlayback(host.id);

		const room = listeningRooms.get(host.id);
		if (room) room.status = 'live';

		session.keepAliveTimer = window.setInterval(async () => {
			if (session.listenerSessionId == null) return;
			try {
				const { isRoomOpen, listenersCount } = await misskeyApi('mogomogo/listen/keep-alive', { listenerSessionId: session.listenerSessionId });
				const current = listeningRooms.get(host.id);
				if (current) current.listenersCount = listenersCount;
				if (!isRoomOpen) stopListening(host.id, 'roomClosed');
			} catch (err) {
				if (apiErrorCode(err) === 'NO_SUCH_LISTENER_SESSION') stopListening(host.id, 'roomClosed');
			}
		}, cfg.keepAliveIntervalSec * 1000);

		// 入った直後の人数
		misskeyApi('mogomogo/room', { userId: host.id }).then(({ listenersCount }) => {
			const current = listeningRooms.get(host.id);
			if (current?.status === 'live') current.listenersCount = listenersCount;
		}).catch(() => {});
	} catch (err) {
		const id = session.listenerSessionId;
		session.listenerSessionId = null;
		if (id != null) misskeyApi('mogomogo/listen/leave', { listenerSessionId: id }).catch(() => {});
		// 開始中に退出された場合はエラーにしない
		if (listeningSessions.get(host.id) !== session) return;
		listeningSessions.delete(host.id);
		listeningRooms.delete(host.id);
		throw err;
	}
}

/** 自動再生が止められていたら、ユーザー操作から呼んで再生する。hostId を省くと全部 */
export async function resumePlayback(hostId?: string): Promise<void> {
	const targets = hostId != null ? [hostId] : [...listeningSessions.keys()];
	await Promise.all(targets.map(async id => {
		const audioElement = listeningSessions.get(id)?.audioElement;
		const room = listeningRooms.get(id);
		if (!audioElement || !room) return;
		try {
			await audioElement.play();
			room.needsUserGesture = false;
		} catch {
			room.needsUserGesture = true;
		}
	}));
}

export function setListeningVolume(hostId: string, volume: number): void {
	const room = listeningRooms.get(hostId);
	if (room) room.volume = volume;
	const audioElement = listeningSessions.get(hostId)?.audioElement;
	if (audioElement) audioElement.volume = volume;
}

/** 部屋から出る */
export async function stopListening(hostId: string, reason: ListeningEndedReason | null = null): Promise<void> {
	const session = listeningSessions.get(hostId);
	const room = listeningRooms.get(hostId);
	listeningSessions.delete(hostId);
	listeningRooms.delete(hostId);
	if (!session) return;

	if (session.keepAliveTimer != null) window.clearInterval(session.keepAliveTimer);
	if (session.audioElement) {
		session.audioElement.pause();
		session.audioElement.srcObject = null;
	}
	if (session.tapper) await session.tapper.stop().catch(() => {});

	if (reason === 'roomClosed') mogomogoingUserIds.delete(hostId);
	if (reason != null && room) listeningEnded.value = { host: room.host, reason };
}

/** 全部の部屋から出る */
export async function stopAllListening(): Promise<void> {
	await Promise.all([...listeningSessions.keys()].map(id => stopListening(id)));
}

//#endregion
