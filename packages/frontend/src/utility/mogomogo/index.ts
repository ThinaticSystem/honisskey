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
		if (listenerSessionId != null) beacon('mogomogo/listen/leave', { listenerSessionId });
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

export type ListeningStatus = 'idle' | 'connecting' | 'live';

export const listening = reactive({
	status: 'idle' as ListeningStatus,
	host: null as Misskey.entities.UserLite | null,
	listenersCount: 0,
	volume: 1,
	/** ブラウザの自動再生制限で再生できていない */
	needsUserGesture: false,
	/** 聴取が終わった理由 */
	endedReason: null as 'roomClosed' | 'connectionFailed' | null,
});

let tapper: Tapper | null = null;
let listenerSessionId: string | null = null;
let listenKeepAliveTimer: number | null = null;
let audioElement: HTMLAudioElement | null = null;

/** 部屋に入って聴き始める。誰にも通知されない */
export async function startListening(host: Misskey.entities.UserLite): Promise<void> {
	if (!$i) throw new Error('Not signed in');
	await stopListening();

	listening.status = 'connecting';
	listening.host = host;
	listening.listenersCount = 0;
	listening.needsUserGesture = false;
	listening.endedReason = null;

	try {
		const cfg = await loadConfig();
		tapper = await Tapper.start({
			// 受信側の answer にも stereo=1 を入れてステレオで復号させる
			opus: { stereo: true },
			rtcConfiguration: rtcConfiguration(cfg),
			signaling: {
				startTapping: async () => {
					const res = await misskeyApi('mogomogo/listen/join', { userId: host.id });
					listenerSessionId = res.listenerSessionId;
					return res.requiresImmediateRenegotiation && res.sessionDescription != null
						? { tracks: res.tracks, requiresImmediateRenegotiation: true, sessionDescription: res.sessionDescription }
						: { tracks: res.tracks, requiresImmediateRenegotiation: false };
				},
				renegotiate: async ({ sessionDescription }) => {
					if (listenerSessionId == null) throw new Error('No listener session');
					await misskeyApi('mogomogo/listen/renegotiate', { listenerSessionId, sdp: sessionDescription.sdp });
				},
				stopTapping: async () => {
					const id = listenerSessionId;
					listenerSessionId = null;
					if (id != null) await misskeyApi('mogomogo/listen/leave', { listenerSessionId: id });
				},
			},
		});
	} catch (err) {
		const id = listenerSessionId;
		listenerSessionId = null;
		if (id != null) misskeyApi('mogomogo/listen/leave', { listenerSessionId: id }).catch(() => {});
		listening.status = 'idle';
		listening.host = null;
		throw err;
	}

	tapper.onConnectionStateChange(state => {
		if (state === 'failed') stopListening('connectionFailed');
	});

	audioElement = new Audio();
	audioElement.srcObject = tapper.stream;
	audioElement.volume = listening.volume;
	await resumePlayback();

	listening.status = 'live';

	const cfg = await loadConfig();
	listenKeepAliveTimer = window.setInterval(async () => {
		if (listenerSessionId == null) return;
		try {
			const { isRoomOpen, listenersCount } = await misskeyApi('mogomogo/listen/keep-alive', { listenerSessionId });
			listening.listenersCount = listenersCount;
			if (!isRoomOpen) stopListening('roomClosed');
		} catch (err) {
			if (apiErrorCode(err) === 'NO_SUCH_LISTENER_SESSION') stopListening('roomClosed');
		}
	}, cfg.keepAliveIntervalSec * 1000);

	// 入った直後の人数
	misskeyApi('mogomogo/room', { userId: host.id }).then(({ listenersCount }) => {
		if (listening.status === 'live') listening.listenersCount = listenersCount;
	}).catch(() => {});
}

/** 自動再生が止められていたら、ユーザー操作から呼んで再生する */
export async function resumePlayback(): Promise<void> {
	if (!audioElement) return;
	try {
		await audioElement.play();
		listening.needsUserGesture = false;
	} catch {
		listening.needsUserGesture = true;
	}
}

export function setListeningVolume(volume: number): void {
	listening.volume = volume;
	if (audioElement) audioElement.volume = volume;
}

/** 部屋から出る */
export async function stopListening(reason: 'roomClosed' | 'connectionFailed' | null = null): Promise<void> {
	if (listenKeepAliveTimer != null) window.clearInterval(listenKeepAliveTimer);
	listenKeepAliveTimer = null;

	if (audioElement) {
		audioElement.pause();
		audioElement.srcObject = null;
		audioElement = null;
	}

	const current = tapper;
	tapper = null;
	if (current) await current.stop().catch(() => {});

	if (reason === 'roomClosed' && listening.host) mogomogoingUserIds.delete(listening.host.id);

	listening.status = 'idle';
	listening.host = null;
	listening.listenersCount = 0;
	listening.needsUserGesture = false;
	listening.endedReason = reason;
}

//#endregion
