/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * ブラウザの WebRTC とマイクの代わり
 *
 * ページの枠の中では WebRTC とマイクが使えないので、RTCPeerConnection と getUserMedia だけを差し替える。
 * mogomogo/client（接続の手順、音楽向けの設定、キープアライブ、再生、音量、自動再生の扱い）は本物がそのまま動く。
 * 音は WebAudio で合成した曲を流す。
 */

import { createTuneStream } from './synth.js';
import type { Tune } from './synth.js';

/** プレビューで選べる入力デバイス（マイクの代わりのテスト音） */
export const PREVIEW_DEVICES = [
	{ deviceId: 'tone', label: 'テスト音（マイクの代わり）', tune: 'tone' as Tune },
	{ deviceId: 'lofi', label: 'オーディオインターフェース（ローファイ曲）', tune: 'lofi' as Tune },
	{ deviceId: 'arp', label: 'ループバック（シンセ曲）', tune: 'arp' as Tune },
];

function tuneStream(tune: Tune): MediaStream {
	const { stream, stop } = createTuneStream(tune);
	for (const track of stream.getTracks()) {
		const original = track.stop.bind(track);
		track.stop = () => {
			stop();
			original();
		};
	}
	return stream;
}

const previewMediaDevices = {
	enumerateDevices: async () => PREVIEW_DEVICES.map(d => ({ deviceId: d.deviceId, groupId: '', kind: 'audioinput', label: d.label, toJSON: () => d })),
	getUserMedia: async (constraints: MediaStreamConstraints) => {
		const audio = typeof constraints.audio === 'object' ? constraints.audio : {};
		const requested = (audio.deviceId as { exact?: string } | undefined)?.exact;
		const device = PREVIEW_DEVICES.find(d => d.deviceId === requested) ?? PREVIEW_DEVICES[0];
		return tuneStream(device.tune);
	},
};

// 枠やブラウザによっては navigator.mediaDevices を置き換えられないので、そのときは中の関数だけ差し替える
function replaceMediaDevices(): void {
	for (const target of [window.navigator, Object.getPrototypeOf(window.navigator)]) {
		try {
			Object.defineProperty(target, 'mediaDevices', { configurable: true, get: () => previewMediaDevices });
			if (window.navigator.mediaDevices === (previewMediaDevices as unknown)) return;
		} catch {
			// 次の方法を試す
		}
	}
	const existing = (window.navigator as { mediaDevices?: MediaDevices }).mediaDevices;
	if (existing) Object.assign(existing, previewMediaDevices);
}
replaceMediaDevices();

/** SFU への接続の代わり。接続にかかる時間の雰囲気だけ再現する */
class PreviewPeerConnection extends EventTarget {
	connectionState: RTCPeerConnectionState = 'new';
	localDescription: RTCSessionDescriptionInit | null = null;
	remoteDescription: RTCSessionDescriptionInit | null = null;
	#transceivers = 0;
	#received: MediaStream | null = null;

	addTransceiver(track: MediaStreamTrack) {
		const transceiver = {
			mid: `${this.#transceivers++}`,
			sender: {
				track,
				getParameters: () => ({ encodings: [] as RTCRtpEncodingParameters[] }),
				setParameters: async () => {},
				replaceTrack: async (next: MediaStreamTrack) => {
					transceiver.sender.track = next;
				},
			},
			receiver: { track: { kind: track.kind } },
		};
		return transceiver;
	}

	async createOffer() {
		return { type: 'offer' as const, sdp: 'preview-offer' };
	}

	async createAnswer() {
		return { type: 'answer' as const, sdp: 'preview-answer' };
	}

	async setLocalDescription(description: RTCSessionDescriptionInit) {
		this.localDescription = description;
	}

	async setRemoteDescription(description: RTCSessionDescriptionInit) {
		this.remoteDescription = description;
		if (description.type === 'offer') {
			// ダミーSFUは offer にどの曲かを書いて返してくる
			const tune = (description.sdp?.split(':')[1] ?? 'tone') as Tune;
			this.#received = tuneStream(tune);
			const track = this.#received.getAudioTracks()[0];
			window.setTimeout(() => {
				this.dispatchEvent(Object.assign(new Event('track'), { track, transceiver: { mid: '0' }, receiver: {}, streams: [this.#received] }));
			}, 300);
		}
		window.setTimeout(() => this.#setState('connected'), 400);
	}

	#setState(state: RTCPeerConnectionState) {
		if (this.connectionState === 'closed') return;
		this.connectionState = state;
		this.dispatchEvent(new Event('connectionstatechange'));
	}

	close() {
		this.connectionState = 'closed';
		for (const track of this.#received?.getTracks() ?? []) track.stop();
	}
}

// vite.config.ts の define で、コード中の RTCPeerConnection はこれを指す
(globalThis as { __mogomogoPreviewPeerConnection?: unknown }).__mogomogoPreviewPeerConnection = PreviewPeerConnection;
