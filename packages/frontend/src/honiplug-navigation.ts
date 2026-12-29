/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, ref, shallowRef } from 'vue';
import type { Ref, ShallowRef } from 'vue';
import { $i } from '@/i.js';
import { navbarItemDef } from '@/navbar.js';

// honiplug のプラグインがナビゲーションバーに足す項目と、その並び。鍵は `honiplug:<id>:<path>`
// コードを読む前に宣言（pluginClients）から出す項目と、後でコードが呼んだ項目は、鍵が同じなら 1 つ

/** 宣言した希望の場所と、管理者が決めた順 */
export type NavigationPlace = Readonly<{
	pluginId: string;
	/** プラグインの中で宣言した順 */
	index: number;
	/** この鍵の本体の項目の前に置きたい */
	before?: string;
	order?: number;
}>;

/** 並びを宣言した項目を、鍵から。宣言の無い項目は、本体の項目と同じく、足された順のまま */
const places = new Map<string, NavigationPlace>();

const byOrder = (a: NavigationPlace, b: NavigationPlace): number =>
	(a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER)
	|| (a.pluginId < b.pluginId ? -1 : a.pluginId > b.pluginId ? 1 : a.index - b.index);

/**
 * 「もっと！」と「ナビバーに足す」の一覧の順。管理者が何も決めていなければ、項目ごとに希望の場所へ
 * 決めてあれば、プラグインの項目をまとめて、先頭の項目が希望する場所に、管理者の順で置く（後から入れた物は、まとまりの末尾）
 */
export function arrangeNavigation(keys: readonly string[], declared: ReadonlyMap<string, NavigationPlace>): string[] {
	const rest = keys.filter(key => !declared.has(key));
	const own = keys.flatMap(key => {
		const place = declared.get(key);
		return place === undefined ? [] : [{ key, place }];
	}).sort((a, b) => byOrder(a.place, b.place));
	const together = own.some(x => x.place.order !== undefined);
	const targetOf = (place: NavigationPlace): string | null => {
		const { before } = together ? own[0].place : place;
		return before !== undefined && rest.includes(before) ? before : null;
	};
	const placedAt = (target: string | null): string[] => own.filter(x => targetOf(x.place) === target).map(x => x.key);

	return [...rest.flatMap(key => [...placedAt(key), key]), ...placedAt(null)];
}

export const orderedNavigationKeys = (keys: readonly string[]): string[] => arrangeNavigation(keys, places);

type Item = {
	shown: Ref<boolean>;
	indicated: Ref<boolean>;
	/** ロールの決まりで、この人に出してよいか（宣言の policies） */
	allowed: ShallowRef<() => boolean>;
};

const items = new Map<string, Item>();

export type NavigationItemContent = Readonly<{
	/** 読むたびに呼ぶ（訳語が後から届く） */
	title: () => string;
	icon?: string;
	to: string;
}>;

/**
 * 項目を作る。同じ鍵があれば、出し方と印を引き継いで、中身だけを替える
 * declared は、宣言から出す時だけ（コードが呼んだ時は、宣言の条件と場所を、そのまま残す）
 */
export function putNavigationItem(key: string, { title, icon, to }: NavigationItemContent, declared?: Readonly<{ allowed: () => boolean; place: NavigationPlace; }>) {
	const item = items.get(key) ?? { shown: ref(true), indicated: ref(false), allowed: shallowRef<() => boolean>(() => true) };
	items.set(key, item);
	if (declared !== undefined) {
		item.allowed.value = declared.allowed;
		places.set(key, declared.place);
	}

	// ユーザーがナビゲーションバーに追加していなければ「もっと！」の中に出る
	navbarItemDef[key] = {
		get title() {
			return title();
		},
		icon: icon ?? 'ti ti-plug',
		show: computed(() => $i != null && item.shown.value && item.allowed.value()),
		indicated: computed(() => item.indicated.value),
		to,
	};

	return {
		indicate: (on: boolean): void => {
			item.indicated.value = on;
		},
		show: (on: boolean): void => {
			item.shown.value = on;
		},
	};
}

export function removeNavigationItem(key: string): void {
	delete navbarItemDef[key];
	items.delete(key);
	places.delete(key);
}

/** プラグインの項目を外す。keepDeclared なら、宣言した項目は残して、code が付けた印と出し方だけを戻す */
export function removeNavigationItemsOf(pluginId: string, { keepDeclared }: Readonly<{ keepDeclared: boolean; }>): void {
	for (const [key, item] of items) {
		if (!key.startsWith(`honiplug:${pluginId}:`)) continue;
		if (keepDeclared && places.has(key)) {
			item.indicated.value = false;
			item.shown.value = true;
		} else {
			removeNavigationItem(key);
		}
	}
}
