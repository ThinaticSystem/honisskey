/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What a plugin says in its locale files. In `_manifest` are the words for what its manifest declares

import { shallowReactive } from 'vue';
import { lang } from '@@/js/config.js';
import { assetUrl, plugins } from '@/honiplug/plugins.js';
import { iAmAdmin } from '@/i.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import type { PluginClient } from '@/honiplug/plugins.js';

export type Words = { [key: string]: Words | string; };

/** `_manifest` by the id of the plugin */
const said = shallowReactive(new Map<string, Words>());
const loading = new Map<string, Promise<Words>>();
let isAskedAsAdmin = false;

export function pickLanguage(languages: string[]): string | undefined {
	return [lang, 'en-US', 'ja-JP'].find(language => languages.includes(language)) ?? languages[0];
}

/** An object is made of words that can be anything, so it is only looked into for keys of its own */
export function wordsAt(words: Words | undefined, path: string[]): string | null {
	let found: Words | string | undefined = words;
	for (const key of path) found = typeof found === 'object' && Object.hasOwn(found, key) ? found[key] : undefined;
	return typeof found === 'string' && found !== '' ? found : null;
}

export function loadWords(client: PluginClient): Promise<Words> {
	const url = assetUrl(client, `locale.${pickLanguage(client.languages)}.json`);
	const known = loading.get(url);
	if (known != null) return known;

	const promise = (async () => {
		const words = client.languages.length === 0 ? {} : await window.fetch(url).then(response => response.json()) as Words;
		said.set(client.id, (words._manifest ?? {}) as Words);
		return words;
	})();

	loading.set(url, promise);
	return promise;
}

/** Of plugins that have no screen, or are off, too. The server tells admins only */
async function askAsAdmin(): Promise<void> {
	if (isAskedAsAdmin || !iAmAdmin) return;
	isAskedAsAdmin = true;

	for (const { id, texts } of await misskeyApi('admin/honiplug/list')) {
		const language = pickLanguage(Object.keys(texts));
		if (language != null && !said.has(id)) said.set(id, texts[language] as Words);
	}
}

/** What a plugin says about something in its manifest. Reactive: null until its words are here */
export function wordsOf(id: string, ...path: string[]): string | null {
	const words = said.get(id);
	if (words == null) {
		const plugin = plugins.value.find(({ client }) => client.id === id);
		(plugin == null ? askAsAdmin() : loadWords(plugin.client)).catch(err => console.error(`HoniPlug: failed to get the words of "${id}":`, err));
	}
	return wordsAt(words, path);
}

export const titleOf = (id: string): string => wordsOf(id, 'title') ?? id;
