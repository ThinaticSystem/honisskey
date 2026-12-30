/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import type { Words } from '@/honiplug/words.js';
import { pickLanguage, wordsAt } from '@/honiplug/words.js';

type Plugin = Misskey.entities.HoniPlugForAdmin;

/** What a plugin says about something in its manifest, from the list that the page shows */
export function wordOf({ texts }: Plugin, ...path: string[]): string | null {
	const language = pickLanguage(Object.keys(texts));
	return language == null ? null : wordsAt(texts[language] as Words, path);
}

export const titleOf = (plugin: Plugin): string => wordOf(plugin, 'title') ?? plugin.id;
