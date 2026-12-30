/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// モデログの updatePlugin（管理者がしたプラグインの操作）を、文にする所

import type * as Misskey from 'misskey-js';
import type { PluginWords } from './honiplug-words.js';
import { chosenName, pluginText, pluginTitle } from '@/honiplug/texts.js';
import type { PluginTexts } from '@/honiplug/texts.js';
import { i18n } from '@/i18n.js';

type ChosenPlacement = Readonly<{ pages?: Readonly<Record<string, string>>; titles?: Readonly<Record<string, string>>; }>;

/** 選び直しで変わった物ごとに、何を選んだか。選んでいない側は「デフォルト」 */
function placementChangesOf({ before, after }: Readonly<{ before: ChosenPlacement; after: ChosenPlacement; }>, texts: PluginTexts | undefined): string[] {
	const changed = (group: keyof ChosenPlacement) => [...new Set([...Object.keys(before[group] ?? {}), ...Object.keys(after[group] ?? {})])]
		.map(key => ({ key, from: before[group]?.[key], to: after[group]?.[key] }))
		.filter(x => x.from !== x.to);

	const word = (key: string | undefined) => key === undefined ? i18n.ts.default : chosenName(texts, key) ?? key;

	return [
		...changed('pages').map(({ key, from, to }) => i18n.tsx._honiplug.changeOfChoice({
			what: i18n.tsx._honiplug.pathOfPage({ path: key }),
			from: from ?? i18n.ts.default,
			to: to ?? i18n.ts.default,
		})),
		...changed('titles').map(({ key, from, to }) => {
			const [kind, ...rest] = key.split(':');
			const target = rest.join(':');
			const what = kind === 'page' ? i18n.tsx._honiplug.nameOfPage({ path: target }) : i18n.tsx._honiplug.nameOfWidget({ name: target });
			return i18n.tsx._honiplug.changeOfChoice({ what, from: word(from), to: word(to) });
		}),
	];
}

/**
 * モデログの updatePlugin の行の文。done は見出し（したこと）、target はその後ろの「名前 v版」（設定の変更は項目の名前、選び直しは選んだ物も）。
 * chosen は、選び直した物の 1 件ずつの文（行は切れるので、開いた中にも出す）。
 * 名前と項目の見出しは、引けなければ id と道筋のまま
 */
export function pluginChangeOf(
	info: Extract<Misskey.entities.ModerationLog, { type: 'updatePlugin' }>['info'],
	words: ReadonlyMap<string, PluginWords> | undefined,
): { done: string; target: string; chosen: string[]; } {
	const labels = i18n.ts._honiplug;
	const texts = words?.get(info.pluginName)?.texts;

	const approvedAndEnabled = info.changes.includes('approve') && info.changes.includes('enable');
	const done = info.changes.flatMap(change => {
		if (change === 'approve' && approvedAndEnabled) return [labels._changes.approveAndEnable];
		if (change === 'enable' && approvedAndEnabled) return [];
		return [labels._changes[change]];
	}).join(labels.listSeparator);

	const name = `${pluginTitle(texts, info.pluginName)}${info.version == null ? '' : ` v${info.version}`}`;

	const paths = info.changes.includes('config') ? info.configPaths ?? [] : [];
	const chosen = info.placement === undefined ? [] : placementChangesOf(info.placement, texts);
	const names = [...paths.map(path => pluginText(texts, ['config', path, 'title']) ?? path), ...chosen].join(labels.listSeparator);

	return { done, target: names === '' ? name : i18n.tsx._honiplug.pluginChange({ name, names }), chosen };
}
