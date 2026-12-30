/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 管理の画面の、承認の前に読む「できること」。宣言（admin/plugins/list）を、項目と行にする所

import type { AdminPlugin } from './honiplug-plugins.state.js';
import bytes from '@/filters/bytes.js';
import { pluginText } from '@/honiplug/texts.js';
import { i18n } from '@/i18n.js';

type ReviewItem = { key: string; label: string; lines: string[]; };

/** ホストが決めた名前の訳語。知らない名前は null */
export const named = (names: Record<string, string>, key: string): string | null => Object.hasOwn(names, key) ? names[key] : null;

export function afterTurnOffLines(after: AdminPlugin['afterTurnOff']): string[] {
	if (after == null) return [];
	return [
		...after.endpoints.map(x => x.name),
		...after.timers.map(x => `${x.name} — ${i18n.tsx._honiplug.everySeconds({ n: x.intervalSec })}`),
		...after.events.map(name => named(i18n.ts._honiplug._coreEvents, name) ?? name),
	];
}

/** 承認の前に読む「できること」。空の項目は出さない（画面側のコードの有無と、どこで動くかは、いつも出す） */
export function reviewOf(plugin: AdminPlugin): ReviewItem[] {
	const labels = i18n.ts._honiplug;
	const { client, declaration, outbound, coreEvents, afterTurnOff } = plugin;
	const text = (...path: string[]) => pluginText(plugin.texts, path);
	const items: ReviewItem[] = [];
	const add = (key: string, label: string, lines: string[]) => {
		if (lines.length > 0) items.push({ key, label, lines });
	};

	add('digest', labels.digest, plugin.declarationDigest == null ? [] : [plugin.declarationDigest.slice(0, 16)]);
	add('code', labels.screenCode, client == null ? [i18n.ts.none] : [i18n.tsx._honiplug.files({ count: client.fileCount, size: bytes(client.totalBytes) })]);

	if (client?.load != null) {
		const time = (value: string | undefined) => named(labels._loadTimes, value ?? 'start') ?? value ?? 'start';
		add('load', labels.loadTime, [
			i18n.tsx._honiplug.loadSignedIn({ time: time(client.load.signedIn) }),
			i18n.tsx._honiplug.loadSignedOut({ time: time(client.load.signedOut) }),
		]);
	}

	if (client != null) {
		add('pages', labels.pages, client.pages.filter(x => !x.replace).map(x => x.path));
		add('replaced', labels.replacedPages, client.pages.filter(x => x.replace).map(x => x.path));
		add('timelineButton', labels.timelineButton, client.timelineButton === undefined ? [] : [text('title') ?? plugin.name]);
		// 名前はホストが決めた物。知らない名前はそのまま出す
		add('uses', labels.uses, client.uses.length === 0 ? [] : [
			client.uses.map(name => named(labels._uses, name.replace(/[:.]/g, '_')) ?? name).join(labels.listSeparator),
		]);
		add('coreApi', labels.coreApi, client.coreApi.length === 0 ? [] : [client.coreApi.join(', ')]);
	}

	add('outbound', labels.outbound, (outbound ?? []).flatMap(x => [
		x.sendsTo,
		...(x.secretsSentThere.length === 0 ? [] : [i18n.tsx._honiplug.secretsSent({ names: x.secretsSentThere.join(', ') })]),
	]));
	add('endpoints', labels.endpoints, (declaration?.endpoints ?? []).map(endpoint => `${endpoint.name} — ${endpoint.requireAdmin ? labels.adminOnly : endpoint.requireModerator ? labels.moderatorOnly : endpoint.requireCredential ? labels.loginRequired : labels.noLogin}`));
	add('userEvents', labels.userEvents, (declaration?.userEvents ?? []).map(x => x.name));
	add('policies', i18n.ts._role.policies, (declaration?.policies ?? []).map(x => text('policies', x.name) ?? x.name));
	add('permissions', labels.permissions, (declaration?.permissions ?? []).map(name => text('permissions', name) ?? name));
	add('readableSecrets', labels.secretReadByPlugin, (declaration?.secrets ?? []).filter(x => x.readable).map(x => x.path));
	add('logTypes', labels.moderationLogTypes, (declaration?.moderationLogTypes ?? []).map(name => text('moderationLogTypes', name) ?? name));
	add('achievements', labels.achievements, (declaration?.achievements ?? []).map(name => text('achievements', name, 'title') ?? name));
	// ホストが決めた出来事の名前は訳語で出す。知らない名前は、サーバーの英語の文のまま
	add('coreEvents', labels.coreEvents, (coreEvents ?? []).map(x => named(labels._coreEvents, x.name) ?? `${x.name}: ${x.receives}`));
	add('afterTurnOff', labels.afterTurnOff, afterTurnOffLines(afterTurnOff));

	return items;
}
