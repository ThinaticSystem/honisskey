/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Notifications of the device, through the service worker of the client. packages/sw/src/scripts/honiplug-notification.ts
// tells the tab that showed one what was pressed, or opens its page when the tab is gone

import type { Notice } from 'honiplug-kit/plugin.js';
import { titleOf } from '@/honiplug/words.js';
import type { PluginClient } from '@/honiplug/plugins.js';
import { $i } from '@/i.js';
import { genId } from '@/utility/id.js';

const TAB = genId();
const PREFIX = 'honiplug:';

const listeners = new Map<string, (action: string | null) => void>();
let isListening = false;

const tagOf = ({ id }: PluginClient, tag: string) => `${PREFIX}${TAB}:${id}:${tag}`;

function registration(): Promise<ServiceWorkerRegistration | undefined> {
	return 'serviceWorker' in navigator ? navigator.serviceWorker.getRegistration('/') : Promise.resolve(undefined);
}

function listen(): void {
	if (isListening) return;
	isListening = true;

	navigator.serviceWorker.addEventListener('message', ({ data, ports }) => {
		if (data?.type !== 'honiplug' || !listeners.has(data.tag)) return;
		// So that the worker knows which tab it is, and that it is there
		ports[0].postMessage(null);
		listeners.get(data.tag)!(data.action);
	});

	// A tab has a lock as long as it lives, also when it crashes
	void navigator.locks?.request(PREFIX + TAB, () => new Promise(() => {}));
	window.addEventListener('pagehide', () => { for (const tag of listeners.keys()) void close(tag); });
}

async function close(tag: string): Promise<void> {
	listeners.delete(tag);
	for (const notification of await (await registration())?.getNotifications({ tag }) ?? []) notification.close();
}

export async function notify(client: PluginClient, { title, body, tag, actions = [], sticky = false, path, onAction }: Notice, onStop: (() => void)[]): Promise<boolean> {
	// It is opened with the account that it was shown to
	if ($i == null || !('Notification' in window) || window.Notification.permission !== 'granted') return false;
	// Something that stays has to have a way to end it
	if (sticky && !((window.Notification as { maxActions?: number; }).maxActions! >= actions.length)) return false;
	const worker = await registration();
	if (worker == null) return false;

	listen();
	const fullTag = tagOf(client, tag);
	if (!listeners.has(fullTag)) onStop.push(() => void close(fullTag));
	listeners.set(fullTag, action => onAction?.(action));

	try {
		await worker.showNotification(title, {
			body,
			tag: fullTag,
			badge: '/static-assets/tabler-badges/bell.png',
			silent: sticky,
			requireInteraction: sticky,
			renotify: !sticky,
			actions,
			data: { type: 'honiplug', userId: $i.id, url: path ?? client.client.pages?.[0]?.path ?? '/' },
		} as NotificationOptions);
		return true;
	} catch (err) {
		console.error(`HoniPlug: failed to show a notification of ${titleOf(client.id)}:`, err);
		return false;
	}
}

export const closeNotice = (client: PluginClient, tag: string) => close(tagOf(client, tag));

/** Those of tabs that have crashed */
export async function closeAbandonedNotices(): Promise<void> {
	// Not there without HTTPS
	const held = (await navigator.locks?.query())?.held;
	if (held == null) return;

	for (const notification of await (await registration())?.getNotifications() ?? []) {
		const [, tab] = notification.tag.split(':');
		if (notification.tag.startsWith(PREFIX) && !held.some(({ name }) => name === PREFIX + tab)) notification.close();
	}
}
