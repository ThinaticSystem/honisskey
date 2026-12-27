/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The plugin cannot load a JS adapter module, so the same fake answers (mogomogo-fake-provider.mjs) are
// served here over the HTTP API of Cloudflare Realtime, and the library's own adapter talks to it.
import { createServer } from 'node:http';
import { setTimeout } from 'node:timers/promises';
import { createWebRtcServerProvider } from './mogomogo-fake-provider.mjs';

export async function startFakeSfu() {
	const provider = createWebRtcServerProvider();
	// A test makes this server slow: `delayMs` is how long the answer to a path takes. `closed`: closes answered
	const control = { delayMs: /** @type {(path: string) => number} */ (() => 0), closed: 0 };
	const server = createServer((request, response) => {
		let text = '';
		request.on('data', chunk => text += chunk);
		request.on('end', async () => {
			const body = text ? JSON.parse(text) : {};
			const reply = (status, value) => {
				response.writeHead(status, { 'content-type': 'application/json' });
				response.end(JSON.stringify(value));
			};
			if (request.headers.authorization !== `Bearer ${process.env.HONIPLUG_PLUGIN_MOGOMOGO__APP_TOKEN}`) return reply(401, {});
			const path = request.url.split('?')[0];
			await setTimeout(control.delayMs(path));
			if (path.endsWith('/sessions/new')) return reply(201, await provider.createSession());
			if (path.endsWith('/tracks/new')) {
				return reply(200, await provider.createTrack({ kind: body.sessionDescription ? 'send' : 'receive', tracks: body.tracks }));
			}
			if (path.endsWith('/renegotiate')) return reply(200, {});
			if (path.endsWith('/tracks/close')) {
				control.closed++;
				return reply(200, { tracks: [] });
			}
			return reply(404, {});
		});
	});
	await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
	return {
		control,
		baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
		close: () => {
			server.closeAllConnections();
			server.close();
		},
	};
}
