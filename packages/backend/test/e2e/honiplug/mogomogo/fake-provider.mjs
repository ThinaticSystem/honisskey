/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * テスト用の、何もしない通話サーバー（SFU）のアダプター。
 * 音は流さず、mogomogo ライブラリが求める形の答えだけを返す
 */
let sessions = 0;

export function createWebRtcServerProvider() {
	return {
		createSession: async () => ({ sessionId: `fake-sfu-session-${++sessions}` }),
		createTrack: async (opts) => opts.kind === 'send'
			? { sessionDescription: { type: 'answer', sdp: 'v=0\r\n' } }
			: {
				tracks: opts.tracks.map((_, i) => ({ mid: `${i}` })),
				requiresImmediateRenegotiation: true,
				sessionDescription: { type: 'offer', sdp: 'v=0\r\n' },
			},
		renegotiateSession: async () => {},
		closeTrack: async () => {},
	};
}
