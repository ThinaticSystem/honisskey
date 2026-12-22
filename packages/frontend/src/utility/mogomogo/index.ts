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

import { computed, markRaw, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import { isAudioInputPermitted, MutteringSession, TappingSession } from 'mogomogo/client';
import { apiUrl } from '@@/js/config.js';
import { apiErrorCode, errorText } from './api.js';
import { announce } from './announce.js';
import { isStatusNotificationShowing, isStatusNotificationSupported, setUpStatusNotification, updateStatusNotification } from './status-notification.js';
import { mogomogoNotificationSettings } from './notification-settings.js';
import type { Status } from './status-notification.js';
import type { ChannelMode, MutteringTransport, SessionEndReason, TappingTransport } from 'mogomogo/client';
import type * as Misskey from 'misskey-js';
import type { MogomogoClientConfig } from './api.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { store } from '@/store.js';

export { CHANNEL_MODES, isAudioInputPermitted, listAudioInputDevices } from 'mogomogo/client';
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

export { errorText } from './api.js';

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

/** モゴモゴしているユーザーの情報（最近始めた順）。一覧のページとウィジェットで共有する */
const roomUsers = shallowRef<Misskey.entities.UserLite[]>([]);
const roomsFetched = ref(false);
let refreshing: Promise<void> | null = null;

type MogomogoingUsersEvent =
	| { type: 'started'; user: Misskey.entities.UserLite; }
	| { type: 'stopped'; userId: string; };

/** 一覧を取り直している間に届いたストリームの知らせ（取り直した一覧に後から当てる） */
let eventsDuringRefresh: MogomogoingUsersEvent[] | null = null;

function applyEvent(event: MogomogoingUsersEvent): void {
	if (event.type === 'started') {
		roomUsers.value = [event.user, ...roomUsers.value.filter(user => user.id !== event.user.id)];
		mogomogoingUserIds.add(event.user.id);
	} else {
		removeMogomogoingUser(event.userId);
	}
}

function onMogomogoingUsersEvent(event: MogomogoingUsersEvent): void {
	const userId = event.type === 'started' ? event.user.id : event.userId;
	if ($i && userId === $i.id) {
		// 自分の分は、このタブでモゴモゴしていればこのタブの状態で決める（ほかのタブや端末で始めた・やめたときだけ反映する）
		if (hosting.status === 'idle') {
			if (event.type === 'started') mogomogoingUserIds.add(userId);
			else mogomogoingUserIds.delete(userId);
		}
		return;
	}
	if (eventsDuringRefresh != null) eventsDuringRefresh.push(event);
	applyEvent(event);
	// 聞き耳を立てていた相手がやめたら、キープアライブを待たずにすぐ畳む
	if (event.type === 'stopped') endListeningBecauseStopped(event.userId);
}

/** モゴモゴをやめた人を一覧から外す */
function removeMogomogoingUser(userId: string): void {
	if (userId === $i?.id) return;
	roomUsers.value = roomUsers.value.filter(user => user.id !== userId);
	mogomogoingUserIds.delete(userId);
}

async function refreshRooms(): Promise<void> {
	eventsDuringRefresh = [];
	try {
		const users = await misskeyApi('mogomogo/rooms', { limit: 100 });
		roomUsers.value = users;
		roomsFetched.value = true;
		mogomogoingUserIds.clear();
		for (const user of users) mogomogoingUserIds.add(user.id);
		if (hosting.status === 'live' && $i) mogomogoingUserIds.add($i.id);
		for (const event of eventsDuringRefresh) applyEvent(event);
	} finally {
		eventsDuringRefresh = null;
	}
}

/** 取得中なら同じ取得を待つ（一覧を出す部品がいくつあっても通信は1回） */
function refreshRoomsOnce(): Promise<void> {
	refreshing ??= refreshRooms().finally(() => {
		refreshing = null;
	});
	return refreshing;
}

/**
 * モゴモゴしている（自分以外の）ユーザーの一覧。ページとウィジェットで使う。
 * 一覧は起動時（とストリームにつなぎ直したとき）に取り、あとはストリームの知らせで更新するので、部品を置いても通信は増えない
 */
export function useMogomogoingUsers() {
	onMounted(() => {
		if (!roomsFetched.value) refreshRoomsOnce().catch(() => {});
	});
	return {
		users: computed(() => roomUsers.value.filter(user => user.id !== $i?.id)),
		fetched: computed(() => roomsFetched.value),
	};
}

let initialized = false;

/** 起動時に呼ぶ */
export async function initMogomogo({ stream }: { stream: Misskey.IStream | null; }): Promise<void> {
	if (initialized) return;
	initialized = true;

	const { enabled } = await loadConfig();
	if (!enabled) return;

	// 端末に覚えている入力デバイスと送信するチャンネル
	await store.ready;
	if (hosting.status === 'idle') {
		hosting.deviceId = store.s.mogomogoInputDevice?.id ?? null;
		hosting.channelMode = channelModeOf(hosting.deviceId);
	}

	if (stream) {
		// 始めた・やめたはストリームで届く。つなぎ直したときは、切れていた間の分を取り直す
		const connection = markRaw(stream.useChannel('mogomogoingUsers', null, 'mogomogo'));
		connection.on('started', user => onMogomogoingUsersEvent({ type: 'started', user }));
		connection.on('stopped', ({ userId }) => onMogomogoingUsersEvent({ type: 'stopped', userId }));
		let disconnected = false;
		stream.on('_disconnected_', () => {
			disconnected = true;
		});
		stream.on('_connected_', () => {
			if (!disconnected) return;
			disconnected = false;
			refreshRoomsOnce().catch(() => {});
		});
		await refreshRoomsOnce().catch(() => {});
	} else {
		// リアルタイムモードを切っているときは、画面を見ている間だけ定期的に取り直す
		await refreshRoomsOnce().catch(() => {});
		window.setInterval(() => {
			if (window.document.visibilityState !== 'visible') return;
			refreshRoomsOnce().catch(() => {});
		}, ROOMS_REFRESH_INTERVAL);
	}

	// 常時表示の通知のボタン（モゴモゴをやめる / kt）
	setUpStatusNotification(async action => {
		if (action === 'stopMogomogo') await stopHosting();
		else await stopAllListening();
	});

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

/** 入力デバイス（null: 既定のデバイス） */
export type InputDevice = { id: string; label: string; } | null;

export const hosting = reactive({
	status: 'idle' as HostingStatus,
	listenersCount: 0,
	/** 使う入力デバイスのID（null: 既定のデバイス）。前回選んだものを端末に覚えている */
	deviceId: null as string | null,
	/** 前回選んだ入力デバイスが見つからず、既定のデバイスを使っている */
	deviceUnavailable: false,
	/** 入力のどのチャンネルを送るか。入力デバイスごとに端末に覚えている */
	channelMode: 'stereo' as ChannelMode,
	/** 入力デバイスのチャンネル数（配信中のみ）。1 ならどのモードでも同じ音が送られる */
	inputChannelCount: null as number | null,
	/** 配信が止まった理由（エラー時） */
	error: null as string | null,
	/** 入力デバイスか送信するチャンネルを切り替えている途中 */
	changingInput: false,
});

/** モゴモゴを始める・やめる処理の途中なら、その完了を待つためのもの */
let hostingTransition: Promise<unknown> | null = null;

/** 始める・やめる処理の途中か、入力を切り替えている途中で、入力の設定を変えられない */
export const isHostingInputLocked = computed(() => hosting.status === 'starting' || hosting.status === 'stopping' || hosting.changingInput);

function channelModeOf(deviceId: string | null): ChannelMode {
	return store.s.mogomogoChannelModes[deviceId ?? ''] ?? 'stereo';
}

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

/** モゴモゴ中のお知らせの間隔（ミリ秒、undefined: 送らない） */
function reminderInterval(): number | undefined {
	const settings = mogomogoNotificationSettings.value;
	return settings.reminder ? settings.reminderIntervalMinutes * 60 * 1000 : undefined;
}

/** モゴモゴを始める */
export async function startHosting(deviceId: string | null = hosting.deviceId): Promise<void> {
	if (!$i) throw new Error('Not signed in');
	if (hosting.status !== 'idle') return;

	hosting.status = 'starting';
	hosting.error = null;
	hosting.listenersCount = 0;
	const starting = start(deviceId);
	hostingTransition = starting;
	try {
		await starting;
	} finally {
		if (hostingTransition === starting) hostingTransition = null;
	}
}

async function start(deviceId: string | null): Promise<void> {
	if (!$i) throw new Error('Not signed in');
	try {
		const cfg = await loadConfig();
		// 音楽向け（ノイズ抑制などを切ってステレオ高音質）が既定
		const session = await MutteringSession.start({
			transport: hostTransport,
			maxBitrate: cfg.maxBitrate,
			deviceId: deviceId ?? undefined,
			// 前回のデバイスが外されていたら既定のデバイスで始める
			fallbackToDefaultDevice: true,
			channelMode: channelModeOf(deviceId),
			reminderInterval: reminderInterval(),
			...sessionOptions(cfg),
		});
		muttering = session;
		if (session.unavailableDeviceId != null) {
			hosting.deviceUnavailable = true;
			deviceId = null;
			await session.setChannelMode(channelModeOf(null));
		}
		session.on('reminder', elapsed => {
			notifyStillMogomogoing(elapsed);
		});
		session.on('tappersCount', count => {
			hosting.listenersCount = count;
		});
		session.on('end', reason => {
			if (muttering === session) muttering = null;
			hosting.status = 'idle';
			hosting.listenersCount = 0;
			hosting.inputChannelCount = null;
			hosting.error = endReasonText(reason);
			announce(i18n.ts._mogomogo.announceStopped);
			if ($i) mogomogoingUserIds.delete($i.id);
		});

		hosting.deviceId = deviceId;
		hosting.channelMode = session.channelMode;
		hosting.inputChannelCount = session.inputChannelCount;
		hosting.listenersCount = session.tappersCount;
		hosting.status = 'live';
		announce(hosting.deviceUnavailable ? `${i18n.ts._mogomogo.announceStarted} ${i18n.ts._mogomogo.deviceUnavailable}` : i18n.ts._mogomogo.announceStarted);
		mogomogoingUserIds.add($i.id);
	} catch (err) {
		hosting.status = 'idle';
		throw err;
	}
}

/** 入力デバイスを選ぶ。端末に覚え、モゴモゴ中なら途切れずに切り替える */
export async function selectHostingDevice(device: InputDevice): Promise<void> {
	await changeHostingInput(async () => {
		const deviceId = device?.id ?? null;
		const channelMode = channelModeOf(deviceId);
		if (hosting.status === 'live' && muttering != null) {
			await muttering.switchInputDevice(deviceId ?? undefined);
			await muttering.setChannelMode(channelMode);
			hosting.inputChannelCount = muttering.inputChannelCount;
		}
		hosting.deviceId = deviceId;
		hosting.channelMode = channelMode;
		hosting.deviceUnavailable = false;
		store.set('mogomogoInputDevice', device);
	});
}

let inputChange: Promise<unknown> = Promise.resolve();

/**
 * 入力の設定を変える。モゴモゴを始める・やめる途中なら、終わるのを待ってから変える
 * （途中のセッションを触ると、やめている最中のセッションを切り替えようとして失敗するため）。
 * 続けて呼ばれても順番に1つずつ変える
 */
function changeHostingInput(change: () => Promise<void>): Promise<void> {
	const result = inputChange.then(async () => {
		hosting.changingInput = true;
		try {
			while (hostingTransition != null) await hostingTransition.catch(() => {});
			await change();
		} finally {
			hosting.changingInput = false;
		}
	});
	inputChange = result.catch(() => {});
	return result;
}

/**
 * 前回選んだ入力デバイスがまだあるか確かめる。なければ既定のデバイスに戻して知らせる。
 * マイクの許可前はデバイスのIDが取れないので、許可されているときだけ判断する
 */
export function checkSavedDevice(devices: MediaDeviceInfo[]): void {
	const saved = store.s.mogomogoInputDevice;
	if (saved == null || hosting.status !== 'idle' || !isAudioInputPermitted(devices)) return;
	if (devices.some(device => device.deviceId === saved.id)) {
		hosting.deviceUnavailable = false;
		return;
	}
	hosting.deviceUnavailable = true;
	announce(i18n.ts._mogomogo.deviceUnavailable);
	hosting.deviceId = null;
	hosting.channelMode = channelModeOf(null);
}

/** 送信するチャンネルを切り替える（モゴモゴ中でも途切れずに切り替わる）。入力デバイスごとに端末に覚える */
export async function setHostingChannelMode(mode: ChannelMode): Promise<void> {
	await changeHostingInput(async () => {
		if (hosting.status === 'live' && muttering != null) await muttering.setChannelMode(mode);
		hosting.channelMode = mode;
		store.set('mogomogoChannelModes', { ...store.s.mogomogoChannelModes, [hosting.deviceId ?? '']: mode });
	});
}

// お知らせの設定が変わったら、モゴモゴ中でもすぐに反映する
watch(() => [mogomogoNotificationSettings.value.reminder, mogomogoNotificationSettings.value.reminderIntervalMinutes], () => {
	muttering?.setReminderInterval(reminderInterval());
});

/**
 * モゴモゴを始めるときに通知の許可を求める（クリックの中で呼ぶ）。
 * モゴモゴのやめ忘れに気づけるよう、画面が裏にあってもお知らせを出すため
 */
export async function requestNotificationPermission(): Promise<void> {
	if (!('Notification' in window)) return;
	// お知らせも常時表示も使わないなら求めない
	if (!mogomogoNotificationSettings.value.reminder && !isStatusNotificationSupported()) return;
	if (Notification.permission !== 'default') return;
	await Notification.requestPermission().catch(() => {});
}

/** 通知が許可されておらず、画面を見ているときにしかお知らせできない */
export function isReminderLimitedToForeground(): boolean {
	return !('Notification' in window) || Notification.permission !== 'granted';
}

/** モゴモゴ中であることを知らせる。画面を見ていればトースト、裏にあれば端末の通知 */
async function notifyStillMogomogoing(elapsed: number): Promise<void> {
	const minutes = Math.round(elapsed / 60000);
	const title = i18n.ts._mogomogo.reminderTitle;
	const body = i18n.tsx._mogomogo.reminderBody({ n: minutes });

	const looking = window.document.visibilityState === 'visible' && window.document.hasFocus();
	if (looking || isReminderLimitedToForeground()) {
		os.toast(`${title} ${body}`);
		announce(`${title} ${body}`);
		return;
	}

	// 常時表示があれば、それを鳴らして知らせる（通知を2件にしない）
	const status = currentStatus();
	if (status != null && isStatusNotificationShowing()) {
		if (await updateStatusNotification({ ...status, title: `${title} ${body}` }, { alert: true })) return;
	}

	const options: NotificationOptions = {
		body,
		icon: $i?.avatarUrl ?? undefined,
		badge: '/static-assets/tabler-badges/bell.png',
		// 前のお知らせを置き換える（溜まらないように）
		tag: 'mogomogo-reminder',
		data: { type: 'mogomogoReminder', userId: $i?.id },
	};
	// 再通知して気づけるようにする（tag が同じでも鳴らす）
	Object.assign(options, { renotify: true });
	try {
		const registration = 'serviceWorker' in window.navigator ? await window.navigator.serviceWorker.getRegistration() : undefined;
		if (registration) {
			await registration.showNotification(title, options);
		} else {
			new Notification(title, options);
		}
	} catch {
		os.toast(`${title} ${body}`);
	}
}

//#region 常時表示の通知

/** 今の状態を通知に出す内容にする（モゴモゴも聞き耳もしていなければ null） */
function currentStatus(): Status {
	if ($i == null) return null;
	const live = hosting.status === 'live' && muttering != null;
	const rooms = [...listeningRooms.values()];
	if (!live && rooms.length === 0) return null;
	const names = rooms.map(room => room.host.name ?? room.host.username).join('、');
	const listeningLine = rooms.length > 0 ? i18n.tsx._mogomogo.statusListening({ names }) : null;
	return {
		title: live ? i18n.ts._mogomogo.mogomogoing : i18n.ts._mogomogo.statusListeningTitle,
		body: [live ? i18n.tsx._mogomogo.listenersCount({ n: hosting.listenersCount }) : null, listeningLine].filter(x => x != null).join('\n'),
		icon: $i.avatarUrl ?? undefined,
		userId: $i.id,
		hostSessionId: live ? muttering!.mogomogoSessionId : null,
		listenerSessionIds: [...tappingSessions.values()].filter(x => x != null).map(x => x.mogomogoSessionId),
		actions: [
			...(live ? [{ action: 'stopMogomogo' as const, title: i18n.ts._mogomogo.stop }] : []),
			...(rooms.length > 0 ? [{ action: 'foldEars' as const, title: i18n.ts._mogomogo.stopListening }] : []),
		],
	};
}

//#endregion

/** 部屋を閉じる */
export async function stopHosting(): Promise<void> {
	if (hosting.status !== 'live' || muttering == null) return;
	hosting.status = 'stopping';
	// 失敗しても部屋はタイムアウトで閉じられる
	const stopping = muttering.stop().catch(() => {});
	hostingTransition = stopping;
	await stopping;
	if (hostingTransition === stopping) hostingTransition = null;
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
	announce(i18n.tsx._mogomogo.announceListening({ name: host.name ?? host.username }));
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
	const room = listeningRooms.get(hostId);
	tappingSessions.delete(hostId);
	listeningRooms.delete(hostId);
	if (room) announce(i18n.tsx._mogomogo.announceStoppedListening({ name: room.host.name ?? room.host.username }));
	if (session) await session.stop().catch(() => {});
}

/** 相手がモゴモゴをやめたので聞き耳を畳み、やめたことを知らせる */
function endListeningBecauseStopped(hostId: string): void {
	const room = listeningRooms.get(hostId);
	if (room == null) return;
	connectingControllers.get(hostId)?.abort();
	connectingControllers.delete(hostId);
	const session = tappingSessions.get(hostId);
	tappingSessions.delete(hostId);
	listeningRooms.delete(hostId);
	listeningEnded.value = { host: room.host, reason: 'ended' };
	if (session) session.stop().catch(() => {});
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
		// 一覧が古く、もうモゴモゴをやめていた
		if (apiErrorCode(err) === 'NO_SUCH_ROOM') removeMogomogoingUser(host.id);
		os.alert({ type: 'error', title: i18n.ts._mogomogo.failedToListen, text: errorText(err) });
	}
}

//#region 常時表示の通知の更新（listeningRooms などの宣言より後に置く）

let statusTimer: number | null = null;
// 状態が変わったら少し待ってから置き換える（続けて変わったときに何度も出し直さない）
watch(
	() => [hosting.status, hosting.listenersCount, [...listeningRooms.values()].map(room => `${room.host.id}:${room.status}`).join(), mogomogoNotificationSettings.value.statusNotification],
	() => {
		if (statusTimer != null) window.clearTimeout(statusTimer);
		statusTimer = window.setTimeout(() => {
			statusTimer = null;
			// 設定で切ってあれば消す
			updateStatusNotification(mogomogoNotificationSettings.value.statusNotification ? currentStatus() : null).catch(() => {});
		}, 800);
	},
);

//#endregion
