/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import type { StreamHandlers } from 'honiplug-kit/plugin.js';
import { declaredName } from '@/honiplug/names.js';
import { useStream } from '@/stream.js';

type AnyConnection = Misskey.IChannelConnection & { connect: () => void; };
type AnyEvents = { on: (type: string, listener: (body: any) => void) => void; off: (type: string, listener: (body: any) => void) => void; };

const joined = new Set<string>();

/**
 * misskey-js does not ask the server to tell when it has let one into a channel, but what is read before that can miss
 * something. So `connect` is sent here in another way, the first time as well as after a reconnection
 */
function connectWithAnswer(stream: Misskey.IStream, channel: string): AnyConnection {
	const { send } = stream;
	const connect = (id: string) => send('connect', { channel, id, params: {}, pong: true });

	// Made while it is disconnected, it is connected with the others later
	stream.send = ((_: string, { id }: { id: string; }) => {
		if (stream.state !== 'reconnecting') connect(id);
	}) as typeof send;

	try {
		const connection = stream.useChannel(channel as keyof Misskey.Channels, {} as never) as unknown as AnyConnection;
		connection.connect = () => connect(connection.id);
		return connection;
	} finally {
		stream.send = send;
	}
}

/** Joins a channel of a plugin, or `main` for the events that are its own */
export function joinChannel(id: string, channel: string, { _connected_, _disconnected_, ...handlers }: StreamHandlers, onStop: (() => void)[]): () => void {
	const isMain = channel === 'main';
	const name = isMain ? channel : declaredName(id, channel);
	// The server lets one in only once
	if (joined.has(name)) throw new Error(`already in the channel ${channel}`);
	if (!isMain) joined.add(name);

	const stream = useStream();
	const connection = isMain ? stream.useChannel('main') : connectWithAnswer(stream, name);
	for (const [event, handler] of Object.entries(handlers)) {
		(connection as AnyEvents).on(isMain ? declaredName(id, event) : event, handler);
	}

	const events = stream as unknown as AnyEvents;
	const connected = isMain ? '_connected_' : 'connected';
	const onConnected = (body?: { id: string; }) => { if (isMain || body?.id === connection.id) _connected_?.(); };
	const onDisconnected = () => _disconnected_?.();
	events.on(connected, onConnected);
	if (isMain && stream.state === 'connected') queueMicrotask(onConnected);
	events.on('_disconnected_', onDisconnected);

	const leave = () => {
		if (!onStop.includes(leave)) return;
		onStop.splice(onStop.indexOf(leave), 1);
		events.off(connected, onConnected);
		events.off('_disconnected_', onDisconnected);
		connection.dispose();
		joined.delete(name);
	};
	onStop.push(leave);
	return leave;
}
