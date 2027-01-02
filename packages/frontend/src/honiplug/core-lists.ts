/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Core has lists of names that are known when it is built. What plugins add is put into them, as the server does with its
// own, so that core needs no other place to look at

import * as Misskey from 'misskey-js';
import { char2fluentEmojiFilePath } from '@@/js/emoji-base.js';
import { assetUrl } from '@/honiplug/plugins.js';
import { declaredName, parseDeclaredName } from '@/honiplug/names.js';
import { wordsOf } from '@/honiplug/words.js';
import { i18n } from '@/i18n.js';
import { instance } from '@/instance.js';
import { ACHIEVEMENT_BADGES, ACHIEVEMENT_TYPES } from '@/utility/achievements.js';
import type { PluginClient } from '@/honiplug/plugins.js';

function addMissing(list: readonly string[], names: string[]): void {
	(list as string[]).push(...names.filter(name => !list.includes(name)));
}

export function addAchievementsToCoreList(clients: PluginClient[]): void {
	for (const client of clients) {
		for (const { name, icon, background, frame } of client.achievements) {
			addMissing(ACHIEVEMENT_TYPES, [declaredName(client.id, name)]);
			(ACHIEVEMENT_BADGES as Record<string, object>)[declaredName(client.id, name)] = {
				img: icon.type === 'emoji' ? char2fluentEmojiFilePath(icon.emoji) : assetUrl(client, icon.src),
				bg: background == null ? null : `linear-gradient(0deg, ${background.join(', ')})`,
				frame,
			};
		}
	}
}

/** Of every plugin on the server: those that have no screen, or are off, too */
export function addPoliciesToCoreList(): void {
	addMissing(Misskey.rolePolicies, Object.keys(instance.policies ?? {}).filter(name => parseDeclaredName(name) != null));
}

export function achievementWords(type: string): { title: string; description: string; flavor?: string; } {
	const declared = parseDeclaredName(type);
	if (declared == null) return i18n.ts._achievements._types[`_${type}` as keyof typeof i18n.ts._achievements._types];

	const say = (word: string) => wordsOf(declared.id, 'achievements', declared.name, word);
	return { title: say('title') ?? type, description: say('description') ?? '', flavor: say('flavor') ?? undefined };
}

export function moderationLogTitle(type: string): string {
	const declared = parseDeclaredName(type);
	if (declared == null) return i18n.ts._moderationLogTypes[type as keyof typeof i18n.ts._moderationLogTypes];
	return wordsOf(declared.id, 'moderationLogTypes', declared.name) ?? type;
}
