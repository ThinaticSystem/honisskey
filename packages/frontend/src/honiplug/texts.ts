/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// サーバーに置いたプラグインの言葉（訳語の _manifest）。言葉は文字としてだけ描く（HTML にしない）

import { lang } from '@@/js/config.js';
import { assetUrl } from '@/honiplug/client-list.js';
import { isRecord } from '@/utility/is-record.js';

/** 言語ごとの _manifest */
export type PluginTexts = Readonly<Record<string, unknown>>;

const LANGUAGES = [...new Set([lang, 'en-US', 'ja-JP'])];
/** 訳語の file の返事を、これより長くは待たない */
const WORDS_WAIT_IN_MS = 5_000;

/** texts（言語ごとの _manifest）から、path の文。言語は、いまの言語・en-US・ja-JP の順。無ければ null */
export function pluginText(texts: PluginTexts | null | undefined, path: readonly string[]): string | null {
	for (const language of LANGUAGES) {
		let at: unknown = texts?.[language];
		for (const key of path) at = isRecord(at) && Object.hasOwn(at, key) ? at[key] : undefined;
		if (typeof at === 'string' && at !== '') return at;
	}
	return null;
}

/** 表示名。読めなければ id */
export const pluginTitle = (texts: PluginTexts | null | undefined, id: string): string => pluginText(texts, ['title']) ?? id;

/** ページやウィジェットの、選ばれた題の文（key は `_manifest.names` の鍵）。鍵が無いか、文が引けなければ null */
export const chosenName = (texts: PluginTexts | null | undefined, key: string | null | undefined): string | null =>
	key == null ? null : pluginText(texts, ['names', key]);

/** 承認された版の訳語の _manifest。いまの言語の file だけを読む（無い言葉は、サーバーが en-US や ja-JP で埋めている） */
export async function fetchPluginTexts(
	client: Readonly<{ id: string; digest: string; }>,
	signal: AbortSignal = AbortSignal.timeout(WORDS_WAIT_IN_MS),
): Promise<PluginTexts> {
	const response = await window.fetch(assetUrl(client, `locale/${encodeURIComponent(lang)}.json`), { signal });
	const file: unknown = response.ok ? await response.json() : null;
	return isRecord(file) && isRecord(file._manifest) ? { [lang]: file._manifest } : {};
}
