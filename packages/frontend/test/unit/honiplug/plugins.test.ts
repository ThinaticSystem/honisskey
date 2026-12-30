/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { defineComponent, nextTick, onScopeDispose, watch } from 'vue';
import { client, openClient } from './fakes.js';

const Part = defineComponent({ template: '' });

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('loading of plugins', () => {
	test('a server without plugins is asked for nothing', async () => {
		const { startPlugins, api, os } = await openClient({ clients: [] });
		await startPlugins();

		expect(api).not.toHaveBeenCalled();
		expect(os.popup).not.toHaveBeenCalled();
	});

	test('runs only what the server names now, not what is still in an old page', async () => {
		const { startPlugins, plugins, loaded } = await openClient({
			inPage: [client('revoked'), client('mine')],
			clients: [client('mine')],
		});
		await startPlugins();

		expect(loaded).toEqual(['mine']);
		expect(plugins.value.map(plugin => plugin.client.id)).toEqual(['mine']);
	});

	test('a visitor loads a plugin where it is opened', async () => {
		const { startPlugins, loadPlugins, api, loaded } = await openClient({ isVisitor: true, clients: [client('mine'), client('other')] });
		await startPlugins();
		expect(api).not.toHaveBeenCalled();
		expect(loaded).toEqual([]);

		await loadPlugins('mine');
		expect(loaded).toEqual(['mine']);
	});

	test('one that fails does not keep the others from showing, in the order of the admin', async () => {
		const onStop = vi.fn();
		const { startPlugins, plugins, filled } = await openClient({
			clients: [client('first', { order: 2 }), client('broken', { order: 1 }), client('second', { order: 0 })],
			code: {
				first: () => ({ settings: Part }),
				broken: host => { host.onStop(onStop); throw new Error('broken'); },
				second: async () => ({ settings: Part }),
			},
		});
		await startPlugins();

		expect(filled('settings').map(({ id }) => id)).toEqual(['second', 'first']);
		expect(plugins.value.map(plugin => plugin.state)).toEqual(['running', 'failed', 'running']);
		expect(onStop).toHaveBeenCalledOnce();
	});
});

describe('a plugin that is disabled while it runs', () => {
	async function openOne() {
		const onStop = vi.fn();
		const onDispose = vi.fn();
		const server = {
			clients: [client('mine'), client('other')],
			code: {
				mine: (host: any) => {
					host.onStop(() => { throw new Error('in a callback'); });
					host.onStop(onStop);
					onScopeDispose(onDispose);
					host.stream('news', {});
					return { persistent: Part };
				},
				other: () => ({ persistent: Part }),
			},
		};
		const opened = await openClient(server);
		await opened.startPlugins();
		return { ...opened, server, onStop, onDispose };
	}

	test('stops at once, and leaves the others', async () => {
		const { stream, filled, onStop, onDispose, suggestReload } = await openOne();
		expect(filled('persistent')).toHaveLength(2);

		stream.emit('pluginDisabled', { id: 'mine' });

		expect(filled('persistent').map(({ id }) => id)).toEqual(['other']);
		expect(onStop).toHaveBeenCalledOnce();
		expect(onDispose).toHaveBeenCalledOnce();
		expect(stream.channels.find(({ channel }) => channel === 'mine:news')?.isLeft).toBe(true);
		expect(suggestReload).toHaveBeenCalledOnce();
	});

	test('stops after a reconnection, when it was disabled in between', async () => {
		const { stream, server, filled, onStop } = await openOne();

		server.clients = [server.clients[1]];
		stream.emit('_connected_');

		await vi.waitFor(() => expect(onStop).toHaveBeenCalledOnce());
		expect(filled('persistent').map(({ id }) => id)).toEqual(['other']);
	});

	test('stops when the server refuses it, for a user without real time', async () => {
		const onStop = vi.fn();
		const server = {
			isWithoutRealtime: true,
			clients: [client('mine')],
			code: { mine: (host: any) => { host.onStop(onStop); setTimeout(() => host.api('mine/list').catch(() => {})); return {}; } },
			api: { 'mine/list': () => { server.clients = []; throw Object.assign(new Error(), { code: 'PLUGIN_UNAVAILABLE' }); } },
		};
		const { startPlugins, plugins, stream } = await openClient(server);
		await startPlugins();

		await vi.waitFor(() => expect(onStop).toHaveBeenCalledOnce());
		expect(plugins.value).toEqual([]);
		expect(stream.channels).toEqual([]);
	});

	test('ends when it comes to the end of a slow start', async () => {
		let finish = (_: object) => {};
		const onStop = vi.fn();
		const { startPlugins, plugins, stream } = await openClient({
			clients: [client('slow')],
			code: { slow: host => { host.onStop(onStop); return new Promise(resolve => { finish = resolve; }); } },
		});
		const started = startPlugins();
		await vi.waitFor(() => expect(plugins.value[0].state).toBe('loading'));
		await vi.waitFor(() => expect(finish).toHaveLength(1));

		stream.emit('pluginDisabled', { id: 'slow' });
		finish({ persistent: Part });
		await started;

		expect(onStop).toHaveBeenCalledOnce();
		expect(plugins.value).toEqual([]);
	});
});

test('what a plugin watches ends with it', async () => {
	const seen: unknown[] = [];
	const { startPlugins, stream } = await openClient({
		clients: [client('mine', { userSettings: { properties: { size: { default: 1 } } } })],
		code: { mine: host => { watch(() => host.settings.size, size => seen.push(size)); return {}; } },
	});
	await startPlugins();

	stream.tell('registryUpdated', { scope: ['client', 'honiplug', 'mine'], key: 'size', value: 2 });
	await nextTick();
	expect(seen).toEqual([2]);

	stream.emit('pluginDisabled', { id: 'mine' });
	stream.tell('registryUpdated', { scope: ['client', 'honiplug', 'mine'], key: 'size', value: 3 });
	await nextTick();
	expect(seen).toEqual([2]);
});
