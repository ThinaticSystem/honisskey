/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// admin/plugins/list の 1 件から、行に出す状態を決める（サーバーの problems はまだ 2 種類なので、残りはほかの欄から決める）

import type * as Misskey from 'misskey-js';

export type AdminPlugin = Misskey.entities.AdminPluginsListResponse[number];

export type PluginState =
	| 'removed' | 'invalid' | 'pending' | 'changed' | 'preparing' | 'retrying'
	| 'missingConfig' | 'badConfig' | 'failed' | 'off' | 'running';

export function stateOf(plugin: AdminPlugin): PluginState {
	if (!plugin.installed) return 'removed';
	if (plugin.declaration == null || plugin.approval == null) return 'invalid';
	if (plugin.approval.status === 'none') return 'pending';
	if (plugin.approval.status === 'changed') return 'changed';
	if (plugin.runtime.state === 'starting') return 'preparing';
	if (plugin.runtime.state === 'retrying') return 'retrying';
	if (plugin.runtime.state === 'halted' || plugin.runtime.state === 'unavailable') return 'failed';
	if (missingConfigOf(plugin).length > 0) return 'missingConfig';
	if (!plugin.configured) return 'badConfig';
	// 画面だけのプラグインは、有効でも runtime が off なので、enabled で決める
	return plugin.enabled ? 'running' : 'off';
}

/** 保存したデータを消せるのは、ファイルの無いものと、切ってあるもの（入っていて入のものは、サーバーが断る） */
export function canDeleteData(plugin: Pick<AdminPlugin, 'installed' | 'enabled'>): boolean {
	return !plugin.installed || !plugin.enabled;
}

/** 足りない設定の道筋 */
export function missingConfigOf(plugin: Pick<AdminPlugin, 'requirements'>): string[] {
	return (plugin.requirements ?? []).filter(x => x.required && !x.isSet).map(x => x.path);
}
