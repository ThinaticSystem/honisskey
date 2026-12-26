/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 端末の通知の、実績の題。本体の名前は訳語から、プラグインの名前（<id>:<名前>）は、承認されて入の版の訳語の _manifest から
// 引けない名前は null（通知は「実績を獲得」だけになる）

import type { I18n } from '@@/js/i18n.js';
import type { Locale } from 'i18n';
import { cli } from '@/scripts/operations.js';
import { swLang } from '@/scripts/lang.js';

const PLUGIN_ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const DIGEST = /^[0-9a-f]{64}$/;

type Listed = { pluginClients?: { id: string; digest: string; state: string; }[]; };

export async function achievementTitle(i18n: I18n<Locale>, name: string): Promise<string | null> {
	const [id, local] = name.split(':');
	if (local === undefined) {
		const types: Record<string, { title: string; } | undefined> = i18n.ts._achievements._types;
		return Object.hasOwn(types, `_${name}`) ? types[`_${name}`]?.title ?? null : null;
	}

	try {
		const meta = await cli.request('meta', { detail: true }) as unknown as Listed;
		const client = meta.pluginClients?.find(x => x.id === id && x.state === 'on');
		if (client == null || !PLUGIN_ID.test(id) || !DIGEST.test(client.digest)) return null;

		for (const language of [await swLang.lang, 'en-US', 'ja-JP']) {
			const response = await fetch(`/plugin-assets/${id}/${client.digest}/locale/${encodeURIComponent(language)}.json`);
			const file = response.ok ? await response.json() as { _manifest?: { achievements?: Record<string, { title?: unknown; }>; }; } : null;
			const title = file?._manifest?.achievements?.[local]?.title;
			if (typeof title === 'string' && title !== '') return title;
		}
	} catch (err) {
		console.warn('interactive-ui: failed to read the words of the achievement:', name, err);
	}
	return null;
}
