/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * mogomogo/client の代わり
 *
 * ページの枠の中では WebRTC とマイクが使えないので、Mutterer / Tapper の通信部分だけを差し替える。
 * シグナリング（バックエンドへの呼び出し）は本物と同じ順番で行う。音声プロファイルは本物を使う。
 */

import { createTuneStream } from './synth.js';
import type { Tune } from './synth.js';

export { AUDIO_PROFILES, applyOpusParameters, MogomogoClientError, DEFAULT_RTC_CONFIGURATION } from 'mogomogo-real-client';
export type { AudioProfile } from 'mogomogo-real-client';

/** プレビューで選べる入力デバイス（マイクの代わりのテスト音） */
export const PREVIEW_DEVICES = [
	{ deviceId: 'tone', label: 'テスト音（マイクの代わり）', tune: 'tone' as Tune },
	{ deviceId: 'lofi', label: 'オーディオインターフェース（ローファイ曲）', tune: 'lofi' as Tune },
	{ deviceId: 'arp', label: 'ループバック（シンセ曲）', tune: 'arp' as Tune },
];

const stopByStream = new WeakMap<MediaStream, () => void>();

// listAudioInputDevices() が使う enumerateDevices をプレビュー用のデバイスにする
Object.defineProperty(window.navigator, 'mediaDevices', {
	configurable: true,
	value: {
		enumerateDevices: async () => PREVIEW_DEVICES.map(d => ({ deviceId: d.deviceId, groupId: '', kind: 'audioinput', label: d.label, toJSON: () => d })),
	},
});

export async function getAudioStream({ deviceId }: { profile: unknown; deviceId?: string; }): Promise<MediaStream> {
	const device = PREVIEW_DEVICES.find(d => d.deviceId === deviceId) ?? PREVIEW_DEVICES[0];
	const { stream, stop } = createTuneStream(device.tune);
	stopByStream.set(stream, stop);
	for (const track of stream.getTracks()) {
		const original = track.stop.bind(track);
		track.stop = () => {
			stop();
			original();
		};
	}
	return stream;
}

type Listener = (state: RTCPeerConnectionState) => void;

export class Mutterer {
	#stream: MediaStream;
	#signaling: { stopMuttering(r: { sessionDescription?: { sdp: string; } }): Promise<void>; };
	#stopped = false;

	private constructor(stream: MediaStream, signaling: Mutterer['#signaling']) {
		this.#stream = stream;
		this.#signaling = signaling;
	}

	static async start({ stream, signaling }: {
		stream: MediaStream;
		signaling: {
			startMuttering(r: { sessionDescription: { type: 'offer'; sdp: string; }; tracks: { trackName: string; mid: string; }[]; }): Promise<{ sessionDescription: { type: string; sdp: string; } }>;
			stopMuttering(r: { sessionDescription?: { sdp: string; } }): Promise<void>;
		};
	}): Promise<Mutterer> {
		await signaling.startMuttering({
			sessionDescription: { type: 'offer', sdp: 'preview-offer' },
			tracks: stream.getAudioTracks().map((track, i) => ({ trackName: track.id, mid: `${i}` })),
		});
		// 接続にかかる時間の雰囲気
		await new Promise(r => window.setTimeout(r, 400));
		return new Mutterer(stream, signaling);
	}

	get stream() { return this.#stream; }
	get connectionState(): RTCPeerConnectionState { return 'connected'; }
	onConnectionStateChange(_: Listener) { return () => {}; }

	async replaceStream(stream: MediaStream) {
		this.#stream = stream;
	}

	async stop({ stopTracks = true }: { stopTracks?: boolean } = {}) {
		if (this.#stopped) return;
		this.#stopped = true;
		if (stopTracks) for (const track of this.#stream.getTracks()) track.stop();
		await this.#signaling.stopMuttering({});
	}
}

export class Tapper {
	#stream: MediaStream;
	#stopTune: () => void;
	#signaling: { stopTapping(r: { sessionDescription?: { sdp: string; } }): Promise<void>; };
	#stopped = false;

	private constructor(stream: MediaStream, stopTune: () => void, signaling: Tapper['#signaling']) {
		this.#stream = stream;
		this.#stopTune = stopTune;
		this.#signaling = signaling;
	}

	static async start({ signaling }: {
		signaling: {
			startTapping(): Promise<{ tracks: { mid: string; }[]; requiresImmediateRenegotiation: boolean; sessionDescription?: { type: string; sdp: string; }; }>;
			renegotiate(r: { sessionDescription: { type: 'answer'; sdp: string; } }): Promise<void>;
			stopTapping(r: { sessionDescription?: { sdp: string; } }): Promise<void>;
		};
	}): Promise<Tapper> {
		const started = await signaling.startTapping();
		if (!started.requiresImmediateRenegotiation || !started.sessionDescription) throw new Error('The WebRTC server did not offer the tracks');
		await signaling.renegotiate({ sessionDescription: { type: 'answer', sdp: 'preview-answer' } });
		await new Promise(r => window.setTimeout(r, 500));

		// ダミーSFUは offer にどの曲かを書いて返してくる
		const tune = (started.sessionDescription.sdp.split(':')[1] ?? 'tone') as Tune;
		const { stream, stop } = createTuneStream(tune);
		return new Tapper(stream, stop, signaling);
	}

	get stream() { return this.#stream; }
	get connectionState(): RTCPeerConnectionState { return 'connected'; }
	onConnectionStateChange(_: Listener) { return () => {}; }

	async stop() {
		if (this.#stopped) return;
		this.#stopped = true;
		this.#stopTune();
		await this.#signaling.stopTapping({});
	}
}
