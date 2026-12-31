/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { announce } from 'honiplug-kit';
import { MutteringSession } from 'mogomogo/client';
import { showNotice } from '../notice.js';
import { CONNECTED, followConnection } from './connection.js';
import { errorText, logError, logWarning } from './errors.js';
import { speakTransport } from './transport.js';
import type { ChannelMode, SessionEndReason } from 'mogomogo/client';
import type { Host } from 'honiplug-kit';
import type { Changes } from './changes.js';
import type { Connection } from './connection.js';
import type { InputDevices } from './devices.js';
import type { NotificationSettings } from './notification-settings.js';
import type { ConfigLoader } from './transport.js';

type Status = 'idle' | 'starting' | 'live' | 'stopping';

/** この人数が同時に聞いたら、実績を付ける */
const MANY_LISTENERS = 5;

const ignoreUnheardStop = (error: unknown): void => logWarning('Could not tell the server that mogomogo has ended', error);

/** モゴモゴする（自分の音声を配る）。1つの画面で1つだけ */
export function createBroadcasting({ host, changes, loadConfig, devices, settings }: {
	host: Host;
	changes: Changes;
	loadConfig: ConfigLoader;
	devices: InputDevices;
	settings: NotificationSettings;
}) {
	const { t } = host;
	const state: Connection & { status: Status; inputChannelCount: number | null } = changes.watched({
		...CONNECTED,
		status: 'idle',
		/** 配信中のデバイスのチャンネル数。1なら、どのチャンネルを選んでも同じ音になる */
		inputChannelCount: null,
	});
	const isLive = () => state.status === 'live' || state.status === 'stopping';
	/** 始めている・止めている途中 */
	const isInTransition = () => state.status === 'starting' || state.status === 'stopping';

	let session: MutteringSession | null = null;
	let asking = false;
	let remind: (elapsedMs: number) => void = () => {};

	// 始めている途中にプラグインが止められても、始まった分を残さない
	const stopping = new AbortController();
	host.onStop(() => {
		stopping.abort();
		stop();
	});

	let reminderInterval = settings.reminderInterval();
	changes.subscribe(() => {
		if (state.listeners >= MANY_LISTENERS) host.claimAchievement('mogomogoListeners5');

		if (settings.reminderInterval() === reminderInterval) return;
		reminderInterval = settings.reminderInterval();
		session?.setReminderInterval(reminderInterval);
	});

	/** 自分で止めたのではない終わりの文 */
	function endText(reason: Exclude<SessionEndReason, 'stopped'>): string {
		switch (reason) {
			case 'sessionLost': return t('endedSessionLost');
			case 'replaced': return t('endedReplaced');
			case 'rejected': return t('_errors.notAllowed');
			case 'backendUnreachable': return t('endedBackendUnreachable');
			case 'connectionFailed': return t('connectionFailed');
		}
	}

	function follow(started: MutteringSession): void {
		followConnection(started, state, 'mogomogo');

		started.on('reminder', elapsedMs => remind(elapsedMs));
		started.on('inputEnded', () => {
			loadDevices().catch(() => {});
			askToSwitchDevice(started);
		});
		started.on('end', (reason, error) => {
			session = null;
			Object.assign(state, CONNECTED, { status: 'idle', inputChannelCount: null });

			if (error != null) logError(`keep mogomogo-ing (${reason})`, error);
			if (reason === 'stopped') announce(t('announceStopped'));
			else showNotice(host, endText(reason), t('announceStopped'));
		});
	}

	async function start(): Promise<void> {
		if (state.status !== 'idle') return;
		state.status = 'starting';

		let started: MutteringSession | null = null;
		try {
			const { maxBitrate, session: options } = await loadConfig();
			started = await MutteringSession.start({
				transport: speakTransport(host.api),
				maxBitrate,
				deviceId: devices.state.id ?? undefined,
				fallbackToDefaultDevice: true,
				channelMode: devices.state.channelMode,
				reminderInterval: settings.reminderInterval(),
				signal: stopping.signal,
				...options,
			});

			if (started.unavailableDeviceId != null) {
				devices.fallBack();
				await started.setChannelMode(devices.state.channelMode);
			}
		} catch (error) {
			await started?.stop().catch(ignoreUnheardStop);
			state.status = 'idle';
			logError('start mogomogo', error);
			throw error;
		}

		session = started;
		follow(started);
		state.inputChannelCount = started.inputChannelCount;
		state.status = 'live';

		host.claimAchievement('mogomogo1');
		announce(devices.state.unavailable ? `${t('announceStarted')} ${t('deviceUnavailable')}` : t('announceStarted'));
		// マイクの許可の後は、デバイスの名前が取れる
		loadDevices().catch(() => {});
	}

	async function stop(): Promise<void> {
		if (state.status !== 'live' || session == null) return;

		state.status = 'stopping';
		// サーバーに届かなくても、時間切れで閉じる
		await session.stop().catch(ignoreUnheardStop);
	}

	async function loadDevices({ requestPermission = false } = {}): Promise<void> {
		try {
			await devices.load({ requestPermission, keep: state.status !== 'idle' });
		} catch (error) {
			logError('list the input devices', error);
			throw error;
		}
	}

	async function changeInput(action: string, change: () => Promise<void>): Promise<void> {
		try {
			await change();
		} catch (error) {
			// 替えている間に、モゴモゴをやめた
			if (error instanceof DOMException && error.name === 'AbortError') return;

			logError(action, error);
			throw error;
		}
	}

	/** 配信中なら、途切れずに切り替える */
	async function switchDevice(id: string | null): Promise<void> {
		if (state.status !== 'live' || session == null) return;

		await session.switchInputDevice(id ?? undefined);
		await session.setChannelMode(devices.channelModeOf(id));
		state.inputChannelCount = session.inputChannelCount;
	}

	/** デバイスが使えなくなった。勝手に替えると、思わぬマイクの音が流れるので尋ねる（答えるまでは無音） */
	async function askToSwitchDevice(asked: MutteringSession): Promise<void> {
		if (asking) return;
		asking = true;

		try {
			announce(t('inputEndedTitle'));
			const isSwitching = await host.confirm({
				title: t('inputEndedTitle'),
				text: t('inputEndedText'),
				okText: t('switchToDefaultDevice'),
				cancelText: t('stop'),
			});
			if (session !== asked) return;
			if (!isSwitching) return await stop();

			await changeInput('switch to the default input device', async () => {
				await switchDevice(null);
				devices.fallBack();
			});
		} catch (error) {
			host.alert({ text: errorText(t, error) });
		} finally {
			asking = false;
		}
	}

	return {
		state,
		isLive,
		isInTransition,
		start,
		stop,
		loadDevices,

		/** 始めてから、設定した間隔ごとに呼ぶ */
		onReminder(callback: typeof remind): void {
			remind = callback;
		},

		/** タブを閉じる時に、サーバーへ止めると伝えるための id */
		sessionId: (): string | null => session?.mogomogoSessionId ?? null,

		setListeners(count: number): void {
			if (state.status === 'live') state.listeners = count;
		},

		async stoppedByModerator(): Promise<void> {
			if (state.status !== 'live') return;

			await stop();
			showNotice(host, t('stoppedByModerator'));
		},

		selectDevice: (id: string | null) => changeInput('switch the input device', async () => {
			await switchDevice(id);
			devices.select(id);
		}),

		setChannelMode: (mode: ChannelMode) => changeInput('change the channel mode', async () => {
			if (state.status === 'live') await session?.setChannelMode(mode);
			devices.setChannelMode(mode);
		}),
	};
}

export type Broadcasting = ReturnType<typeof createBroadcasting>;
