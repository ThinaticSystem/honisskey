/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isAudioInputPermitted, listAudioInputDevices } from 'mogomogo/client';
import { logError } from './errors.js';
import type { ChannelMode } from 'mogomogo/client';
import type { Changes } from './changes.js';

export type InputDevice = { id: string; label: string };

/** 端末ごとの保存。使えない端末（プライベートブラウズなど）では、覚えないだけ */
function readSaved<T>(key: string): T | null {
	try {
		return JSON.parse(window.localStorage.getItem(`mogomogo:${key}`) ?? 'null');
	} catch {
		return null;
	}
}

function save(key: string, value: unknown): void {
	try {
		window.localStorage.setItem(`mogomogo:${key}`, JSON.stringify(value));
	} catch (error) {
		logError('save to the device', error);
	}
}

/**
 * 入力デバイスと、送信するチャンネル。どちらも端末に覚える
 * @param onUnavailable 前に選んだデバイスが見つからず、既定のデバイスにした
 */
export function createInputDevices({ watched }: Changes, onUnavailable: () => void) {
	let saved = readSaved<InputDevice>('inputDevice');

	/** そのデバイスで前に選んだチャンネル */
	const channelModeOf = (id: string | null): ChannelMode => readSaved<Record<string, ChannelMode>>('channelModes')?.[id ?? ''] ?? 'stereo';

	const state = watched({
		list: [] as InputDevice[],
		/** 使うデバイス（null は既定のデバイス） */
		id: saved?.id ?? null,
		channelMode: channelModeOf(saved?.id ?? null),
		/** 前に選んだデバイスが見つからず、既定のデバイスを使っている */
		unavailable: false,
	});

	function use(id: string | null): void {
		state.id = id;
		state.channelMode = channelModeOf(id);
	}

	return {
		state,
		channelModeOf,
		use,

		/** 選択肢。マイクの許可の前は名前が取れないので、選んでいる物は、覚えた名前で足す */
		choices: (): InputDevice[] => state.id == null || state.list.some(device => device.id === state.id)
			? state.list
			: [...state.list, { id: state.id, label: (saved?.id === state.id ? saved.label : '') || state.id }],

		/** 既定のデバイスに替えたことを知らせる（端末に覚えた物は変えない） */
		fallBack(): void {
			state.unavailable = true;
			use(null);
		},

		/**
		 * 一覧を取り直す
		 * @param opts.requestPermission 名前を出すために、マイクの許可を求める
		 * @param opts.keep 選んでいるデバイスが無くても、そのままにする（配信中）
		 */
		async load({ requestPermission = false, keep = false } = {}): Promise<void> {
			const found = await listAudioInputDevices({ requestPermission });
			state.list = found.filter(device => device.deviceId !== '').map(device => ({ id: device.deviceId, label: device.label }));

			// 許可の前は id が取れないので、判断しない
			if (saved == null || keep || !isAudioInputPermitted(found)) return;

			const known = state.unavailable;
			state.unavailable = !state.list.some(device => device.id === saved?.id);
			if (!state.unavailable) return;

			use(null);
			// 抜き差しのたびには、繰り返さない
			if (!known || requestPermission) onUnavailable();
		},

		select(id: string | null): void {
			saved = id == null ? null : { id, label: state.list.find(device => device.id === id)?.label ?? (saved?.id === id ? saved.label : '') };
			save('inputDevice', saved);
			state.unavailable = false;
			use(id);
		},

		setChannelMode(mode: ChannelMode): void {
			save('channelModes', { ...readSaved<object>('channelModes'), [state.id ?? '']: mode });
			state.channelMode = mode;
		},
	};
}

export type InputDevices = ReturnType<typeof createInputDevices>;
