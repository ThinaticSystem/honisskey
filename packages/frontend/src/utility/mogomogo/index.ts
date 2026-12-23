/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * モゴモゴ: 自分の音声をリアルタイムで共有したり（モゴモゴする）、ほかの人のモゴモゴを匿名で聞いたり（聞き耳を立てる）する
 *
 * 通話の中身（WebRTC、音声の取り込みと音楽向けの設定、キープアライブ、再生）は mogomogo/client が持つ。
 * ここでは Misskey の API への橋渡しと、画面に出す状態（Vue のリアクティブな値）だけを扱う。
 */

import { computed, markRaw, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import { isAudioInputPermitted, MutteringSession, TappingSession } from 'mogomogo/client';
import { apiUrl } from '@@/js/config.js';
import { apiErrorCode, errorText } from './api.js';
import { logMogomogoError, logMogomogoWarning } from './logger.js';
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

const USERS_REFRESH_INTERVAL = 1000 * 60;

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

/** ロールのポリシーで、モゴモゴできるか */
export const canMogomogo = computed(() => mogomogoEnabled.value && $i?.policies.mogomogoAvailability === 'available');

/** ロールのポリシーで、聞き耳を立てられるか（聞くだけの人もいる） */
export const canListen = computed(() => mogomogoEnabled.value && $i != null && $i.policies.mogomogoAvailability !== 'unavailable');

function sessionOptions(cfg: MogomogoClientConfig) {
	return {
		rtcConfiguration: { iceServers: cfg.iceServers, bundlePolicy: 'max-bundle' } satisfies RTCConfiguration,
		keepAliveInterval: cfg.keepAliveIntervalSec * 1000,
	};
}

/** 画面のどこにいても気づけるように知らせる（トーストは読み上げられないので、ライブリージョンでも伝える） */
function notice(text: string): void {
	os.toast(text);
	announce(text);
}

//#region モゴモゴしているユーザー

/** モゴモゴしているユーザーのID */
export const mogomogoingUserIds = reactive(new Set<string>());

/** 一覧に出ない人（ミュートしている人）を、プロフィールを開いたときに調べた結果 */
const lookedUpMogomogoingUserIds = reactive(new Set<string>());

export function isMogomogoing(userId: string): boolean {
	return mogomogoingUserIds.has(userId) || lookedUpMogomogoingUserIds.has(userId);
}

/**
 * 一覧に出ない人（ミュートしている人）がモゴモゴしているかを調べる。プロフィールからは聞けるようにするため。
 * ミュートしている人が始めたことはストリームで届かないので、開いたときに調べる（やめたことは届く）
 */
export async function lookUpMogomogoing(user: Misskey.entities.UserDetailed): Promise<void> {
	if (!user.isMuted || !mogomogoEnabled.value || mogomogoingUserIds.has(user.id)) return;
	const { isMogomogoing: mogomogoing } = await misskeyApi('mogomogo/show', { userId: user.id });
	if (mogomogoing) lookedUpMogomogoingUserIds.add(user.id);
	else lookedUpMogomogoingUserIds.delete(user.id);
}

/** モゴモゴしているユーザーの情報（最近始めた順）。一覧のページとウィジェットで共有する */
const mogomogoingUsers = shallowRef<Misskey.entities.UserLite[]>([]);
const usersFetched = ref(false);
let refreshing: Promise<void> | null = null;

type MogomogoingUsersEvent =
	| { type: 'started'; user: Misskey.entities.UserLite; }
	| { type: 'stopped'; userId: string; };

/** 一覧を取り直している間に届いたストリームの知らせ（取り直した一覧に後から当てる） */
let eventsDuringRefresh: MogomogoingUsersEvent[] | null = null;

function applyEvent(event: MogomogoingUsersEvent): void {
	if (event.type === 'started') {
		mogomogoingUsers.value = [event.user, ...mogomogoingUsers.value.filter(user => user.id !== event.user.id)];
		mogomogoingUserIds.add(event.user.id);
	} else {
		removeMogomogoingUser(event.userId);
	}
}

function onMogomogoingUsersEvent(event: MogomogoingUsersEvent): void {
	const userId = event.type === 'started' ? event.user.id : event.userId;
	if ($i && userId === $i.id) {
		// 自分の分は、このタブでモゴモゴしていればこのタブの状態で決める（ほかのタブや端末で始めた・やめたときだけ反映する）
		if (myMogomogo.status === 'idle') {
			if (event.type === 'started') mogomogoingUserIds.add(userId);
			else mogomogoingUserIds.delete(userId);
		}
		return;
	}
	if (eventsDuringRefresh != null) eventsDuringRefresh.push(event);
	applyEvent(event);
	// 聞き耳を立てていた相手がやめたら、キープアライブを待たずにすぐ畳む
	if (event.type === 'stopped') foldEarsBecauseStopped(event.userId);
	// 聞き耳を立てていた相手が（別のタブなどで）始め直したら、新しいほうに立て直す
	if (event.type === 'started') reprickEarsBecauseRestarted(event.user);
}

/** モゴモゴをやめた人を一覧から外す */
function removeMogomogoingUser(userId: string): void {
	if (userId === $i?.id) return;
	mogomogoingUsers.value = mogomogoingUsers.value.filter(user => user.id !== userId);
	mogomogoingUserIds.delete(userId);
	lookedUpMogomogoingUserIds.delete(userId);
}

async function fetchMogomogoingUsers(): Promise<void> {
	eventsDuringRefresh = [];
	try {
		const users = await misskeyApi('mogomogo/users', { limit: 100 });
		mogomogoingUsers.value = users;
		usersFetched.value = true;
		mogomogoingUserIds.clear();
		for (const user of users) mogomogoingUserIds.add(user.id);
		if (myMogomogo.status === 'live' && $i) mogomogoingUserIds.add($i.id);
		for (const event of eventsDuringRefresh) applyEvent(event);
	} finally {
		eventsDuringRefresh = null;
	}
}

/** 取得中なら同じ取得を待つ（一覧を出す部品がいくつあっても通信は1回） */
function fetchMogomogoingUsersOnce(): Promise<void> {
	refreshing ??= fetchMogomogoingUsers().finally(() => {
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
		if (!usersFetched.value) fetchMogomogoingUsersOnce().catch(() => {});
	});
	return {
		users: computed(() => mogomogoingUsers.value.filter(user => user.id !== $i?.id)),
		fetched: computed(() => usersFetched.value),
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
	if (myMogomogo.status === 'idle') {
		myMogomogo.deviceId = store.s.mogomogoInputDevice?.id ?? null;
		myMogomogo.channelMode = channelModeOf(myMogomogo.deviceId);
	}

	if (stream) {
		// 始めた・やめたはストリームで届く。つなぎ直したときは、切れていた間の分を取り直す
		const connection = markRaw(stream.useChannel('mogomogoingUsers', null, 'mogomogo'));
		connection.on('started', user => onMogomogoingUsersEvent({ type: 'started', user }));
		connection.on('stopped', ({ userId }) => onMogomogoingUsersEvent({ type: 'stopped', userId }));
		// 自分のモゴモゴに聞き耳を立てている人数は、増減したときに自分にだけ届く（誰かは届かない）
		const main = markRaw(stream.useChannel('main', null, 'mogomogo'));
		main.on('mogomogoListenersCountUpdated', ({ listenersCount }) => {
			if (myMogomogo.status === 'live') myMogomogo.listenersCount = listenersCount;
		});
		// 聞き耳を立てている相手にブロックされたら、やめたときと同じにすぐ畳む
		main.on('mogomogoingUserStopped', ({ userId }) => onMogomogoingUsersEvent({ type: 'stopped', userId }));
		// 自分のモゴモゴをモデレーターが止めたら、キープアライブを待たずにすぐ止める
		main.on('mogomogoStoppedByModerator', () => {
			if (myMogomogo.status !== 'live') return;
			stopMogomogo().then(() => notice(i18n.ts._mogomogo.stoppedByModerator));
		});
		let disconnected = false;
		stream.on('_disconnected_', () => {
			disconnected = true;
		});
		stream.on('_connected_', () => {
			if (!disconnected) return;
			disconnected = false;
			fetchMogomogoingUsersOnce().catch(() => {});
		});
		await fetchMogomogoingUsersOnce().catch(() => {});
	} else {
		// リアルタイムモードを切っているときは、画面を見ている間だけ定期的に取り直す
		await fetchMogomogoingUsersOnce().catch(() => {});
		window.setInterval(() => {
			if (window.document.visibilityState !== 'visible') return;
			fetchMogomogoingUsersOnce().catch(() => {});
		}, USERS_REFRESH_INTERVAL);
	}

	// 常時表示の通知のボタン（モゴモゴをやめる / kt）
	setUpStatusNotification(async action => {
		if (action === 'stopMogomogo') await stopMogomogo();
		else await foldAllEars();
	});

	// タブを閉じたときに後片付けする（失敗してもタイムアウトで閉じられる）
	window.addEventListener('pagehide', () => {
		if (muttering != null) beacon('mogomogo/stop', { sessionId: muttering.mogomogoSessionId });
		for (const session of tappingSessions.values()) {
			if (session != null) beacon('mogomogo-listen/stop', { sessionId: session.mogomogoSessionId });
		}
	});
}

function beacon(endpoint: string, data: Record<string, unknown>) {
	const body = JSON.stringify({ ...data, i: $i?.token });
	window.navigator.sendBeacon(`${apiUrl}/${endpoint}`, new Blob([body], { type: 'application/json' }));
}

//#endregion

//#region モゴモゴする

export type MogomogoStatus = 'idle' | 'starting' | 'live' | 'stopping';

/** 入力デバイス（null: 既定のデバイス） */
export type InputDevice = { id: string; label: string; } | null;

export const myMogomogo = reactive({
	status: 'idle' as MogomogoStatus,
	listenersCount: 0,
	/** 使う入力デバイスのID（null: 既定のデバイス）。前回選んだものを端末に覚えている */
	deviceId: null as string | null,
	/** 前回選んだ入力デバイスが見つからず、既定のデバイスを使っている */
	deviceUnavailable: false,
	/** 入力のどのチャンネルを送るか。入力デバイスごとに端末に覚えている */
	channelMode: 'stereo' as ChannelMode,
	/** 入力デバイスのチャンネル数（配信中のみ）。1 ならどのモードでも同じ音が送られる */
	inputChannelCount: null as number | null,
	/** キープアライブがサーバーに届いている（false: 通信が途切れている。続くとモゴモゴが止まる） */
	backendReachable: true,
	/** 接続が切れたので、つなぎ直している（回線が切り替わったときなど） */
	reconnecting: false,
	/** 入力デバイスか送信するチャンネルを切り替えている途中 */
	changingInput: false,
});

/** モゴモゴを始める・やめる処理の途中なら、その完了を待つためのもの */
let mogomogoTransition: Promise<unknown> | null = null;

/** 始める・やめる処理の途中か、入力を切り替えている途中で、入力の設定を変えられない */
export const isInputLocked = computed(() => myMogomogo.status === 'starting' || myMogomogo.status === 'stopping' || myMogomogo.changingInput);

function channelModeOf(deviceId: string | null): ChannelMode {
	return store.s.mogomogoChannelModes[deviceId ?? ''] ?? 'stereo';
}

let muttering: MutteringSession | null = null;

const hostTransport: MutteringTransport = {
	start: async ({ sessionDescription, tracks }) => {
		const res = await misskeyApi('mogomogo/start', { sdp: sessionDescription.sdp, tracks });
		return { mogomogoSessionId: res.sessionId, sessionDescription: res.sessionDescription };
	},
	keepAlive: async ({ mogomogoSessionId }) => {
		try {
			const { listenersCount } = await misskeyApi('mogomogo/keep-alive', { sessionId: mogomogoSessionId });
			return { isActive: true, tappersCount: listenersCount };
		} catch (err) {
			switch (apiErrorCode(err)) {
				case 'NOT_MOGOMOGOING': return { isActive: false };
				case 'MOGOMOGO_REPLACED': return { isActive: false, reason: 'replaced' };
				case 'MOGOMOGO_NOT_ALLOWED': return { isActive: false, reason: 'rejected' };
			}
			throw err;
		}
	},
	stop: async ({ mogomogoSessionId }) => {
		await misskeyApi('mogomogo/stop', { sessionId: mogomogoSessionId });
	},
};

/** モゴモゴが勝手に止まったときに知らせる文（自分でやめたときは null） */
function endReasonText(reason: SessionEndReason): string | null {
	switch (reason) {
		case 'stopped': return null;
		case 'sessionLost': return i18n.ts._mogomogo.endedSessionLost;
		case 'replaced': return i18n.ts._mogomogo.endedReplaced;
		case 'rejected': return i18n.ts._mogomogo._errors.notAllowed;
		case 'backendUnreachable': return i18n.ts._mogomogo.endedBackendUnreachable;
		case 'connectionFailed': return i18n.ts._mogomogo.connectionFailed;
	}
}

/** モゴモゴ中のお知らせの間隔（ミリ秒、undefined: 送らない） */
function reminderInterval(): number | undefined {
	const settings = mogomogoNotificationSettings.value;
	return settings.reminder ? settings.reminderIntervalMinutes * 60 * 1000 : undefined;
}

/** モゴモゴを始める */
export async function startMogomogo(deviceId: string | null = myMogomogo.deviceId): Promise<void> {
	if (!$i) throw new Error('Not signed in');
	if (myMogomogo.status !== 'idle') return;

	myMogomogo.status = 'starting';
	myMogomogo.listenersCount = 0;
	myMogomogo.backendReachable = true;
	myMogomogo.reconnecting = false;
	const starting = start(deviceId);
	mogomogoTransition = starting;
	try {
		await starting;
	} finally {
		if (mogomogoTransition === starting) mogomogoTransition = null;
	}
}

async function start(deviceId: string | null): Promise<void> {
	if (!$i) throw new Error('Not signed in');
	let session: MutteringSession | null = null;
	try {
		const cfg = await loadConfig();
		// 音楽向け（ノイズ抑制などを切ってステレオ高音質）が既定
		session = await MutteringSession.start({
			transport: hostTransport,
			maxBitrate: cfg.maxBitrate,
			deviceId: deviceId ?? undefined,
			// 前回のデバイスが外されていたら既定のデバイスで始める
			fallbackToDefaultDevice: true,
			channelMode: channelModeOf(deviceId),
			reminderInterval: reminderInterval(),
			...sessionOptions(cfg),
		});
		listenToMuttering(session);
		muttering = session;
		if (session.unavailableDeviceId != null) {
			myMogomogo.deviceUnavailable = true;
			deviceId = null;
			await session.setChannelMode(channelModeOf(null));
		}
	} catch (err) {
		// 始めきれなかったものは残さない（次に始めるときはまっさらな状態から）
		if (session != null) {
			if (muttering === session) muttering = null;
			await session.stop().catch(() => {});
		}
		myMogomogo.status = 'idle';
		logMogomogoError('start mogomogo', err);
		throw err;
	}

	myMogomogo.deviceId = deviceId;
	myMogomogo.channelMode = session.channelMode;
	myMogomogo.inputChannelCount = session.inputChannelCount;
	myMogomogo.listenersCount = session.tappersCount;
	myMogomogo.status = 'live';
	announce(myMogomogo.deviceUnavailable ? `${i18n.ts._mogomogo.announceStarted} ${i18n.ts._mogomogo.deviceUnavailable}` : i18n.ts._mogomogo.announceStarted);
	mogomogoingUserIds.add($i.id);
}

/** モゴモゴのセッションの知らせを画面の状態に映す */
function listenToMuttering(session: MutteringSession): void {
	session.on('reminder', elapsed => {
		notifyStillMogomogoing(elapsed);
	});
	session.on('tappersCount', count => {
		myMogomogo.listenersCount = count;
	});
	session.on('backendReachable', (reachable, err) => {
		if (muttering !== session) return;
		myMogomogo.backendReachable = reachable;
		if (!reachable) logMogomogoWarning('The keep-alive of mogomogo failed. Retrying', err);
	});
	session.on('reconnecting', () => {
		if (muttering !== session) return;
		myMogomogo.reconnecting = true;
		logMogomogoWarning('The connection of mogomogo was lost. Reconnecting');
	});
	session.on('reconnected', () => {
		if (muttering === session) myMogomogo.reconnecting = false;
	});
	session.on('inputEnded', () => {
		if (muttering === session) askToSwitchInputDevice(session);
	});
	session.on('end', (reason, err) => {
		if (muttering !== session) return;
		muttering = null;
		myMogomogo.status = 'idle';
		myMogomogo.listenersCount = 0;
		myMogomogo.inputChannelCount = null;
		myMogomogo.backendReachable = true;
		myMogomogo.reconnecting = false;
		if (err) logMogomogoError(`keep mogomogo-ing (${reason})`, err);
		const text = endReasonText(reason);
		if (text != null) notice(text);
		announce(i18n.ts._mogomogo.announceStopped);
		if ($i) mogomogoingUserIds.delete($i.id);
	});
}

let askingToSwitchInputDevice = false;

/**
 * 入力デバイスが外されるなどして使えなくなったので、既定のデバイスに切り替えるか尋ねる。
 * 勝手に切り替えると、思わぬマイクの音が流れてしまうので尋ねる。端末に覚えたデバイスは変えない
 */
async function askToSwitchInputDevice(session: MutteringSession): Promise<void> {
	if (askingToSwitchInputDevice) return;
	askingToSwitchInputDevice = true;
	try {
		announce(i18n.ts._mogomogo.inputEndedTitle);
		const { canceled } = await os.confirm({
			type: 'warning',
			title: i18n.ts._mogomogo.inputEndedTitle,
			text: i18n.ts._mogomogo.inputEndedText,
			okText: i18n.ts._mogomogo.switchToDefaultDevice,
			cancelText: i18n.ts._mogomogo.stop,
		});
		if (muttering !== session) return;
		if (canceled) {
			await stopMogomogo();
			return;
		}
		await changeInput(async () => {
			if (muttering !== session) return;
			await session.switchInputDevice(undefined);
			await session.setChannelMode(channelModeOf(null));
			myMogomogo.deviceId = null;
			myMogomogo.channelMode = session.channelMode;
			myMogomogo.inputChannelCount = session.inputChannelCount;
			myMogomogo.deviceUnavailable = true;
		});
	} catch (err) {
		logMogomogoError('switch to the default input device', err);
		os.alert({ type: 'error', text: errorText(err) });
	} finally {
		askingToSwitchInputDevice = false;
	}
}

/** 入力デバイスを選ぶ。端末に覚え、モゴモゴ中なら途切れずに切り替える */
export async function selectInputDevice(device: InputDevice): Promise<void> {
	await changeInput(async () => {
		const deviceId = device?.id ?? null;
		const channelMode = channelModeOf(deviceId);
		if (myMogomogo.status === 'live' && muttering != null) {
			await muttering.switchInputDevice(deviceId ?? undefined);
			await muttering.setChannelMode(channelMode);
			myMogomogo.inputChannelCount = muttering.inputChannelCount;
		}
		myMogomogo.deviceId = deviceId;
		myMogomogo.channelMode = channelMode;
		myMogomogo.deviceUnavailable = false;
		store.set('mogomogoInputDevice', device);
	});
}

let inputChange: Promise<unknown> = Promise.resolve();

/**
 * 入力の設定を変える。モゴモゴを始める・やめる途中なら、終わるのを待ってから変える
 * （途中のセッションを触ると、やめている最中のセッションを切り替えようとして失敗するため）。
 * 続けて呼ばれても順番に1つずつ変える
 */
function changeInput(change: () => Promise<void>): Promise<void> {
	const result = inputChange.then(async () => {
		myMogomogo.changingInput = true;
		try {
			while (mogomogoTransition != null) await mogomogoTransition.catch(() => {});
			await change();
		} finally {
			myMogomogo.changingInput = false;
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
	if (saved == null || myMogomogo.status !== 'idle' || !isAudioInputPermitted(devices)) return;
	if (devices.some(device => device.deviceId === saved.id)) {
		myMogomogo.deviceUnavailable = false;
		return;
	}
	myMogomogo.deviceUnavailable = true;
	announce(i18n.ts._mogomogo.deviceUnavailable);
	myMogomogo.deviceId = null;
	myMogomogo.channelMode = channelModeOf(null);
}

/** 送信するチャンネルを切り替える（モゴモゴ中でも途切れずに切り替わる）。入力デバイスごとに端末に覚える */
export async function setInputChannelMode(mode: ChannelMode): Promise<void> {
	await changeInput(async () => {
		if (myMogomogo.status === 'live' && muttering != null) await muttering.setChannelMode(mode);
		myMogomogo.channelMode = mode;
		store.set('mogomogoChannelModes', { ...store.s.mogomogoChannelModes, [myMogomogo.deviceId ?? '']: mode });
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
	const live = myMogomogo.status === 'live' && muttering != null;
	const allEars = [...prickedEars.values()];
	if (!live && allEars.length === 0) return null;
	const names = allEars.map(ears => ears.host.name ?? ears.host.username).join('、');
	const listeningLine = allEars.length > 0 ? i18n.tsx._mogomogo.statusPrickingEars({ names }) : null;
	return {
		title: live ? i18n.ts._mogomogo.mogomogoing : i18n.ts._mogomogo.statusPrickingEarsTitle,
		body: [live ? i18n.tsx._mogomogo.listenersCount({ n: myMogomogo.listenersCount }) : null, listeningLine].filter(x => x != null).join('\n'),
		icon: $i.avatarUrl ?? undefined,
		userId: $i.id,
		sessionId: live ? muttering!.mogomogoSessionId : null,
		listenSessionIds: [...tappingSessions.values()].filter(x => x != null).map(x => x.mogomogoSessionId),
		actions: [
			...(live ? [{ action: 'stopMogomogo' as const, title: i18n.ts._mogomogo.stop }] : []),
			...(allEars.length > 0 ? [{ action: 'foldEars' as const, title: i18n.ts._mogomogo.foldEars }] : []),
		],
	};
}

//#endregion

/** モゴモゴをやめる */
export async function stopMogomogo(): Promise<void> {
	if (myMogomogo.status !== 'live' || muttering == null) return;
	myMogomogo.status = 'stopping';
	// 失敗してもキープアライブが途絶えれば止まる
	const stopping = muttering.stop().catch(() => {});
	mogomogoTransition = stopping;
	await stopping;
	if (mogomogoTransition === stopping) mogomogoTransition = null;
}

/** モデレーターが、ほかの人のモゴモゴを止める */
export async function stopMogomogoAsModerator(user: Misskey.entities.UserLite): Promise<void> {
	const { canceled } = await os.confirm({ type: 'warning', text: i18n.ts._mogomogo.stopAsModeratorConfirm });
	if (canceled) return;
	await os.apiWithDialog('admin/mogomogo/stop', { userId: user.id });
	removeMogomogoingUser(user.id);
}

//#endregion

//#region 聞き耳を立てる（KT）・畳む（kt）

/*
 * 複数の人に同時に聞き耳を立てられる。自分がモゴモゴしている間も聞ける
 * （ハウリングを防ぐため、配信中はヘッドホンで聴くのがおすすめ）
 */

export type EarsStatus = 'connecting' | 'live';

export type PrickedEar = {
	host: Misskey.entities.UserLite;
	status: EarsStatus;
	listenersCount: number;
	volume: number;
	/** ブラウザの自動再生制限で再生できていない */
	needsUserGesture: boolean;
	/** キープアライブがサーバーに届いている（false: 通信が途切れている。続くと聞き耳が畳まれる） */
	backendReachable: boolean;
	/** 接続が切れたので、つなぎ直している（回線が切り替わったとき、相手が始め直したときなど） */
	reconnecting: boolean;
};

/** 聞き耳を立てている相手（キー: 相手のユーザーID） */
export const prickedEars = reactive(new Map<string, PrickedEar>());

function hostName(host: Misskey.entities.UserLite): string {
	return host.name ?? host.username;
}

/** 聞き耳が勝手に畳まれたときに知らせる文（自分で畳んだときは null） */
function earsFoldedText(host: Misskey.entities.UserLite, reason: SessionEndReason): string | null {
	switch (reason) {
		case 'stopped': return null;
		// 相手がやめた（始め直したときは新しいほうに立て直すので、ここには来ない）
		case 'sessionLost': case 'replaced': return `${hostName(host)}: ${i18n.ts._mogomogo.ended}`;
		case 'backendUnreachable': return `${hostName(host)}: ${i18n.ts._mogomogo.earsFoldedBackendUnreachable}`;
		case 'rejected': return i18n.ts._mogomogo._errors.listenNotAllowed;
		case 'connectionFailed': return `${hostName(host)}: ${i18n.ts._mogomogo.connectionFailed}`;
	}
}

/** 聞いているセッション（接続中は null） */
const tappingSessions = new Map<string, TappingSession | null>();
/** 接続中に聞き耳を畳んだときに止めるため */
const connectingControllers = new Map<string, AbortController>();

function listenerTransport(hostId: string): TappingTransport {
	return {
		start: async () => {
			const res = await misskeyApi('mogomogo-listen/start', { userId: hostId });
			const common = { mogomogoSessionId: res.sessionId, tracks: res.tracks };
			return res.requiresImmediateRenegotiation && res.sessionDescription != null
				? { ...common, requiresImmediateRenegotiation: true, sessionDescription: res.sessionDescription }
				: { ...common, requiresImmediateRenegotiation: false };
		},
		renegotiate: async ({ mogomogoSessionId, sessionDescription }) => {
			await misskeyApi('mogomogo-listen/renegotiate', { sessionId: mogomogoSessionId, sdp: sessionDescription.sdp });
		},
		keepAlive: async ({ mogomogoSessionId }) => {
			try {
				const { isMogomogoing, listenersCount } = await misskeyApi('mogomogo-listen/keep-alive', { sessionId: mogomogoSessionId });
				return isMogomogoing ? { isActive: true, tappersCount: listenersCount } : { isActive: false };
			} catch (err) {
				switch (apiErrorCode(err)) {
					case 'NO_SUCH_LISTEN_SESSION': return { isActive: false };
					case 'MOGOMOGO_LISTEN_NOT_ALLOWED': return { isActive: false, reason: 'rejected' };
				}
				throw err;
			}
		},
		stop: async ({ mogomogoSessionId }) => {
			await misskeyApi('mogomogo-listen/stop', { sessionId: mogomogoSessionId });
		},
	};
}

export function areEarsPricked(hostId: string): boolean {
	return prickedEars.has(hostId);
}

/**
 * 聞き耳を立てる（KT）。誰にも知らせない。既に立てていれば何もしない
 * @param opts.volume 音量（立て直すときに前の音量を引き継ぐ）
 */
export async function prickEars(host: Misskey.entities.UserLite, { volume = 1 }: { volume?: number; } = {}): Promise<void> {
	if (!$i) throw new Error('Not signed in');
	if (host.id === $i.id) throw new Error('Cannot listen to your own ears');
	if (tappingSessions.has(host.id)) return;

	const controller = new AbortController();
	tappingSessions.set(host.id, null);
	connectingControllers.set(host.id, controller);
	prickedEars.set(host.id, {
		host,
		status: 'connecting',
		listenersCount: 0,
		volume,
		needsUserGesture: false,
		backendReachable: true,
		reconnecting: false,
	});

	let session: TappingSession;
	try {
		const cfg = await loadConfig();
		session = await TappingSession.start({
			transport: listenerTransport(host.id),
			volume,
			signal: controller.signal,
			...sessionOptions(cfg),
		});
	} catch (err) {
		if (connectingControllers.get(host.id) === controller) connectingControllers.delete(host.id);
		// 接続中に聞き耳を畳んだ
		if (controller.signal.aborted) return;
		tappingSessions.delete(host.id);
		prickedEars.delete(host.id);
		logMogomogoError('prick ears', err);
		throw err;
	}
	// 接続し終わる直前に聞き耳を畳んだ（立て直しで別の接続に替わった）
	if (controller.signal.aborted || connectingControllers.get(host.id) !== controller) {
		await session.stop().catch(() => {});
		return;
	}
	connectingControllers.delete(host.id);
	tappingSessions.set(host.id, session);

	const ears = prickedEars.get(host.id);
	announce(i18n.tsx._mogomogo.announcePrickedEars({ name: hostName(host) }));
	if (ears) {
		ears.status = 'live';
		ears.listenersCount = session.tappersCount;
		ears.needsUserGesture = session.playbackBlocked;
	}
	const current = () => (tappingSessions.get(host.id) === session ? prickedEars.get(host.id) : undefined);
	session.on('tappersCount', count => {
		const now = current();
		if (now) now.listenersCount = count;
	});
	session.on('playbackBlocked', blocked => {
		const now = current();
		if (now) now.needsUserGesture = blocked;
	});
	session.on('backendReachable', (reachable, err) => {
		const now = current();
		if (now) now.backendReachable = reachable;
		if (!reachable) logMogomogoWarning(`The keep-alive of the ears to ${host.id} failed. Retrying`, err);
	});
	session.on('reconnecting', () => {
		const now = current();
		if (now) now.reconnecting = true;
	});
	session.on('reconnected', () => {
		const now = current();
		if (now) now.reconnecting = false;
	});
	session.on('end', (reason, err) => {
		const now = current();
		if (now == null) return;
		tappingSessions.delete(host.id);
		prickedEars.delete(host.id);
		if (reason === 'sessionLost') mogomogoingUserIds.delete(host.id);
		if (err) logMogomogoError(`keep the ears to ${host.id} (${reason})`, err);
		const text = earsFoldedText(now.host, reason);
		if (text != null) notice(text);
	});
}

/** 自動再生が止められていたら、ユーザー操作から呼んで再生する。hostId を省くと全部 */
export async function resumePlayback(hostId?: string): Promise<void> {
	const targets = hostId != null ? [hostId] : [...tappingSessions.keys()];
	await Promise.all(targets.map(id => tappingSessions.get(id)?.resume()));
}

export function setEarsVolume(hostId: string, volume: number): void {
	const ears = prickedEars.get(hostId);
	if (ears) ears.volume = volume;
	const session = tappingSessions.get(hostId);
	if (session) session.volume = volume;
}

/** 聞き耳を畳む（kt） */
export async function foldEars(hostId: string): Promise<void> {
	connectingControllers.get(hostId)?.abort();
	connectingControllers.delete(hostId);
	const session = tappingSessions.get(hostId);
	const ears = prickedEars.get(hostId);
	tappingSessions.delete(hostId);
	prickedEars.delete(hostId);
	if (ears) announce(i18n.tsx._mogomogo.announceFoldedEars({ name: ears.host.name ?? ears.host.username }));
	if (session) await session.stop().catch(() => {});
}

/** 相手がモゴモゴをやめたので聞き耳を畳み、やめたことを知らせる */
function foldEarsBecauseStopped(hostId: string): void {
	const ears = prickedEars.get(hostId);
	if (ears == null) return;
	connectingControllers.get(hostId)?.abort();
	connectingControllers.delete(hostId);
	const session = tappingSessions.get(hostId);
	tappingSessions.delete(hostId);
	prickedEars.delete(hostId);
	notice(`${hostName(ears.host)}: ${i18n.ts._mogomogo.ended}`);
	if (session) session.stop().catch(() => {});
}

/**
 * 聞き耳を立てていた相手が、別のタブや端末でモゴモゴを始め直した。
 * 前のモゴモゴへの聞き耳は畳み、音量を引き継いで新しいほうに立て直す（知らせない）
 */
function reprickEarsBecauseRestarted(host: Misskey.entities.UserLite): void {
	const ears = prickedEars.get(host.id);
	const session = tappingSessions.get(host.id);
	// 接続中なら、始め直した後のモゴモゴにつながる
	if (ears == null || session == null) return;
	tappingSessions.delete(host.id);
	prickedEars.delete(host.id);
	session.stop().catch(() => {});
	prickEars(host, { volume: ears.volume }).catch(err => {
		notice(`${hostName(host)}: ${errorText(err)}`);
	});
}

/** 全部の聞き耳を畳む */
export async function foldAllEars(): Promise<void> {
	await Promise.all([...tappingSessions.keys()].map(id => foldEars(id)));
}

//#endregion

/** KT（聞き耳を立てる）/ kt（聞き耳を畳む）を切り替える。失敗したら知らせる */
export async function toggleEars(host: Misskey.entities.UserLite): Promise<void> {
	if (areEarsPricked(host.id)) {
		await foldEars(host.id);
		return;
	}
	try {
		await prickEars(host);
	} catch (err) {
		// 一覧が古く、もうモゴモゴをやめていた
		if (apiErrorCode(err) === 'NOT_MOGOMOGOING') removeMogomogoingUser(host.id);
		os.alert({ type: 'error', title: i18n.ts._mogomogo.failedToPrickEars, text: errorText(err) });
	}
}

//#region 常時表示の通知の更新（prickedEars などの宣言より後に置く）

let statusTimer: number | null = null;
// 状態が変わったら少し待ってから置き換える（続けて変わったときに何度も出し直さない）
watch(
	() => [myMogomogo.status, myMogomogo.listenersCount, [...prickedEars.values()].map(ears => `${ears.host.id}:${ears.status}`).join(), mogomogoNotificationSettings.value.statusNotification],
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
