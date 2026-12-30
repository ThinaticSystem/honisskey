/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 管理の画面の行に出す、状態の名前と色、注意の文

import type { Conflict } from './honiplug-plugins.placement.js';
import type { AdminPlugin, PluginState } from './honiplug-plugins.state.js';
import { titleKeyOfPage } from './honiplug-plugins.placement.js';
import { named } from './honiplug-plugins.review.js';
import { chosenName, pluginTitle } from '@/honiplug/texts.js';
import { i18n } from '@/i18n.js';

export function stateLabel(state: PluginState): string {
	const labels = i18n.ts._honiplug;
	return {
		removed: labels.statusRemoved,
		invalid: labels.statusInvalid,
		pending: labels.statusPending,
		changed: labels.statusChanged,
		preparing: labels.statusPreparing,
		retrying: labels.statusRetrying,
		missingConfig: labels.statusMissingConfig,
		badConfig: labels.statusBadConfig,
		failed: labels.statusFailed,
		off: labels.statusOff,
		running: labels.statusRunning,
	}[state];
}

/** 閉じた行でも分かる色（困っていない状態は null） */
export function toneOf(state: PluginState): 'error' | 'warn' | null {
	if (state === 'failed' || state === 'invalid') return 'error';
	return state === 'changed' || state === 'retrying' || state === 'missingConfig' || state === 'badConfig' ? 'warn' : null;
}

/** 注意の箱の行。わけと、することだけ（状態の名前は、行の右に出ている）。サーバーの文は英語のまま、そうと分かる形で出す */
export function noticeOf(plugin: AdminPlugin, state: PluginState, missing: readonly string[]): string[] {
	const labels = i18n.ts._honiplug;

	// サーバーの英語の文の代わりに、何が残っていて、何ができるかを言う
	if (state === 'removed') return [labels.removedNotice];

	if (state === 'changed') {
		const changed = plugin.approval?.changed ?? [];
		const parts = [...new Set(changed.map(key => named(labels._parts, key) ?? key))];
		return [
			labels.changedNotice,
			...(parts.length === 0 ? [] : [`${labels.changedParts}: ${parts.join(labels.listSeparator)}`]),
			...(plugin.changedFiles.length === 0 ? [] : [`${labels.changedFiles}: ${plugin.changedFiles.join(', ')}`]),
			...(changed.length > 0 && changed.every(key => key === 'version' || key === 'files' || key === 'componentSha256') ? [labels.declarationSame] : []),
		];
	}

	if (missing.length > 0 && (state === 'pending' || state === 'missingConfig')) {
		return [i18n.tsx._honiplug.missingSettings({ names: missing.join(labels.listSeparator) })];
	}

	return plugin.error != null ? [i18n.tsx._honiplug.serverMessage({ message: plugin.error })] : [];
}

/** 重なりの 1 件を、どのプラグインの何が重なっているかの文にする。plugins は一覧の全部 */
export function conflictLine(plugins: readonly AdminPlugin[], plugin: AdminPlugin, conflict: Conflict): string {
	const titleOf = (name: string) => pluginTitle(plugins.find(x => x.name === name)?.texts, name);

	/** ページの今の題。引けなければ path */
	const pageName = (path: string) => {
		const page = plugin.client?.pages.find(x => x.path === path);
		return chosenName(plugin.texts, page === undefined ? null : titleKeyOfPage(plugin, page)) ?? path;
	};

	switch (conflict.kind) {
		case 'path': return i18n.tsx._honiplug.pagePathTaken({ path: conflict.at, name: pageName(conflict.path), by: titleOf(conflict.by ?? '') });
		case 'core': return i18n.tsx._honiplug.pageOnCorePath({ path: conflict.at, name: pageName(conflict.path) });
		case 'pageName': return i18n.tsx._honiplug.sameNameOfPage({ name: conflict.word, by: conflict.by.map(titleOf).join(i18n.ts._honiplug.listSeparator) });
		case 'widgetName': return i18n.tsx._honiplug.sameNameOfWidget({ name: conflict.word, by: conflict.by.map(titleOf).join(i18n.ts._honiplug.listSeparator) });
	}
}
