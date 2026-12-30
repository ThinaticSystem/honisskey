/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import { safely, untilPluginEnd } from '@/honiplug/lifetime.js';
import { prefer } from '@/preferences.js';
import { store } from '@/store.js';
import { useStream } from '@/stream.js';

// host.stream: プラグインの channel の知らせ。本体の WebSocket 1 本を分け合うので、プラグインは自分で繋がなくてよい

export type ChannelHandlers = {
	message?: (type: string, body: unknown) => void;
	/** サーバーが channel に入れた（本体の channel は、つながった）。これより後の知らせは届く */
	connected?: () => void;
	/** つながりが切れた。次の connected まで、知らせは届かない */
	disconnected?: () => void;
};

export type HostStream = {
	/** 返るのは、出る関数 */
	subscribe: (channel: string, handlers: ChannelHandlers) => () => void;
};

type Joined = {
	listeners: Set<ChannelHandlers>;
	joined: boolean;
	leave: () => void;
};

/** channel の名前ごとに、本体の 1 本の上の接続を 1 つ持ち、分け合う（プラグインの channel は、サーバーが同じ名前の 2 つ目に入れない） */
const channels = new Map<string, Joined>();

/**
 * プラグインの channel（名前に `:`）は、入るたびに、サーバーの「入れた」の答え（pong）を求める
 * misskey-js の useChannel は求めないので、接続を作る間だけ send を替えて足し、つなぎ直しで入り直すときの connect も替える
 */
function useAnsweredChannel(stream: Misskey.IStream, channel: string): Misskey.IChannelConnection {
	const send = stream.send;
	const ask = (id: string): void => send('connect', { channel, id, params: {}, pong: true });
	// 切れている間に作る接続は、つながった時の connect で入る（ここでも送ると、同じ id で 2 回入る）
	stream.send = ((_type: string, body: { id: string; }) => {
		if (stream.state !== 'reconnecting') ask(body.id);
	}) as typeof send;

	try {
		const connection = stream.useChannel(channel as keyof Misskey.Channels, {} as never) as Misskey.IChannelConnection & { connect: () => void; };
		connection.connect = () => ask(connection.id);
		return connection;
	} finally {
		stream.send = send;
	}
}

function join(channel: string): Joined {
	const stream = useStream();
	const answered = channel.includes(':');
	const connection = answered ? useAnsweredChannel(stream, channel) : stream.useChannel(channel as keyof Misskey.Channels) as Misskey.IChannelConnection;
	const entry: Joined = { listeners: new Set(), joined: false, leave: () => {} };

	const tell = (run: (handlers: ChannelHandlers) => void): void => {
		for (const handlers of entry.listeners) safely(() => run(handlers));
	};

	const connected = (): void => {
		entry.joined = true;
		tell(handlers => handlers.connected?.());
	};

	const disconnected = (): void => {
		entry.joined = false;
		tell(handlers => handlers.disconnected?.());
	};

	// 本体の channel は、答えを求めずに使うので、つながったら入ったものとする（本体が入り直す要求を出してから、知らせる）
	const opened = (): void => queueMicrotask(() => {
		if (channels.get(channel) === entry) connected();
	});
	const answer = (body: { id?: unknown; }): void => {
		if (body.id === connection.id) connected();
	};

	const events = stream as unknown as {
		on: (type: string, listener: (body: { id?: unknown; }) => void) => void;
		off: (type: string, listener: (body: { id?: unknown; }) => void) => void;
	};

	// この接続に来る知らせを、種類を問わずに受ける
	const emit = connection.emit.bind(connection) as (type: string, body: unknown) => boolean;
	(connection as unknown as { emit: typeof emit; }).emit = (type, body) => {
		tell(handlers => handlers.message?.(type, body));
		return emit(type, body);
	};

	events.on('_disconnected_', disconnected);
	if (answered) {
		events.on('connected', answer);
	} else {
		events.on('_connected_', opened);
		if (stream.state === 'connected') opened();
	}

	entry.leave = () => {
		events.off('_disconnected_', disconnected);
		events.off('connected', answer);
		events.off('_connected_', opened);
		connection.dispose();
		channels.delete(channel);
	};

	channels.set(channel, entry);
	return entry;
}

function subscribe(channel: string, handlers: ChannelHandlers): () => void {
	const entry = channels.get(channel) ?? join(channel);
	entry.listeners.add(handlers);

	// もう入っている channel に加わった人にも、入ったことを知らせる
	if (entry.joined) queueMicrotask(() => {
		if (entry.joined && entry.listeners.has(handlers)) safely(() => handlers.connected?.());
	});

	return () => {
		if (entry.listeners.delete(handlers) && entry.listeners.size === 0) entry.leave();
	};
}

/** 知らせの代わりに取り直す間隔。本体の composables/use-note-capture.ts と同じ */
export const pollingIntervalInMs = () => prefer.s.pollingInterval === 1 ? 22_500 : prefer.s.pollingInterval === 2 ? 15_000 : 10_000;

/** 1 つのプラグインの分。リアルタイムモードを切っている利用者では null */
export function createStream(id: string): HostStream | null {
	if (!store.s.realtimeMode) return null;

	const prefix = `${id}:`;
	return {
		subscribe: (channel, handlers) => untilPluginEnd(id, subscribe(channel, channel !== 'main' ? { ...handlers } : {
			...handlers,
			// main は本人あての知らせの全部が来るので、このプラグインの物だけを渡す
			message: (type, body) => {
				if (type.startsWith(prefix)) handlers.message?.(type, body);
			},
		})),
	};
}
