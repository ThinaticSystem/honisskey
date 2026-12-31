/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Fakes of the call server that the built plugin talks to. No sound: only answers of the right shape

import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout } from 'node:timers/promises';

type Operation = 'createSession' | 'createTrack' | 'renegotiateSession' | 'closeTrack';
type Route = {
	operation: Operation;
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	answer: (body: any) => unknown;
};

const SDP = 'v=0\r\n';
let sessions = 0;
const newSession = () => `fake-session-${++sessions}`;
const mids = (tracks: unknown[]) => tracks.map((_, i) => `${i}`);

/** `routes`: the end of a path to what it does and how it answers */
async function startServer({ base, isAllowed, routes }: { base: string; isAllowed: (headers: IncomingHttpHeaders) => boolean; routes: Record<string, Route>; }) {
	// A test makes this server slow: `delayMs` is how long an operation takes. `closed`: closes answered
	const control = { delayMs: (_: Operation): number => 0, closed: 0 };

	const server = createServer(async (request, response) => {
		const url = request.url!;
		const text = (await request.toArray()).join('');
		const reply = (status: number, value: unknown) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
		const [, route] = Object.entries(routes).find(([end]) => url.split('?')[0].endsWith(end)) ?? [];

		if (!isAllowed(request.headers)) return reply(401, {});
		if (route == null || !url.startsWith(base)) return reply(404, {});

		await setTimeout(control.delayMs(route.operation));
		if (route.operation === 'closeTrack') control.closed++;
		return reply(200, route.answer(text ? JSON.parse(text) : {}));
	});
	await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));

	return {
		control,
		url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${base}`,
		close: () => {
			server.closeAllConnections();
			server.close();
		},
	};
}

/** The API of Cloudflare Realtime */
export async function startFakeSfu() {
	const server = await startServer({
		base: '/v1',
		isAllowed: headers => headers.authorization === `Bearer ${process.env.HONIPLUG_PLUGIN_MOGOMOGO__APP_TOKEN}`,
		routes: {
			'/sessions/new': { operation: 'createSession', answer: () => ({ sessionId: newSession() }) },
			'/tracks/new': {
				operation: 'createTrack',
				answer: ({ sessionDescription, tracks }) => sessionDescription
					? { sessionDescription: { type: 'answer', sdp: SDP } }
					: { tracks: mids(tracks).map(mid => ({ mid })), requiresImmediateRenegotiation: true, sessionDescription: { type: 'offer', sdp: SDP } },
			},
			'/renegotiate': { operation: 'renegotiateSession', answer: () => ({}) },
			'/tracks/close': { operation: 'closeTrack', answer: () => ({ tracks: [] }) },
		},
	});
	return { ...server, config: { cloudflareRealtime: { appId: 'test-app', baseUrl: server.url } } };
}

/** Nothing like Cloudflare Realtime, for the adapter in `examples/call-server-rooms` */
async function startFakeRooms() {
	const server = await startServer({
		base: '/api/rooms',
		isAllowed: headers => headers['x-api-key'] === process.env.HONIPLUG_PLUGIN_MOGOMOGO__API_KEY,
		routes: {
			'/rooms': { operation: 'createSession', answer: () => ({ room: newSession() }) },
			'/publish': { operation: 'createTrack', answer: () => ({ answer: SDP }) },
			'/subscribe': { operation: 'createTrack', answer: ({ from }) => ({ mids: mids(from), offer: SDP }) },
			'/answer': { operation: 'renegotiateSession', answer: () => ({}) },
			'/leave': { operation: 'closeTrack', answer: () => ({}) },
		},
	});
	return { ...server, config: { callServer: { url: server.url.replace(/\/rooms$/, '') } } };
}

export const startCallServer = process.env.MOGOMOGO_TEST_CALL_SERVER === 'rooms' ? startFakeRooms : startFakeSfu;
