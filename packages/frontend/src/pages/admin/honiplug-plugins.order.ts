/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 管理の画面の「並び順」。admin/plugins/list から、並べる物と、今の順を決める所

import { arrangeNavigation } from '../../honiplug-navigation.js';
import type { NavigationPlace } from '../../honiplug-navigation.js';
import type { AdminPlugin } from './honiplug-plugins.state.js';

const navigationOf = (plugin: AdminPlugin) => plugin.client?.pages.find(x => x.navigation !== undefined)?.navigation;

/** 並び順に出すのは、承認済みで、ナビの項目かタイムラインのボタンを宣言した物（サーバーも、この全部を求める） */
export const isOrderable = (plugin: AdminPlugin): boolean => plugin.approval?.status === 'approved' && (navigationOf(plugin) !== undefined || plugin.client?.timelineButton !== undefined);

/** いま利用者の画面に出る順の、プラグインの名前。coreKeys は、本体のナビの鍵 */
export function currentOrderOf(plugins: readonly AdminPlugin[], coreKeys: readonly string[]): string[] {
	const places = new Map<string, NavigationPlace>(plugins.filter(isOrderable).map(plugin => [`honiplug:${plugin.name}`, {
		pluginId: plugin.name,
		index: 0,
		before: navigationOf(plugin)?.before,
		order: plugin.placement?.order,
	}]));
	return arrangeNavigation([...coreKeys, ...places.keys()], places).flatMap(key => {
		const place = places.get(key);
		return place === undefined ? [] : [place.pluginId];
	});
}

/** name を 1 つ前（-1）か後ろ（1）へ。端では動かない */
export function moved(names: readonly string[], name: string, step: -1 | 1): string[] {
	const from = names.indexOf(name);
	const to = from + step;
	if (from < 0 || to < 0 || to >= names.length) return [...names];
	const next = [...names];
	[next[from], next[to]] = [next[to], next[from]];
	return next;
}
