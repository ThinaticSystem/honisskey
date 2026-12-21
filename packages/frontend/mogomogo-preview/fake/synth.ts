/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 本物の通話の代わりに、WebAudio で合成した曲を MediaStream として流す

export type Tune = 'lofi' | 'arp' | 'bass' | 'tone';

let ctx: AudioContext | null = null;

export function audioContext(): AudioContext {
	ctx ??= new AudioContext({ sampleRate: 48000 });
	return ctx;
}

// ブラウザの自動再生制限のため、最初の操作で AudioContext を起こしておく
for (const type of ['pointerdown', 'keydown']) {
	window.addEventListener(type, () => {
		audioContext().resume().catch(() => {});
	}, { capture: true });
}

const midi = (n: number) => 440 * 2 ** ((n - 69) / 12);

const PATTERNS: Record<Tune, { bpm: number; steps: (number | null)[][]; wave: OscillatorType; gain: number; pan: number; }> = {
	// 2小節ごとに和音が変わるやわらかいコード
	lofi: { bpm: 78, wave: 'triangle', gain: 0.16, pan: -0.3, steps: [[57, 60, 64], null, [60], null, [55, 59, 62], null, [59], [62], [53, 57, 60], null, [57], null, [52, 55, 59], null, [55], [59]] },
	arp: { bpm: 112, wave: 'sawtooth', gain: 0.07, pan: 0.35, steps: [[69], [72], [76], [79], [76], [72], [69], [72], [67], [71], [74], [79], [74], [71], [67], [71]] },
	bass: { bpm: 96, wave: 'square', gain: 0.1, pan: 0, steps: [[36], null, [36], [48], null, [36], [43], null, [41], null, [41], [53], null, [41], [43], [46]] },
	tone: { bpm: 60, wave: 'sine', gain: 0.1, pan: 0, steps: [[69], null, null, null, [76], null, null, null] },
};

/** 合成した曲の MediaStream を作る。stop() で止める */
export function createTuneStream(tune: Tune): { stream: MediaStream; stop: () => void; } {
	const audio = audioContext();
	const destination = audio.createMediaStreamDestination();
	destination.channelCount = 2;
	const pattern = PATTERNS[tune];
	const stepSec = 60 / pattern.bpm / 2;
	const panner = audio.createStereoPanner();
	panner.pan.value = pattern.pan;
	panner.connect(destination);

	let step = 0;
	let nextTime = audio.currentTime + 0.1;
	const timer = window.setInterval(() => {
		while (nextTime < audio.currentTime + 0.3) {
			const notes = pattern.steps[step % pattern.steps.length];
			for (const note of notes ?? []) {
				if (note == null) continue;
				const osc = audio.createOscillator();
				const env = audio.createGain();
				osc.type = pattern.wave;
				osc.frequency.value = midi(note);
				env.gain.setValueAtTime(0, nextTime);
				env.gain.linearRampToValueAtTime(pattern.gain, nextTime + 0.02);
				env.gain.exponentialRampToValueAtTime(0.0001, nextTime + stepSec * 1.8);
				osc.connect(env).connect(panner);
				osc.start(nextTime);
				osc.stop(nextTime + stepSec * 2);
			}
			// 左右で少しずらしたキック風の音でステレオ感を出す
			if (tune === 'bass' && step % 4 === 0) {
				const kick = audio.createOscillator();
				const env = audio.createGain();
				kick.frequency.setValueAtTime(120, nextTime);
				kick.frequency.exponentialRampToValueAtTime(40, nextTime + 0.15);
				env.gain.setValueAtTime(0.35, nextTime);
				env.gain.exponentialRampToValueAtTime(0.0001, nextTime + 0.25);
				kick.connect(env).connect(destination);
				kick.start(nextTime);
				kick.stop(nextTime + 0.3);
			}
			step++;
			nextTime += stepSec;
		}
	}, 50);

	return {
		stream: destination.stream,
		stop: () => {
			window.clearInterval(timer);
			panner.disconnect();
		},
	};
}
