/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from 'playwright';

type Track = { name: string; mid: string };

/** Runs in a page: passes the sound that a room publishes on to the rooms that subscribe to it */
function openRelay() {
	const rooms = new Map<string, { connection: RTCPeerConnection; tracks: Map<string, MediaStreamTrack>; }>();

	// One way to this machine is enough. Gathering is not told to be complete until they are connected
	const withCandidate = async (connection: RTCPeerConnection) => {
		while (!connection.localDescription!.sdp.includes('a=candidate')) await new Promise(resolve => window.setTimeout(resolve, 20));
		return connection.localDescription!.sdp;
	};

	Object.assign(window, {
		relay: {
			create: async (room: string) => {
				rooms.set(room, { connection: new RTCPeerConnection(), tracks: new Map() });
				return { room };
			},

			publish: async (room: string, { offer, tracks }: { offer: string; tracks: Track[]; }) => {
				const { connection, tracks: published } = rooms.get(room)!;
				await connection.setRemoteDescription({ type: 'offer', sdp: offer });
				await connection.setLocalDescription();

				for (const { name, mid } of tracks) {
					const { track } = connection.getTransceivers().find(transceiver => transceiver.mid === mid)!.receiver;
					published.set(name, track);
					// Chromium passes nothing on of a track that is not played
					void Object.assign(new Audio(), { srcObject: new MediaStream([track]), muted: true }).play();
				}
				return { answer: await withCandidate(connection) };
			},

			subscribe: async (room: string, { from }: { from: { room: string; name: string; }[]; }) => {
				const { connection } = rooms.get(room)!;
				const added = from.map(source => connection.addTransceiver(rooms.get(source.room)!.tracks.get(source.name)!, { direction: 'sendonly' }));
				await connection.setLocalDescription();
				return { mids: added.map(({ mid }) => mid), offer: await withCandidate(connection) };
			},

			answer: async (room: string, { answer }: { answer: string; }) => {
				await rooms.get(room)!.connection.setRemoteDescription({ type: 'answer', sdp: answer });
				return {};
			},

			leave: async (room: string) => {
				rooms.get(room)?.connection.close();
				rooms.delete(room);
				return {};
			},
		},
	});
}

/** The call server that `plugins/mogomogo/examples/call-server-rooms` talks to, with real WebRTC in `page` */
export async function startCallServer(page: Page) {
	await page.goto('about:blank');
	await page.evaluate(openRelay);

	let count = 0;
	const server = createServer(async (request, response) => {
		const [, room = `room-${++count}`, operation = 'create'] = /^\/api\/rooms(?:\/([^/]+)\/(\w+))?$/.exec(request.url!)!;
		const body = JSON.parse((await request.toArray()).join(''));

		try {
			const answer = await page.evaluate(
				// eslint-disable-next-line @typescript-eslint/no-explicit-any
				([name, ...args]) => (window as any).relay[name as string](...args),
				[operation, room, body],
			);
			response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
		} catch (error) {
			console.error(`The call server failed to ${operation}`, error);
			response.writeHead(500).end();
		}
	});
	await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));

	return {
		url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`,
		close: () => {
			server.closeAllConnections();
			server.close();
		},
	};
}
