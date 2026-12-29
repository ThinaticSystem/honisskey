/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { watch } from 'vue';
import type * as Misskey from 'misskey-js';
import type * as HoniPlugDialogsModule from '@/honiplug-dialogs.js';
import { updateCurrentAccount } from '@/accounts.js';
import { $i } from '@/i.js';
import { prefer } from '@/preferences.js';
import { store } from '@/store.js';
import { useStream } from '@/stream.js';
import { misskeyApi } from '@/utility/misskey-api.js';

// honiplug のプラグインに渡す、通信と利用者の口（サーバーの一覧で起こすプラグインに、id ごとに作る）
// API は本体の misskeyApi、知らせは本体の WebSocket 1 本を使う。プラグインが自分で繋ぎ直したり、`i` を呼び直したりしなくてよい

/** プラグインの実体がふさがっていて、code が動く前に断られた（どの要求も送り直してよい） */
const BUSY_CODE = 'PLUGIN_BUSY';
const BUSY_FIRST_WAIT_MS = 100;
const BUSY_MAX_WAIT_MS = 1_000;
const BUSY_GIVE_UP_MS = 8_000;

/** プラグインの一覧が取れない時の、次に取るまでの間。失敗のたびに倍にする */
export const LIST_FIRST_WAIT_MS = 2_000;
export const LIST_MAX_WAIT_MS = 60_000;

/** 許可が変わったという全員あての知らせを受けてから、自分の情報を取り直すまでの間の上限。全員が同時に取り直さないようにばらつかせる */
const ACCOUNT_SPREAD_MS = 5_000;
/** リアルタイムモードを切っている利用者の許可を、定期の通信に合わせて取り直す時の、次までの最短の間 */
const ACCOUNT_POLL_MIN_MS = 60_000;

export type ChannelHandlers = {
	message?: (type: string, body: unknown) => void;
	/** サーバーが channel に入れた（本体の channel は、つながった）。これより後の知らせは届く */
	connected?: () => void;
	/** つながりが切れた。次の connected まで、知らせは届かない */
	disconnected?: () => void;
};

/** このプラグインの分の、ロールの決まり（頭の id を取った名前）と、設定（なければ null） */
export type PluginAccount = { policies: Record<string, unknown>; settings: unknown; };

export type ClientPorts = {
	/** 断られたら `{ code, id, message }` を投げる。本文の無い答えは null */
	api: (endpoint: string, params?: Record<string, unknown>) => Promise<unknown>;
	/** リアルタイムモードを切っている利用者では null（`pollingIntervalInMs` の間隔で取り直す）。返るのは、出る関数 */
	stream: { subscribe: (channel: string, handlers: ChannelHandlers) => () => void; } | null;
	pollingIntervalInMs: () => number;
	/** ログインしていなければ null。通信しない */
	account: () => PluginAccount | null;
	/** account の中身が変わったら呼ぶ。返るのは、止める関数 */
	watchAccount: (changed: () => void) => () => void;
	/** このプラグインが、この画面の管理で無効にされた・取り消された（サーバーが受け付けた後）に呼ぶ。返るのは、止める関数 */
	watchDisabled: (turnedOff: () => void) => () => void;
};

function readRefusal(err: unknown): { code: string; id: string | null; message: string; } | null {
	if (typeof err !== 'object' || err === null) return null;
	const { code, id, message } = err as { code?: unknown; id?: unknown; message?: unknown; };
	if (typeof code !== 'string') return null;
	return { code, id: typeof id === 'string' ? id : null, message: typeof message === 'string' ? message : '' };
}

async function api(endpoint: string, params: Record<string, unknown> = {}): Promise<unknown> {
	const send = misskeyApi as unknown as (endpoint: string, data: Record<string, unknown>) => Promise<unknown>;
	const started = performance.now();

	for (let wait = BUSY_FIRST_WAIT_MS; ; wait = Math.min(wait * 2, BUSY_MAX_WAIT_MS)) {
		try {
			// misskeyApi は、渡した object にトークンを書き足すので、写しを渡す
			return await send(endpoint, { ...params }) ?? null;
		} catch (err) {
			const refusal = readRefusal(err);
			// 届かなかったときなど、サーバーの断りの形でないものは、そのまま
			if (refusal == null) throw err;

			// 少し揺らして、同時に断られた人の送り直しを、ばらけさせる
			const delay = wait * (0.75 + (Math.random() * 0.25));
			if (refusal.code !== BUSY_CODE || performance.now() - started + delay > BUSY_GIVE_UP_MS) throw refusal;
			await new Promise(resolve => window.setTimeout(resolve, delay));
		}
	}
}

/** 待っている取り直し。`due` は performance.now() の時刻 */
let accountRead: { timer: number; due: number; } | null = null;
/** 取り直し始めた回数。後から始めた取り直しの答えだけを取り込む */
let accountReads = 0;
/** 最後に取り直し始めた時。起動の時に本体が取るので、読み込んだ時から数える */
let accountReadAt = performance.now();

/**
 * この利用者の許可（ロールの決まり）を、`spreadInMs` までのばらつきを入れて取り直す。それより早い取り直しを待っていれば、その 1 回で足りる。
 * 取れなければ、間を空けて取り直す
 */
function rereadPolicies(spreadInMs: number, waitOnFailureInMs = LIST_FIRST_WAIT_MS): void {
	if ($i == null) return;
	const delay = Math.random() * spreadInMs;
	const due = performance.now() + delay;
	if (accountRead !== null) {
		if (accountRead.due <= due) return;
		window.clearTimeout(accountRead.timer);
	}
	accountRead = {
		due,
		timer: window.setTimeout(() => {
			accountRead = null;
			accountReadAt = performance.now();
			const own = ++accountReads;
			void api('i').then(me => {
				if (own === accountReads) updateCurrentAccount({ policies: (me as Misskey.entities.MeDetailed).policies });
			}).catch(() => {
				if (own === accountReads) rereadPolicies(waitOnFailureInMs, Math.min(waitOnFailureInMs * 2, LIST_MAX_WAIT_MS));
			});
		}, delay),
	};
}

/** ほかの相手の知らせを、1 つの例外で止めない */
function safely(notify: () => void): void {
	try {
		notify();
	} catch (err) {
		console.error('Failed to tell honiplug plugin:', err);
	}
}

/** プラグインの id ごとの、切られた時に呼ぶ相手 */
const disabledWatchers = new Map<string, Set<() => void>>();
/** この起動で切られた物。切るのも案内するのも、1 回だけ */
const stopped = new Set<string>();
const stopListeners = new Set<(id: string) => void>();

export const isPluginStopped = (id: string): boolean => stopped.has(id);

/** 画面の持ち物（ページや置き場所）を片付ける側が、切られたことを受ける */
export function onPluginStopped(listener: (id: string) => void): void {
	stopListeners.add(listener);
}

/** プラグインが、無効にされたか取り消された（この画面の管理か、サーバーの知らせ）。プラグインの例外は、呼んだ側に届かない */
export function tellPluginDisabled(id: string): void {
	if (stopped.has(id)) return;
	stopped.add(id);
	for (const listener of stopListeners) safely(() => listener(id));
	for (const turnedOff of [...disabledWatchers.get(id) ?? []]) safely(turnedOff);
}

type Dialogs = Pick<typeof HoniPlugDialogsModule, 'confirm' | 'alert' | 'waiting'>;

/** プラグインが出した窓を、そのプラグインを切った時に閉じる。閉じた窓は覚えない */
export function closedOnStop(id: string, dialog: Dialogs): Dialogs {
	const open = new Set<() => void>();
	onPluginStopped(stoppedId => {
		if (stoppedId === id) for (const close of [...open]) safely(close);
	});
	const remember = <T extends { close: () => void; }>(opened: T, ended: Promise<unknown>): T => {
		open.add(opened.close);
		void ended.then(() => open.delete(opened.close));
		return opened;
	};

	return {
		confirm: (options) => {
			const opened = dialog.confirm(options);
			return remember(opened, opened.answered);
		},
		alert: (options) => {
			const opened = dialog.alert(options);
			return remember(opened, opened.closed);
		},
		waiting: (options) => {
			const opened = dialog.waiting(options);
			open.add(opened.close);
			return {
				done: (label) => {
					open.delete(opened.close);
					opened.done(label);
				},
				close: () => {
					open.delete(opened.close);
					opened.close();
				},
			};
		},
	};
}

function watchDisabled(id: string, turnedOff: () => void): () => void {
	// 同じ関数を 2 回渡されても、別々に外せるように包む
	const watcher = (): void => turnedOff();
	const watchers = disabledWatchers.get(id) ?? new Set();
	disabledWatchers.set(id, watchers.add(watcher));
	// 切られた後に見始めた相手（読み込みの最中に無効になった）にも、知らせる
	if (stopped.has(id)) queueMicrotask(() => {
		if (watchers.has(watcher)) safely(watcher);
	});
	return () => { watchers.delete(watcher); };
}

let watchingServer = false;

/**
 * 全部の画面に届く知らせ（pluginDisabled）を受ける。つながる前と切れていた間の分は届かないので、つながるたび（最初も）に一覧を取り直し、
 * running のうち、もう動かせない物を切る。一覧が取れなければ、間を空けて取り直す。2 回目からは何もしない
 * 許可が変わった知らせ（pluginPermissionsChanged）と、つながり直した時は、自分の許可を取り直す
 */
export function watchServerForDisabled(running: () => readonly string[], stillOn: () => Promise<ReadonlySet<string> | null>): void {
	// リアルタイムモードを切っている利用者では、本体と同じく、WebSocket を開かない（次のキープアライブで止まる）
	if (watchingServer || !store.s.realtimeMode) return;
	watchingServer = true;

	const stream = useStream();
	stream.on('pluginDisabled', ({ id }) => tellPluginDisabled(id));
	// 全員あてはロールとベースロールの変更、本人あては割り当ての変更
	stream.on('pluginPermissionsChanged', () => rereadPolicies(ACCOUNT_SPREAD_MS));
	stream.useChannel('main').on('pluginPermissionsChanged', () => rereadPolicies(0));
	let cut = false;
	stream.on('_disconnected_', () => { cut = true; });
	stream.on('_connected_', () => {
		// 切れていた間の知らせは届かない
		if (cut) rereadPolicies(ACCOUNT_SPREAD_MS);
		cut = false;
	});

	/** つながり直すか切れるたびに進め、前の確かめの答えは捨てる */
	let generation = 0;
	let retry: number | null = null;
	const abandon = (): void => {
		generation++;
		if (retry !== null) window.clearTimeout(retry);
		retry = null;
	};
	const check = (waitOnFailureInMs: number): void => {
		const own = generation;
		void stillOn().then(on => {
			if (own !== generation) return;
			if (on == null) {
				retry = window.setTimeout(() => check(Math.min(waitOnFailureInMs * 2, LIST_MAX_WAIT_MS)), waitOnFailureInMs);
				return;
			}
			for (const id of running()) if (!on.has(id)) tellPluginDisabled(id);
		});
	};
	const checkAfresh = (): void => {
		abandon();
		check(LIST_FIRST_WAIT_MS);
	};
	stream.on('_disconnected_', abandon);
	stream.on('_connected_', checkAfresh);
	if (stream.state === 'connected') checkAfresh();
}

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

export function createClientPorts(id: string): ClientPorts {
	const prefix = `${id}:`;
	const account = (): PluginAccount | null => {
		if ($i == null) return null;

		const { policies, pluginSettings } = $i;
		const own = Object.entries(policies ?? {}).filter(([name]) => name.startsWith(prefix)).map(([name, value]) => [name.slice(prefix.length), value]);
		const settings = pluginSettings != null && Object.hasOwn(pluginSettings, id) ? pluginSettings[id] : null;
		// $i の中身（reactive）は渡さず、写しを返す
		return JSON.parse(JSON.stringify({ policies: Object.fromEntries(own), settings }));
	};

	// 本体の composables/use-note-capture.ts と同じ間隔
	const pollingIntervalInMs = () => prefer.s.pollingInterval === 1 ? 22_500 : prefer.s.pollingInterval === 2 ? 15_000 : 10_000;
	// リアルタイムモードを切っている利用者には知らせが届かないので、プラグインが何かを呼ぶのに合わせて取り直す（`i` は定期の取得ほど頻繁には読まない）
	const polledApi: typeof api = (endpoint, params) => {
		if (performance.now() - accountReadAt >= ACCOUNT_POLL_MIN_MS) rereadPolicies(0);
		return api(endpoint, params);
	};

	return {
		api: store.s.realtimeMode ? api : polledApi,
		stream: store.s.realtimeMode ? {
			subscribe: (channel, handlers) => subscribe(channel, channel !== 'main' ? { ...handlers } : {
				...handlers,
				// main は本人あての知らせの全部が来るので、このプラグインの物だけを渡す
				message: (type, body) => {
					if (type.startsWith(prefix)) handlers.message?.(type, body);
				},
			}),
		} : null,
		pollingIntervalInMs,
		account,
		watchAccount: (changed) => watch(() => JSON.stringify(account()), () => safely(changed)),
		watchDisabled: (turnedOff) => watchDisabled(id, turnedOff),
	};
}
