/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * モゴモゴする（自分の音声を共有する）。1つのタブで1つだけ
 */

import { computed, reactive, watch } from 'vue';
import { isAudioInputPermitted, MutteringSession } from 'mogomogo/client';
import { apiErrorCode, errorText } from './api.js';
import { loadConfig, sessionOptions } from './config.js';
import { setMogomogoingHere } from './users.js';
import { announce, notice } from './announce.js';
import { notifyStillMogomogoing, reminderInterval } from './reminder.js';
import { mogomogoNotificationSettings } from './notification-settings.js';
import { logMogomogoError, logMogomogoWarning } from './logger.js';
import type { ChannelMode, MutteringTransport, SessionEndReason } from 'mogomogo/client';
import { misskeyApi } from '@/utility/misskey-api.js';
import { claimAchievement } from '@/utility/achievements.js';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { store } from '@/store.js';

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

/** 始める・やめる処理の途中か、入力を切り替えている途中で、入力の設定を変えられない */
export const isInputLocked = computed(() => myMogomogo.status === 'starting' || myMogomogo.status === 'stopping' || myMogomogo.changingInput);

let muttering: MutteringSession | null = null;

/** 始める・やめる処理の途中なら、その完了を待つためのもの */
let transition: Promise<unknown> | null = null;

/** 今のモゴモゴのセッションのID（モゴモゴしていなければ null） */
export function mutteringSessionId(): string | null {
	return muttering?.mogomogoSessionId ?? null;
}

function channelModeOf(deviceId: string | null): ChannelMode {
	return store.s.mogomogoChannelModes[deviceId ?? ''] ?? 'stereo';
}

/** 端末に覚えている入力デバイスと送信するチャンネルを読む（起動時） */
export async function loadSavedInput(): Promise<void> {
	await store.ready;
	if (myMogomogo.status !== 'idle') return;
	myMogomogo.deviceId = store.s.mogomogoInputDevice?.id ?? null;
	myMogomogo.channelMode = channelModeOf(myMogomogo.deviceId);
}

const transport: MutteringTransport = {
	start: async ({ sessionDescription, tracks }) => {
		const res = await misskeyApi('mogomogo/speak/start', { sdp: sessionDescription.sdp, tracks });
		return { mogomogoSessionId: res.sessionId, sessionDescription: res.sessionDescription };
	},
	keepAlive: async ({ mogomogoSessionId }) => {
		try {
			const { listenersCount } = await misskeyApi('mogomogo/speak/keep-alive', { sessionId: mogomogoSessionId });
			return { isActive: true, tappersCount: listenersCount };
		} catch (err) {
			switch (apiErrorCode(err)) {
				// コントロールパネルでモゴモゴが切られたときも、終わったのと同じに扱う
				case 'NOT_MOGOMOGOING':
				case 'MOGOMOGO_DISABLED':
					return { isActive: false };
				case 'MOGOMOGO_REPLACED': return { isActive: false, reason: 'replaced' };
				case 'MOGOMOGO_NOT_ALLOWED': return { isActive: false, reason: 'rejected' };
			}
			throw err;
		}
	},
	stop: async ({ mogomogoSessionId }) => {
		await misskeyApi('mogomogo/speak/stop', { sessionId: mogomogoSessionId });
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

/** モゴモゴを始める */
export async function startMogomogo(deviceId: string | null = myMogomogo.deviceId): Promise<void> {
	if (!$i) throw new Error('Not signed in');
	if (myMogomogo.status !== 'idle') return;

	myMogomogo.status = 'starting';
	const starting = start(deviceId);
	transition = starting;
	try {
		await starting;
	} finally {
		if (transition === starting) transition = null;
	}
}

async function start(deviceId: string | null): Promise<void> {
	let session: MutteringSession | null = null;
	try {
		const cfg = await loadConfig();
		// 音楽向け（ノイズ抑制などを切ってステレオ高音質）が既定
		session = await MutteringSession.start({
			transport,
			maxBitrate: cfg.maxBitrate,
			deviceId: deviceId ?? undefined,
			// 前回のデバイスが外されていたら既定のデバイスで始める
			fallbackToDefaultDevice: true,
			channelMode: channelModeOf(deviceId),
			reminderInterval: reminderInterval(),
			...sessionOptions(cfg),
		});
		if (session.unavailableDeviceId != null) {
			myMogomogo.deviceUnavailable = true;
			deviceId = null;
			await session.setChannelMode(channelModeOf(null));
		}
	} catch (err) {
		// 始めきれなかったものは残さない（次に始めるときはまっさらな状態から）
		await session?.stop().catch(() => {});
		myMogomogo.status = 'idle';
		logMogomogoError('start mogomogo', err);
		throw err;
	}

	muttering = session;
	listenTo(session);
	Object.assign(myMogomogo, {
		status: 'live',
		deviceId,
		channelMode: session.channelMode,
		inputChannelCount: session.inputChannelCount,
		listenersCount: session.tappersCount,
		backendReachable: true,
		reconnecting: false,
	});
	setMogomogoingHere(true);
	claimAchievement('mogomogo1');
	announce(myMogomogo.deviceUnavailable ? `${i18n.ts._mogomogo.announceStarted} ${i18n.ts._mogomogo.deviceUnavailable}` : i18n.ts._mogomogo.announceStarted);
}

/** セッションの知らせを画面の状態に映す（このセッションが今のものでなくなったら無視する） */
function listenTo(session: MutteringSession): void {
	const isCurrent = () => muttering === session;
	session.on('reminder', elapsed => {
		if (isCurrent()) notifyStillMogomogoing(elapsed);
	});
	session.on('tappersCount', count => {
		if (isCurrent()) myMogomogo.listenersCount = count;
	});
	session.on('backendReachable', (reachable, err) => {
		if (!isCurrent()) return;
		myMogomogo.backendReachable = reachable;
		if (!reachable) logMogomogoWarning('The keep-alive of mogomogo failed. Retrying', err);
	});
	session.on('reconnecting', () => {
		if (!isCurrent()) return;
		myMogomogo.reconnecting = true;
		logMogomogoWarning('The connection of mogomogo was lost. Reconnecting');
	});
	session.on('reconnected', () => {
		if (isCurrent()) myMogomogo.reconnecting = false;
	});
	session.on('inputEnded', () => {
		if (isCurrent()) askToSwitchInputDevice(session);
	});
	session.on('end', (reason, err) => {
		if (!isCurrent()) return;
		muttering = null;
		Object.assign(myMogomogo, {
			status: 'idle',
			listenersCount: 0,
			inputChannelCount: null,
			backendReachable: true,
			reconnecting: false,
		});
		setMogomogoingHere(false);
		if (err) logMogomogoError(`keep mogomogo-ing (${reason})`, err);
		const text = endReasonText(reason);
		if (text != null) notice(text);
		announce(i18n.ts._mogomogo.announceStopped);
	});
}

/** モゴモゴをやめる */
export async function stopMogomogo(): Promise<void> {
	if (myMogomogo.status !== 'live' || muttering == null) return;
	myMogomogo.status = 'stopping';
	// 失敗してもキープアライブが途絶えれば止まる
	const stopping = muttering.stop().catch(() => {});
	transition = stopping;
	await stopping;
	if (transition === stopping) transition = null;
}

/** モデレーターに止められた（キープアライブを待たずにすぐ止める） */
export async function stopMogomogoBecauseOfModerator(): Promise<void> {
	if (myMogomogo.status !== 'live') return;
	await stopMogomogo();
	notice(i18n.ts._mogomogo.stoppedByModerator);
}

watch(() => myMogomogo.listenersCount, count => {
	if (count >= 5) claimAchievement('mogomogoListeners5');
});

// お知らせの設定が変わったら、モゴモゴ中でもすぐに反映する
watch(() => [mogomogoNotificationSettings.value.reminder, mogomogoNotificationSettings.value.reminderIntervalMinutes], () => {
	muttering?.setReminderInterval(reminderInterval());
});

//#region 入力デバイスとチャンネル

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
			while (transition != null) await transition.catch(() => {});
			await change();
		} finally {
			myMogomogo.changingInput = false;
		}
	});
	inputChange = result.catch(() => {});
	return result;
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

/** 送信するチャンネルを切り替える（モゴモゴ中でも途切れずに切り替わる）。入力デバイスごとに端末に覚える */
export async function setInputChannelMode(mode: ChannelMode): Promise<void> {
	await changeInput(async () => {
		if (myMogomogo.status === 'live' && muttering != null) await muttering.setChannelMode(mode);
		myMogomogo.channelMode = mode;
		store.set('mogomogoChannelModes', { ...store.s.mogomogoChannelModes, [myMogomogo.deviceId ?? '']: mode });
	});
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
			Object.assign(myMogomogo, {
				deviceId: null,
				channelMode: session.channelMode,
				inputChannelCount: session.inputChannelCount,
				deviceUnavailable: true,
			});
		});
	} catch (err) {
		logMogomogoError('switch to the default input device', err);
		os.alert({ type: 'error', text: errorText(err) });
	} finally {
		askingToSwitchInputDevice = false;
	}
}

//#endregion
