/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// A client of its own for each test, with the real loader. Only what is outside of it is a fake: the server, the stream
// and the code of the plugins

import { vi } from 'vitest';
import { reactive } from 'vue';
import type { Slots } from 'honiplug-kit/places/screen.js';
import type { Host } from 'honiplug-kit/plugin.js';

type Listener = (body?: any) => void;

class FakeEvents {
	private listeners = new Map<string, Set<Listener>>();
	public on(type: string, listener: Listener) { this.listeners.set(type, (this.listeners.get(type) ?? new Set()).add(listener)); }
	public off(type: string, listener: Listener) { this.listeners.get(type)?.delete(listener); }
	public emit(type: string, body?: unknown) { for (const listener of [...this.listeners.get(type) ?? []]) listener(body); }
}

export class FakeStream extends FakeEvents {
	public state = 'connected';
	public sent: { type: string; body: any; }[] = [];
	public channels: (FakeEvents & { id: string; channel: string; dispose: () => void; connect: () => void; isLeft: boolean; })[] = [];
	public send = (type: string, body: any) => { this.sent.push({ type, body }); };

	public useChannel(channel: string) {
		const connection = Object.assign(new FakeEvents(), {
			id: String(this.channels.length),
			channel,
			isLeft: false,
			dispose: () => { connection.isLeft = true; },
			connect: () => {},
		});
		this.channels.push(connection);
		if (channel !== 'main') this.send('connect', { id: connection.id });
		return connection;
	}

	/** An event of the channel `main` */
	public tell(type: string, body?: unknown) {
		for (const connection of this.channels) if (connection.channel === 'main' && !connection.isLeft) connection.emit(type, body);
	}
}

type Declared = Partial<{ order: number; icon: object; languages: string[]; client: object; achievements: object[]; }>;

export function client(id: string, { client: screen, ...declared }: Declared = {}) {
	return {
		id, version: '1.0.0', digest: `digest-of-${id}`, order: 0, icon: null, languages: ['en-US'], achievements: [], ...declared,
		client: { entry: 'client/index.js', pages: [], widgets: [], timelineButton: null, uses: [], coreApi: [], ...screen },
	};
}

type Server = {
	clients: ReturnType<typeof client>[];
	/** What the page was made with. The same, if it is not given */
	inPage?: ReturnType<typeof client>[];
	/** Instead of a declaration, what the kit makes of it */
	code?: Record<string, (host: Host) => Slots | Promise<Slots>>;
	words?: Record<string, object>;
	policies?: Record<string, boolean | number>;
	isVisitor?: boolean;
	isWithoutRealtime?: boolean;
	api?: Record<string, (params: any) => unknown>;
};

export async function openClient(server: Server) {
	vi.resetModules();
	const stream = new FakeStream();
	const suggestReload = vi.fn();
	const popup = vi.fn(() => ({ dispose: () => {} }));
	const os = { popup, confirm: vi.fn(async () => ({ canceled: false })), alert: vi.fn(async () => {}), toast: vi.fn() };
	const loaded: string[] = [];

	const api = vi.fn(async (endpoint: string, params: any) => {
		if (server.api?.[endpoint] != null) return server.api[endpoint](params);
		return { 'meta': { honiPlugClients: server.clients }, 'i/registry/get-all': {}, 'i': { policies: server.policies } }[endpoint];
	});

	vi.doMock('@/utility/misskey-api.js', () => ({ misskeyApi: api }));
	vi.doMock('@/stream.js', () => ({ useStream: () => stream }));
	vi.doMock('@/i.js', () => ({ $i: server.isVisitor ? null : reactive({ id: 'me', policies: server.policies ?? {} }), iAmAdmin: false, iAmModerator: false }));
	vi.doMock('@/accounts.js', () => ({ updateCurrentAccount: vi.fn() }));
	vi.doMock('@/instance.js', () => ({ instance: { honiPlugClients: server.inPage ?? server.clients, policies: server.policies ?? {} } }));
	vi.doMock('@/store.js', () => ({ store: { s: { realtimeMode: !server.isWithoutRealtime }, r: {} } }));
	vi.doMock('@/preferences.js', () => ({ prefer: { s: { pollingInterval: 3 }, r: {} } }));
	vi.doMock('@/os.js', () => os);
	vi.doMock('@/router.js', () => ({ mainRouter: { pushByPath: vi.fn() }, useRouter: () => ({ getCurrentFullPath: () => '/' }) }));
	vi.doMock('@/navbar.js', () => ({ navbarItemDef: reactive<Record<string, object>>({ notifications: { title: 'Notifications' }, games: { title: 'Games' }, support: { title: 'Support' } }) }));
	vi.doMock('@/utility/reload-suggest.js', () => ({ suggestReload }));
	vi.doMock('honiplug-kit/shared.js', () => ({ shared: {}, openScreen: (slots: Slots) => slots }));

	for (const { id, digest, client: { entry } } of [...server.clients, ...server.inPage ?? []]) {
		vi.doMock(`/honiplug-assets/${id}/${digest}/${entry}`, () => {
			loaded.push(id);
			return { default: server.code?.[id] ?? (() => ({})) };
		});
	}
	vi.stubGlobal('fetch', window.fetch = vi.fn(async (url: string) => ({ json: async () => server.words?.[url.split('/')[2]] ?? {} })) as never);

	const [plugins, slots, words, { navbarItemDef }] = await Promise.all([import('@/honiplug/plugins.js'), import('@/honiplug/slots.js'), import('@/honiplug/words.js'), import('@/navbar.js')]);
	return { ...plugins, ...slots, ...words, navbarItemDef, api, stream, suggestReload, os, loaded };
}
