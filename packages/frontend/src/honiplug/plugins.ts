/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The plugins that an admin has approved and enabled, and the life of their code in this tab.
// What the manifest declares is shown at once. Code is loaded after the client is shown, and only that of plugins which
// the server names in an answer of this start: the list in the page can be older than a revocation.

import { computed, effectScope, shallowReactive } from 'vue';
import { isSafeMode } from '@@/js/config.js';
import type { EffectScope } from 'vue';
import type * as Misskey from 'misskey-js';
import type { Setup } from 'honiplug-kit/plugin.js';
import type { Slots } from 'honiplug-kit/places/screen.js';
import { createHost } from '@/honiplug/host.js';
import { addAchievementsToCoreList, addPoliciesToCoreList } from '@/honiplug/core-lists.js';
import { closeAbandonedNotices } from '@/honiplug/notices.js';
import { startSlots } from '@/honiplug/slots.js';
import { loadWords } from '@/honiplug/words.js';
import { $i } from '@/i.js';
import { updateCurrentAccount } from '@/accounts.js';
import { instance } from '@/instance.js';
import { store } from '@/store.js';
import { useStream } from '@/stream.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { suggestReload } from '@/utility/reload-suggest.js';

export type PluginClient = Misskey.entities.MetaDetailed['honiPlugClients'][number];

export type Plugin = {
	client: PluginClient;
	state: 'declared' | 'loading' | 'running' | 'failed';
	slots: Slots;
	scope: EffectScope;
	onStop: (() => void)[];
};

const RETRY_IN_MS = 10_000;
const CONNECTION_WAIT_IN_MS = 1_000;
/** Everyone is told at once that permissions have changed */
const SPREAD_IN_MS = 5_000;

const listed = shallowReactive(new Map<string, Plugin>());

/** In the order that an admin chose */
export const plugins = computed(() => [...listed.values()].sort((a, b) => a.client.order - b.client.order || (a.client.id < b.client.id ? -1 : 1)));

export const assetUrl = ({ id, digest }: Pick<PluginClient, 'id' | 'digest'>, name: string) => `/honiplug-assets/${id}/${digest}/${name}`;

function adopt(clients: PluginClient[]): void {
	for (const [id, { client }] of listed) {
		if (!clients.some(x => x.id === id && x.digest === client.digest)) stop(id);
	}

	for (const client of clients) {
		if (!listed.has(client.id)) listed.set(client.id, shallowReactive({ client, state: 'declared', slots: {}, scope: effectScope(true), onStop: [] }));
	}
	addAchievementsToCoreList(clients);
}

const fetchClients = async () => (await misskeyApi('meta', { detail: true }) as Misskey.entities.MetaDetailed).honiPlugClients;

const sleep = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms));

let answered: Promise<void> | null = null;

/** Loads the code of a plugin, or of all. Does nothing for one that was loaded */
export async function loadPlugins(id?: string): Promise<void> {
	answered ??= fetchClients().then(adopt);

	try {
		await answered;
	} catch (err) {
		console.error('HoniPlug: failed to get the list of plugins:', err);
		answered = null;
		await sleep(RETRY_IN_MS);
		return loadPlugins(id);
	}

	await Promise.all(plugins.value.filter(({ client }) => id == null || client.id === id).map(run));
}

async function run(plugin: Plugin): Promise<void> {
	if (plugin.state !== 'declared') return;
	plugin.state = 'loading';
	const { client, scope } = plugin;

	try {
		const [{ openScreen, shared }, words] = await Promise.all([import('honiplug-kit/shared.js'), loadWords(client)]);
		(globalThis as { honiplugKit?: unknown; }).honiplugKit = shared;

		const { default: setup } = await import(/* @vite-ignore */ assetUrl(client, client.client.entry)) as { default: Setup; };
		const host = await createHost(plugin, words);
		if (!isListed(plugin)) return end(plugin);

		const screen = await setup(host);
		if (screen != null) plugin.slots = scope.run(() => openScreen(screen, host))!;
		plugin.state = 'running';
		// It was disabled while it started
		if (!isListed(plugin)) end(plugin);
	} catch (err) {
		console.error(`HoniPlug: failed to start "${client.id}":`, err);
		end(plugin);
		plugin.state = 'failed';
	}
}

const isListed = (plugin: Plugin) => listed.get(plugin.client.id) === plugin;

/** What a plugin throws here does not keep the rest from ending */
function end(plugin: Plugin): void {
	plugin.slots = {};
	for (const callback of [...plugin.onStop]) {
		try {
			callback();
		} catch (err) {
			console.error(`HoniPlug: "${plugin.client.id}" failed to stop:`, err);
		}
	}
	plugin.onStop.length = 0;
	plugin.scope.stop();
}

function stop(id: string): void {
	const plugin = listed.get(id);
	if (plugin == null) return;

	listed.delete(id);
	end(plugin);
	if (plugin.state !== 'declared') suggestReload();
}

/** Resolved when it is connected: what happens from then on is told */
function watchServer(): Promise<void> {
	// Without real time, as elsewhere in the client, nothing is told. `api` of the host asks when the server refuses something
	if (!store.s.realtimeMode) return Promise.resolve();
	const stream = useStream();

	stream.on('honiPlugDisabled', ({ id }) => stop(id));
	stream.on('honiPlugPoliciesChanged', () => window.setTimeout(readPolicies, Math.random() * SPREAD_IN_MS));
	stream.useChannel('main').on('honiPlugPoliciesChanged', readPolicies);

	return new Promise(resolve => {
		if (stream.state === 'connected') resolve();
		stream.on('_connected_', () => {
			resolve();
			// What happened between the answer and now was not told
			if (answered == null) return;
			void checkList();
			window.setTimeout(readPolicies, Math.random() * SPREAD_IN_MS);
		});
	});
}

let checking: Promise<void> | null = null;

/** Stops what the server does not name any more. Asked for again while it runs, it is the same */
export function checkList(): Promise<void> {
	return checking ??= stopUnlisted().finally(() => { checking = null; });
}

async function stopUnlisted(): Promise<void> {
	try {
		const clients = await fetchClients();
		for (const id of listed.keys()) if (!clients.some(client => client.id === id)) stop(id);
	} catch (err) {
		console.error('HoniPlug: failed to ask which plugins are left:', err);
		await sleep(RETRY_IN_MS);
		return stopUnlisted();
	}
}

function readPolicies(): void {
	misskeyApi('i').then(({ policies }) => updateCurrentAccount({ policies }), err => console.error('HoniPlug: failed to read the policies:', err));
}

/** Called once the client is shown. A page of a plugin loads it for visitors */
export async function startHoniPlugs(): Promise<void> {
	addPoliciesToCoreList();
	if (isSafeMode || (instance.honiPlugClients ?? []).length === 0) return;

	// The font of the client has only the icons that the client uses
	if (!import.meta.env.DEV) void import('@tabler/icons-webfont/dist/tabler-icons.min.css');
	adopt(instance.honiPlugClients);
	startSlots();
	if ($i == null) return;

	void closeAbandonedNotices();
	await Promise.race([watchServer(), sleep(CONNECTION_WAIT_IN_MS)]);
	await loadPlugins();
}
