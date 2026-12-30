/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 管理の画面（ロールとモデログ）が出す、プラグインの絵と言葉。どのプラグインが何をするのかは、ホストは知らない

import { fetchPluginTexts } from '@/honiplug/texts.js';
import type { PluginTexts } from '@/honiplug/texts.js';
import { iAmAdmin } from '@/i.js';
import { isRecord } from '@/utility/is-record.js';
import { misskeyApi } from '@/utility/misskey-api.js';

export type PluginWords = Readonly<{
	icon: string | null;
	texts: PluginTexts;
	/** モデログの種類。宣言（管理者だけ読める）か、訳語の _manifest.moderationLogTypes の鍵 */
	logTypes: readonly string[];
}>;

function logTypesOf(texts: PluginTexts, declared: readonly string[] | undefined): string[] {
	const named = Object.values(texts).flatMap(x => isRecord(x) && isRecord(x.moderationLogTypes) ? Object.keys(x.moderationLogTypes) : []);
	return [...new Set([...declared ?? [], ...named])];
}

/** 管理者は置いてある全部（admin/plugins/list）。ほかの人は、承認されて一覧（pluginClients）に出ている分 */
export async function loadPluginWords(): Promise<ReadonlyMap<string, PluginWords>> {
	const words = new Map<string, PluginWords>();

	try {
		if (iAmAdmin) {
			const plugins = await misskeyApi('admin/plugins/list', {});
			for (const plugin of plugins) {
				words.set(plugin.name, {
					icon: plugin.icon,
					texts: plugin.texts ?? {},
					logTypes: logTypesOf(plugin.texts ?? {}, plugin.declaration?.moderationLogTypes),
				});
			}
		} else {
			const meta = await misskeyApi('meta', { detail: true });
			await Promise.all((('pluginClients' in meta ? meta.pluginClients : null) ?? []).map(async client => {
				const texts = await fetchPluginTexts(client);
				words.set(client.id, { icon: client.icon ?? null, texts, logTypes: logTypesOf(texts, undefined) });
			}));
		}
	} catch (err) {
		// 引けなければ、呼ぶ側が鍵のまま出す
		console.warn('honiplug: failed to read the words of plugins:', err);
	}

	return words;
}
