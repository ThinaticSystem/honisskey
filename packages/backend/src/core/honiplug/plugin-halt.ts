/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The words about a plugin that is not run because it kept failing: what is kept and shown of the reason, and the
// notification to administrators. The notification is written in the reader's language from the locale files of core.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { load as loadYaml } from 'js-yaml';
import { languages } from 'i18n/const';
import { BUDGET } from './plugin-budget.js';
import { oneLine } from './plugin-log.js';

/** One line that the database can store, cut at a length; a plugin chooses a part of `text` */
export const haltReason = (text: string): string => oneLine(text, BUDGET.halt.reasonChars - 1).replace(/\p{Surrogate}/gu, '\uFFFD');

type Words = { _notification?: { pluginHaltedHeader?: string; pluginHaltedBody?: string } };

/** The words of one locale file of core; none when there is no such file */
async function wordsOf(rootDir: string, language: string): Promise<NonNullable<Words['_notification']>> {
	try {
		return (loadYaml(await readFile(join(rootDir, 'locales', `${language}.yml`), 'utf8')) as Words | null)?._notification ?? {};
	} catch {
		return {};
	}
}

/**
 * The notification of a halt in `lang`, or in ja-JP where that has no words for it. The body is shown as MFM:
 * what the plugin had a part in is set where nothing of it is read as markup, a mention or a link
 */
export async function haltNotice(rootDir: string, lang: string | null, plugin: string, reason: string): Promise<{ header: string; body: string }> {
	// The language is of a user's choosing and becomes a file name
	const language = (languages as readonly string[]).includes(lang ?? '') ? lang! : 'ja-JP';
	const [own, base] = await Promise.all([wordsOf(rootDir, language), wordsOf(rootDir, 'ja-JP')]);
	const shown = oneLine(reason, BUDGET.halt.noticeChars).replace(/\p{Surrogate}/gu, '\uFFFD').replace(/<\/?plain>/gi, ' ');
	return {
		header: own.pluginHaltedHeader || base.pluginHaltedHeader || 'A plugin was stopped',
		body: (own.pluginHaltedBody || base.pluginHaltedBody || '{name}: {reason}')
			.replace(/\{(name|reason)\}/g, (_, key) => key === 'name' ? plugin : `<plain>${shown}</plain>`),
	};
}
