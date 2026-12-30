/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// A call server that is nothing like Cloudflare Realtime, for the adapter of plugin-sources/hosttest/fixtures/
// call-server-rooms: rooms, other paths and bodies, and its key in `x-api-key`. Same answers as the other fake.
import { createServer } from 'node:http';
import { setTimeout } from 'node:timers/promises';
import { createWebRtcServerProvider } from './fake-provider.mjs';

const OPERATIONS = { publish: 'createTrack', subscribe: 'createTrack', answer: 'renegotiateSession', leave: 'closeTrack' };

export async function startFakeRooms() {
	const provider = createWebRtcServerProvider();
	// As the other fake: `delayMs` is how long an operation takes, `closed` the closes answered
	const control = { delayMs: /** @type {(operation: string | null) => number} */ (() => 0), closed: 0 };

	const answerTo = async (action, body) => {
		if (action === 'publish') {
			const { sessionDescription } = await provider.createTrack({ kind: 'send', tracks: body.tracks });
			return { answer: sessionDescription.sdp };
		}

		if (action === 'subscribe') {
			const made = await provider.createTrack({ kind: 'receive', tracks: body.from });
			return { mids: made.tracks.map(track => track.mid), offer: made.requiresImmediateRenegotiation ? made.sessionDescription.sdp : null };
		}

		if (action === 'leave') control.closed++;
		return {};
	};

	const server = createServer((request, response) => {
		let text = '';
		request.on('data', chunk => text += chunk);

		request.on('end', async () => {
			const reply = (status, value) => {
				response.writeHead(status, { 'content-type': 'application/json' });
				response.end(JSON.stringify(value));
			};

			if (request.headers['x-api-key'] !== process.env.HONIPLUG_PLUGIN_MOGOMOGO__API_KEY) return reply(401, {});

			const [, room, action] = /^\/api\/rooms(?:\/([^/]+)\/([a-z]+))?$/.exec(request.url) ?? [];
			const operation = room === undefined ? (request.url === '/api/rooms' ? 'createSession' : undefined) : OPERATIONS[action];
			if (request.method !== 'POST' || operation === undefined) return reply(404, {});

			await setTimeout(control.delayMs(operation));

			if (operation === 'createSession') return reply(200, { room: (await provider.createSession()).sessionId });
			return reply(200, await answerTo(action, JSON.parse(text)));
		});
	});

	await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

	return {
		control,
		/** The settings that point the plugin here */
		config: { callServer: { url: `http://127.0.0.1:${server.address().port}/api` } },
		close: () => {
			server.closeAllConnections();
			server.close();
		},
	};
}
