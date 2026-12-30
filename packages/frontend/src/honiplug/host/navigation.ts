/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, ref, shallowRef } from 'vue';
import type { Ref, ShallowRef } from 'vue';
import { $i } from '@/i.js';
import { navbarItemDef } from '@/navbar.js';

// host.navigation: honiplug のプラグインがナビゲーションバーに足す項目と、その並び
// コードを読む前に宣言（pluginClients）から出す項目と、後でコードが呼んだ項目は、鍵が同じなら 1 つ

/** 宣言した希望の場所と、管理者が決めた順 */
export type NavigationPosition = Readonly<{
	pluginId: string;
	/** プラグインの中で宣言した順 */
	index: number;
	/** この鍵の本体の項目の前に置きたい */
	before?: string;
	order?: number;
}>;

type NavigationItemContent = Readonly<{
	/** 読むたびに呼ぶ（訳語が後から届く） */
	title: () => string;
	icon?: string;
	to: string;
}>;

type Item = {
	shown: Ref<boolean>;
	/** ロールの決まりで、この人に出してよいか（宣言の policies） */
	allowed: ShallowRef<() => boolean>;
};

const KEY_PREFIX = 'honiplug:';

/** 項目の鍵。利用者の並びに保存される。path はプラグインの中の呼び名で、経路を選び直しても変わらない */
export const navigationKey = (id: string, path: string): string => `${KEY_PREFIX}${id}:${path}`;

/** 本体の項目の鍵（プラグインの物を除く） */
export const coreNavigationKeys = (): string[] => Object.keys(navbarItemDef).filter(key => !key.startsWith(KEY_PREFIX));

/** 並びを宣言した項目を、鍵から。宣言の無い項目は、本体の項目と同じく、足された順のまま */
const positions = new Map<string, NavigationPosition>();

const byOrder = (a: NavigationPosition, b: NavigationPosition): number =>
	(a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER)
	|| (a.pluginId < b.pluginId ? -1 : a.pluginId > b.pluginId ? 1 : a.index - b.index);

/**
 * 「もっと！」と「ナビバーに足す」の一覧の順。管理者が何も決めていなければ、項目ごとに希望の場所へ
 * 決めてあれば、プラグインの項目をまとめて、先頭の項目が希望する場所に、管理者の順で置く（後から入れた物は、まとまりの末尾）
 */
export function arrangeNavigation(keys: readonly string[], declared: ReadonlyMap<string, NavigationPosition>): string[] {
	const rest = keys.filter(key => !declared.has(key));
	const own = keys.flatMap(key => {
		const position = declared.get(key);
		return position === undefined ? [] : [{ key, position }];
	}).sort((a, b) => byOrder(a.position, b.position));

	const together = own.some(x => x.position.order !== undefined);
	const targetOf = (position: NavigationPosition): string | null => {
		const { before } = together ? own[0].position : position;
		return before !== undefined && rest.includes(before) ? before : null;
	};
	const placedAt = (target: string | null): string[] => own.filter(x => targetOf(x.position) === target).map(x => x.key);

	return [...rest.flatMap(key => [...placedAt(key), key]), ...placedAt(null)];
}

/** 利用者に見えるプラグインの順に並べた id。1 つに 1 項目ずつを、本体の項目の間に置いた時の順で決める */
export function orderPlugins(plugins: readonly Omit<NavigationPosition, 'index'>[], coreKeys: readonly string[]): string[] {
	const declared = new Map(plugins.map(plugin => [KEY_PREFIX + plugin.pluginId, { ...plugin, index: 0 }]));
	return arrangeNavigation([...coreKeys, ...declared.keys()], declared).flatMap(key => declared.get(key)?.pluginId ?? []);
}

export const orderedNavigationKeys = (keys: readonly string[]): string[] => arrangeNavigation(keys, positions);

const items = new Map<string, Item>();

/**
 * 項目を作る。同じ鍵があれば、出し方を引き継いで、中身だけを替える
 * declared は、宣言から出す時だけ（コードが呼んだ時は、宣言の条件と場所を、そのまま残す）
 */
export function putNavigationItem(
	key: string,
	{ title, icon, to }: NavigationItemContent,
	declared?: Readonly<{ allowed: () => boolean; position: NavigationPosition; }>,
) {
	const item = items.get(key) ?? { shown: ref(true), allowed: shallowRef<() => boolean>(() => true) };
	items.set(key, item);
	if (declared !== undefined) {
		item.allowed.value = declared.allowed;
		positions.set(key, declared.position);
	}

	// ユーザーがナビゲーションバーに追加していなければ「もっと！」の中に出る
	navbarItemDef[key] = {
		get title() {
			return title();
		},
		icon: icon ?? 'ti ti-plug',
		show: computed(() => $i != null && item.shown.value && item.allowed.value()),
		to,
	};

	return {
		show: (on: boolean): void => {
			item.shown.value = on;
		},
	};
}

export function removeNavigationItem(key: string): void {
	delete navbarItemDef[key];
	items.delete(key);
	positions.delete(key);
}

/** 終わったプラグインの項目を外す。keepDeclared なら、宣言した項目は残して、code が変えた出し方だけを戻す */
export function releaseNavigationItem(key: string, { keepDeclared }: Readonly<{ keepDeclared: boolean; }>): void {
	const item = items.get(key);
	if (keepDeclared && item != null && positions.has(key)) {
		item.shown.value = true;
	} else {
		removeNavigationItem(key);
	}
}
