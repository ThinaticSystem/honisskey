/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * An adapter of mogomogo for a call server of someone's own (the fake one of the tests): an example to start from.
 * It takes the place of plugins/mogomogo/guest/call-server.ts and has the same exports.
 */
import type { WebRtcServerProvider } from 'mogomogo';

export const requiredSettings: readonly string[] = ['callServer.apiKey'];

/** What `createTrack` of `WebRtcServerProvider` is called with: tracks of the browser, or those of another session */
type Publish = { kind: 'send'; sessionId: string; sessionDescription: { sdp: string }; tracks: readonly { trackName: string; mid: string }[] };
type Subscribe = { kind: 'receive'; sessionId: string; tracks: readonly { sessionId: string; trackName: string }[] };

export const createWebRtcServerProvider = ({ config, fetch }: { config: Readonly<Record<string, unknown>>; fetch: typeof globalThis.fetch }): WebRtcServerProvider => {
	const base = (config.callServer as { url: string }).url.replace(/\/+$/, '');

	/** `x-api-key` is added by the host, as `secretHeader` of the upstream says */
	const post = async <TAnswer>(path: string, body: unknown): Promise<TAnswer> => {
		const response = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
		if (!response.ok) throw new Error(`the call server answered ${response.status}`);
		return await response.json() as TAnswer;
	};
	const room = (sessionId: string) => `/rooms/${encodeURIComponent(sessionId)}`;

	return {
		createSession: async () => ({ sessionId: (await post<{ room: string }>('/rooms', {})).room }),
		createTrack: (async (options: Publish | Subscribe) => {
			if (options.kind === 'send') {
				const tracks = options.tracks.map(({ trackName, mid }) => ({ name: trackName, mid }));
				const { answer } = await post<{ answer: string }>(`${room(options.sessionId)}/publish`, { offer: options.sessionDescription.sdp, tracks });
				return { sessionDescription: { type: 'answer', sdp: answer } };
			}
			const from = options.tracks.map(({ sessionId, trackName }) => ({ room: sessionId, name: trackName }));
			const { mids, offer } = await post<{ mids: string[]; offer: string | null }>(`${room(options.sessionId)}/subscribe`, { from });
			const tracks = mids.map(mid => ({ mid }));
			return offer === null
				? { tracks, requiresImmediateRenegotiation: false }
				: { tracks, requiresImmediateRenegotiation: true, sessionDescription: { type: 'offer', sdp: offer } };
		}) as WebRtcServerProvider['createTrack'],
		renegotiateSession: async ({ sessionId, sessionDescription }) => {
			await post(`${room(sessionId)}/answer`, { answer: sessionDescription.sdp });
		},
		closeTrack: async ({ sessionId, sessionDescription, tracks }) => {
			await post(`${room(sessionId)}/leave`, { mids: tracks.map(track => track.mid), offer: sessionDescription?.sdp ?? null });
		},
	};
};
