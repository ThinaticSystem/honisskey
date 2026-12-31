/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { watch } from 'vue';
import type { Setup } from 'honiplug-kit/plugin.js';
import { loadSettings } from '@/honiplug/settings.js';
import { closeNotice, notify } from '@/honiplug/notices.js';
import { declaredName } from '@/honiplug/names.js';
import { joinChannel } from '@/honiplug/channels.js';
import { assetUrl, checkList } from '@/honiplug/plugins.js';
import { titleOf, wordsAt } from '@/honiplug/words.js';
import type { Plugin } from '@/honiplug/plugins.js';
import type { Words } from '@/honiplug/words.js';
import { $i } from '@/i.js';
import * as os from '@/os.js';
import { prefer } from '@/preferences.js';
import { mainRouter } from '@/router.js';
import { store } from '@/store.js';
import { claimAchievement } from '@/utility/achievements.js';
import { misskeyApi } from '@/utility/misskey-api.js';

type Host = Parameters<Setup>[0];

const BUSY_GIVE_UP_MS = 8_000;

/** The server refuses with this before anything runs, so any request can be sent again */
const apiUnlessBusy = async (endpoint: string, params?: Record<string, unknown>): Promise<unknown> => {
	const started = performance.now();

	for (let wait = 100; ; wait = Math.min(wait * 2, 1_000)) {
		try {
			return await misskeyApi(endpoint as 'meta', params as never);
		} catch (err) {
			const isBusy = (err as { code?: string; } | null)?.code === 'HONIPLUG_BUSY';
			if (!isBusy || performance.now() - started + wait > BUSY_GIVE_UP_MS) {
				if (!store.s.realtimeMode) void checkList();
				// What the server answers is an object, and only the message of an Error is shown by MSIE
				throw err instanceof Error ? err : Object.assign(new Error(), err);
			}
			// Not all of them at the same time
			await new Promise(resolve => window.setTimeout(resolve, wait * (0.75 + Math.random() * 0.25)));
		}
	}
};

/** Dialogs draw MFM */
function asPlainMfm(text: string): string {
	return text === '' ? '' : `<plain>${text.replaceAll('</plain>', '<</plain><plain>/plain>')}</plain>`;
}

const plainDialog = ({ title, text }: { title?: string; text: string; }) => ({
	title: title == null ? undefined : asPlainMfm(title),
	text: asPlainMfm(text),
});

/** What a plugin gets: its own names are without the id of the plugin, and are put under it here */
export async function createHost(plugin: Plugin, words: Words): Promise<Host> {
	const { client, onStop } = plugin;
	const { id } = client;
	const settings = await loadSettings(client, onStop);

	return {
		id,
		title: titleOf(id),
		user: $i,
		policy: name => ($i?.policies as Record<string, boolean | number> | undefined)?.[declaredName(id, name)],
		t: (key, args = {}) => (wordsAt(words, key.split('.')) ?? key).replace(/\{(\w+)\}/g, (all, name) => Object.hasOwn(args, name) ? String(args[name]) : all),
		settings,
		onChange: callback => { onStop.push(watch([() => $i?.policies, settings], () => callback(), { deep: true })); },

		api: apiUnlessBusy as Host['api'],
		// The same as of notes, in composables/use-note-capture.ts
		pollingIntervalInMs: store.s.realtimeMode ? null : [0, 22_500, 15_000, 10_000][prefer.s.pollingInterval],
		stream: (channel, handlers) => joinChannel(id, channel, handlers, onStop),

		assetUrl: name => assetUrl(client, name),
		claimAchievement: name => void claimAchievement(declaredName(id, name) as never),
		navigate: path => mainRouter.pushByPath(path),

		toast: text => os.toast(text),
		alert: dialog => os.alert({ type: 'error', ...plainDialog(dialog) }),
		confirm: async ({ okText, cancelText, ...dialog }) => !(await os.confirm({ type: 'warning', okText, cancelText, ...plainDialog(dialog) })).canceled,

		notify: notice => notify(client, notice, onStop),
		closeNotice: tag => void closeNotice(client, tag),
		onStop: callback => { onStop.push(callback); },
	};
}
