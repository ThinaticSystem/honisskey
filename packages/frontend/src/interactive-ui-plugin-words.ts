/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// サーバーに置いたプラグインの絵と言葉（訳語の _manifest）。管理の一覧・ロールの画面・モデログが使う
// 言葉は文字としてだけ描く（HTML にしない）。どのプラグインが何をするのかは、ホストは知らない

import { lang } from '@@/js/config.js';
import type * as Misskey from 'misskey-js';
import { iAmAdmin } from '@/i.js';
import { i18n } from '@/i18n.js';
import { interactiveUiFromServer } from '@/interactive-ui.js';
import { misskeyApi } from '@/utility/misskey-api.js';

export type PluginTexts = Readonly<Record<string, unknown>>;

export type PluginWords = Readonly<{
	icon: string | null;
	/** 言語ごとの _manifest */
	texts: PluginTexts;
	/** モデログの種類。宣言（管理者だけ読める）か、訳語の _manifest.moderationLogTypes の鍵 */
	logTypes: readonly string[];
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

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

/**
 * モデログの updatePlugin の行の文。done は見出し（したこと）、target はその後ろの「名前 v版」（設定の変更は、項目の名前も）。
 * 名前と項目の見出しは、引けなければ id と道筋のまま
 */
export function pluginChangeOf(info: Extract<Misskey.entities.ModerationLog, { type: 'updatePlugin' }>['info'], words: ReadonlyMap<string, PluginWords> | undefined): { done: string; target: string; } {
	const labels = i18n.ts._interactiveUiPlugins;
	const texts = words?.get(info.pluginName)?.texts;
	const approvedAndEnabled = info.changes.includes('approve') && info.changes.includes('enable');
	const done = info.changes.flatMap(change => {
		if (change === 'approve' && approvedAndEnabled) return [labels._changes.approveAndEnable];
		if (change === 'enable' && approvedAndEnabled) return [];
		return [labels._changes[change]];
	}).join(labels.listSeparator);
	const name = `${pluginText(texts, ['title']) ?? info.pluginName}${info.version == null ? '' : ` v${info.version}`}`;
	const paths = info.changes.includes('config') ? info.configPaths ?? [] : [];
	const names = paths.map(path => pluginText(texts, ['config', path, 'title']) ?? path).join(labels.listSeparator);
	return { done, target: names === '' ? name : i18n.tsx._interactiveUiPlugins.pluginChange({ name, names }) };
}

function logTypesOf(texts: PluginTexts, declared: readonly string[] | undefined): string[] {
	const named = Object.values(texts).flatMap(x => isRecord(x) && isRecord(x.moderationLogTypes) ? Object.keys(x.moderationLogTypes) : []);
	return [...new Set([...declared ?? [], ...named])];
}

/** 承認された版の訳語の _manifest（言語ごと） */
export async function fetchPluginTexts(id: string, digest: string): Promise<PluginTexts> {
	const texts: Record<string, unknown> = {};
	await Promise.all(LANGUAGES.map(async language => {
		const response = await window.fetch(`/plugin-assets/${id}/${digest}/locale/${encodeURIComponent(language)}.json`, { signal: AbortSignal.timeout(WORDS_WAIT_IN_MS) });
		const file: unknown = response.ok ? await response.json() : null;
		if (isRecord(file) && isRecord(file._manifest)) texts[language] = file._manifest;
	}));
	return texts;
}

/** 管理者は置いてある全部（admin/plugins/list）。ほかの人は、承認されて一覧（pluginClients）に出ている分 */
export async function loadPluginWords(): Promise<ReadonlyMap<string, PluginWords>> {
	const words = new Map<string, PluginWords>();
	if (!interactiveUiFromServer) return words;

	try {
		if (iAmAdmin) {
			const plugins = await misskeyApi('admin/plugins/list' as 'meta', {}) as unknown as { name: string; icon: string | null; texts: PluginTexts | null; declaration: { moderationLogTypes?: string[]; } | null; }[];
			for (const plugin of plugins) words.set(plugin.name, { icon: plugin.icon, texts: plugin.texts ?? {}, logTypes: logTypesOf(plugin.texts ?? {}, plugin.declaration?.moderationLogTypes) });
		} else {
			const meta = await misskeyApi('meta', { detail: true }) as unknown as { pluginClients?: { id: string; digest: string; icon?: string; }[]; };
			await Promise.all((meta.pluginClients ?? []).map(async client => {
				const texts = await fetchPluginTexts(client.id, client.digest);
				words.set(client.id, { icon: client.icon ?? null, texts, logTypes: logTypesOf(texts, undefined) });
			}));
		}
	} catch (err) {
		// 引けなければ、呼ぶ側が鍵のまま出す
		console.warn('interactive-ui: failed to read the words of plugins:', err);
	}
	return words;
}
