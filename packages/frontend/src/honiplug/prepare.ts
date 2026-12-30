/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { shallowRef } from 'vue';
import { isSafeMode } from '@@/js/config.js';
import type { ShallowRef } from 'vue';
import type { PluginClient } from '@/honiplug/client-list.js';
import type { PluginTexts } from '@/honiplug/texts.js';
import { assetUrl, embeddedList, fetchList, isUsable, loadTimeOf } from '@/honiplug/client-list.js';
import { fetchPluginTexts } from '@/honiplug/texts.js';

// 起こす前に取っておく物（一覧・訳語・ライブラリ・アイコン・入口の file）。プラグインの code は動かさない

/** 取り直しから起こすまでの期限。過ぎたら、決まっていないページは「読み込めません」にする */
export const LAUNCH_DEADLINE_MS = 5_000;

export type Prepared = Readonly<{
	/** 文書に埋まった一覧 */
	embedded: readonly PluginClient[];
	/** 取り直しと訳語を打ち切る合図。期限は、launch.ts が数え始める */
	deadline: AbortController;
	fetched: Promise<PluginClient[] | null>;
	words: (client: PluginClient) => Promise<PluginTexts>;
	loadLibrary: () => Promise<void>;
	icons: () => Promise<void>;
}>;

// 本体のアイコンフォントは、本体で使っているアイコンだけのサブセット。プラグインが指定するアイコン（一覧・ページ・ナビゲーションバー・メニュー・画面の中）も出せるよう、全てのアイコンのCSSを読み込む
async function loadAllIcons(): Promise<void> {
	if (!import.meta.env.DEV) await import('@tabler/icons-webfont/dist/tabler-icons.min.css');
}

let prepared: Prepared | null = null;

/**
 * 取り直しを出し、埋まった一覧の訳語・ライブラリ・入口を、同時に取り始める。入口は取るだけで、動かさない（modulepreload）
 * プラグインのないサーバーとセーフモードでは、何もしない（要求も読み込みも増やさない）
 */
export function preparePlugins(): Prepared | null {
	if (prepared != null) return prepared;
	if (isSafeMode) return null;

	const embedded = embeddedList();
	if (embedded.length === 0) return null;

	const deadline = new AbortController();
	const fetchedWords = new Map<string, Promise<PluginTexts>>();
	const words = (client: PluginClient): Promise<PluginTexts> => {
		const key = assetUrl(client, '');
		const fetching = fetchedWords.get(key) ?? fetchPluginTexts(client, AbortSignal.timeout(LAUNCH_DEADLINE_MS)).catch(err => {
			console.warn('Failed to read the words of honiplug plugin:', client.id, err);
			return {};
		});
		fetchedWords.set(key, fetching);
		return fetching;
	};

	let library: Promise<void> | null = null;
	const loadLibrary = (): Promise<void> => {
		// 束は、読み込むときにライブラリを受け取る
		library ??= import('honiplug-client/host/misskey.library.js').then(module => {
			(globalThis as { honiplugLibrary?: unknown; }).honiplugLibrary = module;
		});
		return library;
	};

	// 利用者の時計に依らないよう、文書の古さは見ずに、いつも取り直す
	const fetched = fetchList(deadline.signal);

	let loadingIcons: Promise<void> | null = null;
	const icons = (): Promise<void> => {
		loadingIcons ??= loadAllIcons().catch(err => console.error('Failed to load icons for honiplug plugins:', err));
		return loadingIcons;
	};

	// 起動の時に読むプラグインだけ、先に取る。ほかは、読む時まで何も取らない
	for (const client of embedded.filter(x => loadTimeOf(x) === 'start')) {
		void icons();
		void words(client);
		if (!isUsable(client)) continue;

		const preload = window.document.createElement('link');
		preload.rel = 'modulepreload';
		preload.href = assetUrl(client, client.entry);
		window.document.head.appendChild(preload);

		// 失敗は、起こすときに見る
		loadLibrary().catch(() => {});
	}

	prepared = { embedded, deadline, fetched, words, loadLibrary, icons };
	return prepared;
}

/** 訳語。届くまでは、id を題にする。読むたびに呼べば、届いた後の文になる */
export function createWordsReader(ready: Prepared): (client: PluginClient) => PluginTexts {
	const refs = new Map<string, ShallowRef<PluginTexts | null>>();
	return (client) => {
		const key = assetUrl(client, '');
		let words = refs.get(key);
		if (words == null) {
			const added = shallowRef<PluginTexts | null>(null);
			refs.set(key, added);
			void ready.words(client).then(value => added.value = value);
			words = added;
		}

		return words.value ?? {};
	};
}
