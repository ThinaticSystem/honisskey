/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Notifications that a tab shows for a plugin. The other half is packages/frontend/src/honiplug/notices.ts

import * as Misskey from 'misskey-js';
import { cli, openClient } from '@/scripts/operations.js';
import { swLang } from '@/scripts/lang.js';

const ANSWER_WAIT_IN_MS = 500;

export type HoniPlugNotificationData = {
	type: 'honiplug';
	userId: string;
	url: string;
};

/** Every tab is told, as only the one that showed the notification knows it, and answers */
async function tellOwner(tag: string, action: string | null): Promise<WindowClient | null> {
	const tabs = await globalThis.clients.matchAll({ type: 'window', includeUncontrolled: true });

	return new Promise(resolve => {
		for (const tab of tabs) {
			const { port1, port2 } = new MessageChannel();
			port1.onmessage = () => resolve(tab);
			tab.postMessage({ type: 'honiplug', tag, action }, [port2]);
		}
		globalThis.setTimeout(() => resolve(null), ANSWER_WAIT_IN_MS);
	});
}

/** The tab to show. A button belongs to what the tab was doing, so without the tab it does nothing */
export async function pressHoniPlugNotification({ tag, data }: Notification, action: string): Promise<WindowClient | null> {
	const { userId, url } = data as HoniPlugNotificationData;
	const owner = await tellOwner(tag, action || null);

	if (action) return null;
	if (owner != null) return owner;
	return new URL(url, origin).origin === origin ? openClient('push', url, userId) : null;
}

/** The title of an achievement of a plugin, whose words are in its own files */
export async function honiPlugAchievementTitle(achievement: string): Promise<string> {
	const [id, name] = achievement.split(':');

	try {
		const { honiPlugClients } = await cli.request('meta', { detail: true }) as Misskey.entities.MetaDetailed;
		const { digest, languages } = honiPlugClients.find(client => client.id === id)!;
		const language = [await swLang.lang, 'en-US', 'ja-JP'].find(x => languages.includes(x)) ?? languages[0];

		const words = await fetch(`/honiplug-assets/${id}/${digest}/locale.${language}.json`).then(response => response.json());
		return words._manifest.achievements[name].title;
	} catch (err) {
		console.error('HoniPlug: failed to get the title of an achievement:', err);
		return achievement;
	}
}
