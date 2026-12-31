/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, expect, test, vi } from 'vitest';
import type { Host } from 'honiplug-kit/plugin.js';
import { client, openClient } from './fakes.js';

type Shown = { title: string; tag: string; data: { userId: string; url: string; }; close: () => void; } & Record<string, unknown>;

let shown: Shown[] = [];
const worker = new EventTarget();

beforeEach(() => {
	shown = [];
	const registration = {
		showNotification: async (title: string, options: Shown) => {
			const notification: Shown = { ...options, title, close: () => { shown = shown.filter(x => x !== notification); } };
			shown.push(notification);
		},
		getNotifications: async ({ tag }: { tag?: string; } = {}) => shown.filter(x => tag == null || x.tag === tag),
	};
	vi.stubGlobal('Notification', Object.assign(() => {}, { permission: 'granted', maxActions: 2 }));
	Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: Object.assign(worker, { getRegistration: async () => registration }) });
	Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: vi.fn(), query: async () => ({ held: [] }) } });
});

async function openHost() {
	let host!: Host;
	const opened = await openClient({ clients: [client('mine', { client: { pages: [{ path: '/mine' }] } })], code: { mine: given => { host = given; return {}; } } });
	await opened.startHoniPlugs();
	return { ...opened, host };
}

/** As the service worker does */
function press(tag: string, action: string | null) {
	const postMessage = vi.fn();
	const event = Object.assign(new Event('message'), { data: { type: 'honiplug', tag, action }, ports: [{ postMessage }] });
	worker.dispatchEvent(event);
	return postMessage;
}

test('a press comes to the tab that showed it, and another does not answer', async () => {
	const { host } = await openHost();
	const onAction = vi.fn();
	await expect(host.notify({ title: 'Live', body: 'Ai', tag: 'live', actions: [{ action: 'stop', title: 'Stop' }], onAction })).resolves.toBe(true);
	expect(shown[0].data).toEqual({ type: 'honiplug', userId: 'me', url: '/mine' });

	expect(press('honiplug:another-tab:mine:live', null)).not.toHaveBeenCalled();
	expect(onAction).not.toHaveBeenCalled();

	expect(press(shown[0].tag, 'stop')).toHaveBeenCalledOnce();
	expect(onAction).toHaveBeenCalledWith('stop');
});

test('they are closed when the plugin stops', async () => {
	const { host, stream } = await openHost();
	await host.notify({ title: 'Live', body: '', tag: 'live' });
	stream.emit('honiPlugDisabled', { id: 'mine' });
	await vi.waitFor(() => expect(shown).toEqual([]));
});

test('one that stays is not shown where it can have no button to end it', async () => {
	vi.stubGlobal('Notification', Object.assign(() => {}, { permission: 'granted' }));
	const { host } = await openHost();
	await expect(host.notify({ title: 'Live', body: '', tag: 'live', sticky: true, actions: [{ action: 'stop', title: 'Stop' }] })).resolves.toBe(false);
});

test('what a tab that is gone has left is closed', async () => {
	const close = vi.fn();
	shown = [{ tag: 'honiplug:gone:mine:live', close } as never, { tag: 'achievement:notes1', close: () => { throw new Error('of core'); } } as never];
	await openHost();
	await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
});
