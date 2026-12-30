/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { shallowReactive, shallowRef, watch } from 'vue';
import { isSafeMode } from '@@/js/config.js';
import type { SearchIndexItem } from '@/utility/inapp-search.js';

// host.settings: 「設定 → HoniPlug」の、プラグインごとのページの中身と、設定の検索に出す項目

/** 設定の面の項目1つ（設定の検索の索引に足す） */
type SettingsItem = {
	/** 面の中で重ならない鍵 */
	key: string;
	label: string;
	/** 探す文（説明） */
	texts: readonly string[];
	/** 外側の項目の鍵 */
	parent?: string;
};

export type SettingsPart = {
	/** コンテナに描画し、取り外す関数を返す。marked は、検索の結果から開いたときに示す項目の鍵 */
	mount: (container: Element, marked?: string | null) => () => void;
	items?: readonly SettingsItem[];
};

/** 「設定 → HoniPlug」にページを持つプラグイン（登録した順） */
export const pluginSettings = shallowRef<readonly {
	id: string;
	title: string;
	parts: readonly SettingsPart[];
}[]>([]);

/** 「設定 → HoniPlug」の、このプラグインの表示名の節の中に描画するものを足す。返るのは、外す関数 */
export function registerSettings(id: string, title: string, part: SettingsPart): () => void {
	const listed = pluginSettings.value.find(x => x.id === id);
	pluginSettings.value = listed == null
		? [...pluginSettings.value, { id, title, parts: [part] }]
		: pluginSettings.value.map(x => x === listed ? { ...x, parts: [...x.parts, part] } : x);

	return () => {
		pluginSettings.value = pluginSettings.value.flatMap(x => {
			if (x.id !== id) return [x];
			const parts = x.parts.filter(added => added !== part);
			return parts.length === 0 ? [] : [{ ...x, parts }];
		});
	};
}

/** 設定の検索の印（URL の # より後）。項目の鍵は、面の中でだけ重ならないので、プラグインと面の順を添える */
export const pluginSettingsMarkerId = (id: string, part: number, key: string): string => `honiplug.${id}.${part}.${key}`;

/**
 * 面の項目の並びは、プラグインが渡した物。読む所で例外が起きたら、そのプラグインの分だけ載せない（設定の画面と検索は開く）
 */
export function fromPluginItems<T>(id: string, read: () => T[]): T[] {
	try {
		return read();
	} catch (err) {
		console.error('Failed to read the settings items of honiplug plugin:', id, err);
		return [];
	}
}

/**
 * 設定の検索の索引に、プラグインの設定の項目を足す（「HoniPlug」の下に、プラグインの表示名を親にして。行き先は、プラグインのページ）
 * 画面を開いた後に起きたプラグインの分も出るよう、返した配列の中身を、後から足す（設定の画面の setup で呼ぶ）
 */
export function withPluginSettingsIndex(index: SearchIndexItem[]): SearchIndexItem[] {
	const root = index.find(x => x.path === '/settings/honiplug' && x.parentId == null);
	if (root == null || isSafeMode) return index;

	const combined = shallowReactive([...index]);
	watch(pluginSettings, (listed) => {
		combined.splice(index.length, combined.length, ...listed.flatMap(({ id, title, parts }) => {
			const group = `honiplug.${id}`;
			const items = fromPluginItems(id, () => parts.flatMap((part, i) => (part.items ?? []).map(item => ({
				id: pluginSettingsMarkerId(id, i, item.key),
				parentId: item.parent == null ? group : pluginSettingsMarkerId(id, i, item.parent),
				label: item.label,
				keywords: [title, id],
				texts: [...item.texts],
			}))));

			// プラグインの表示名は、親の名前としてだけ出す（検索の結果には出さない）
			return items.length === 0 ? [] : [{
				id: group,
				parentId: root.id,
				path: `/settings/honiplug/${id}`,
				label: title,
				keywords: [],
				texts: [],
				unlisted: true,
			}, ...items];
		}));
	}, { immediate: true });

	return combined;
}
