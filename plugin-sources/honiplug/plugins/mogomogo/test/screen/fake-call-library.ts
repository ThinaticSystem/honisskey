/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { vi } from 'vitest';
import type { MutteringSessionOptions, MutteringTransport, SessionEndReason, TappingSessionOptions, TappingTransport } from 'mogomogo/client';

type Options = (MutteringSessionOptions | TappingSessionOptions) & { transport: MutteringTransport | TappingTransport };

/** 通話のライブラリの偽物。マイクと WebRTC のほかは、本物と同じように、transport を呼んで知らせを出す */
export const library = {
	sessions: [] as FakeSession[],
	/** 次に始める時に投げる */
	failure: null as unknown,
	devices: [{ deviceId: 'usb', label: 'USB Mic' }, { deviceId: 'line', label: '' }] as { deviceId: string; label: string }[],
	permitted: true,
	inputChannelCount: 2,
	playbackBlocked: false,

	reset(): void {
		Object.assign(library, {
			sessions: [], failure: null, permitted: true, inputChannelCount: 2, playbackBlocked: false,
			devices: [{ deviceId: 'usb', label: 'USB Mic' }, { deviceId: 'line', label: '' }],
		});
	},
};

export class FakeSession {
	static async start(options: Options): Promise<FakeSession> {
		options.signal?.throwIfAborted();
		if (library.failure != null) throw library.failure;

		const { mogomogoSessionId } = await options.transport.start({ sessionDescription: { type: 'offer', sdp: 'offer' }, tracks: [] });
		const session = new FakeSession(options, mogomogoSessionId);
		library.sessions.push(session);

		if (options.signal?.aborted) {
			await session.stop();
			throw options.signal.reason;
		}
		return session;
	}

	tappersCount = 0;
	playbackBlocked = library.playbackBlocked;
	ended = false;
	volume: number;
	channelMode: string;
	deviceId: string | undefined;
	unavailableDeviceId: string | undefined;
	inputChannelCount = library.inputChannelCount;
	setReminderInterval = vi.fn();
	resume = vi.fn(async () => {
		this.emit('playbackBlocked', false);
	});
	readonly #listeners = new Map<string, ((...args: never[]) => void)[]>();

	constructor(readonly options: Options, readonly mogomogoSessionId: string) {
		const { volume = 1, channelMode = 'stereo', deviceId } = options as MutteringSessionOptions & TappingSessionOptions;
		this.volume = volume;
		this.channelMode = channelMode;
		this.deviceId = deviceId;
		if (deviceId != null && !library.devices.some(device => device.deviceId === deviceId)) this.unavailableDeviceId = deviceId;
	}

	on(event: string, listener: (...args: never[]) => void): void {
		this.#listeners.set(event, [...this.#listeners.get(event) ?? [], listener]);
	}

	emit(event: string, ...args: unknown[]): void {
		for (const listener of this.#listeners.get(event) ?? []) listener(...args as never[]);
	}

	end(reason: SessionEndReason, error?: Error): void {
		this.ended = true;
		this.emit('end', reason, error);
	}

	async stop(): Promise<void> {
		if (this.ended) return;
		this.ended = true;
		try {
			await this.options.transport.stop({ mogomogoSessionId: this.mogomogoSessionId });
		} finally {
			this.emit('end', 'stopped');
		}
	}

	async switchInputDevice(deviceId: string | undefined): Promise<void> {
		if (library.failure != null) throw library.failure;
		this.deviceId = deviceId;
		this.inputChannelCount = library.inputChannelCount;
	}

	async setChannelMode(mode: string): Promise<void> {
		this.channelMode = mode;
	}
}

/** vi.mock('mogomogo/client') に渡す。エラーの種類の見分け方は本物を使う */
export const mockLibrary = async (original: () => Promise<object>) => ({
	...await original(),
	MutteringSession: FakeSession,
	TappingSession: FakeSession,
	isVolumeAdjustable: () => true,
	isAudioInputPermitted: () => library.permitted,
	listAudioInputDevices: async () => {
		if (library.failure != null) throw library.failure;
		return library.permitted ? library.devices : [{ deviceId: '', label: '' }];
	},
});
