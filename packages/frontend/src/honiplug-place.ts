/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineComponent, h, onBeforeUnmount, onMounted, shallowRef, triggerRef } from 'vue';
import type { PropType, ShallowRef } from 'vue';
import type * as Misskey from 'misskey-js';
import { HoniPlugParts, useHoniPlugScope } from '@/honiplug-scope.js';

// honiplug のプラグインが、本体の画面の決まった場所（名前つきの置き場所）に描画するための枠
// ホストが持つのは置き場所（どこに・どの大きさで・押せるか）だけで、中身はプラグインが描画する。何が描画されるのか（どの機能の何の印か）は知らない
// 本体のコンポーネントには、置き場所ごとに <HoniPlugPlace name="…" :pointed="…"/> を1行置く
// 多くのコンポーネントから読み込まれるので、本体のほかのモジュールには依存しない（honiplug-scope.ts は vue と @/di.js だけを読む）

/** 置き場所の名前と、そこで指されるもの */
type Pointed = {
	/** ユーザーのアバター（MkAvatar）の中。オンラインインジケーターの次 */
	avatar: Misskey.entities.User;
	/** ユーザーページのヘッダーの操作の並び（メニューボタンの手前）。ログインしているときだけ */
	'user.header': Misskey.entities.UserDetailed;
	/** ユーザーのポップアップの右上（メニューボタンの左）。ログインしているときだけ */
	'user.popup': Misskey.entities.UserDetailed;
	/** 管理のユーザーページの「モデレーション」の、凍結のスイッチの下。そのページを開ける人（モデレーター）だけが見る */
	'admin.user': Misskey.entities.UserDetailed;
};

export type PlaceName = keyof Pointed;

export type PlaceProvider<T> = {
	/** 指されたものについて描画するものがあるか。同期で答える。falseならコンテナも作らない */
	wants: (pointed: T) => boolean;
	/** コンテナに描画し、取り外す関数を返す */
	mount: (container: Element, pointed: T) => () => void;
	/** wants の答えが変わったら changed を呼ぶ。購読をやめる関数を返す */
	subscribe?: (changed: () => void) => () => void;
};

/** 置き場所ごとのコンテナの属性。wrapper があれば、その置き場所のコンテナをまとめて包む（描画するものがないときは、どちらも作らない） */
const PLACE: Record<PlaceName, { container: Record<string, string>; wrapper?: Record<string, string>; }> = {
	// アバターと同じ大きさで重ねる。クリックはアバターに通し、支援技術からは隠す（装飾のための置き場所）
	avatar: { container: { style: 'position: absolute; inset: 0; pointer-events: none;', 'aria-hidden': 'true' } },
	// メニューボタン（pages/user/home.vue の .actions > .menu）と同じ行に、下端をそろえて並べる
	'user.header': { container: { style: 'display: inline-flex; vertical-align: bottom; margin-right: 4px;' } },
	// メニューボタン（components/MkUserPopup.vue の .menu, right: 44px）の左に並べる
	'user.popup': { container: { style: 'display: flex;' }, wrapper: { style: 'position: absolute; top: 8px; right: 76px; display: flex; gap: 4px;' } },
	// 凍結のスイッチ（pages/admin-user.vue）の下に、登録ごとに1行。行の間隔は、並びの親（._gaps）が持つ
	'admin.user': { container: {} },
};

type Registered<T> = { id: number; provider: PlaceProvider<T>; owner?: string; };

// 登録が増えたとき・wants の答えが変わったときに、出ている置き場所を描画し直せるよう、refで持つ
const registered: { [K in PlaceName]: ShallowRef<Registered<Pointed[K]>[]> } = { avatar: shallowRef([]), 'user.header': shallowRef([]), 'user.popup': shallowRef([]), 'admin.user': shallowRef([]) };
let lastId = 0;
/** 止まったプラグイン。この後の登録も受けない */
const stoppedOwners = new Set<string>();

/** 置き場所に描画するものを登録する。置き場所ごとに、いくつでも登録できる。owner は、登録したプラグインの id */
export function registerPlace<K extends PlaceName>(name: K, provider: PlaceProvider<Pointed[K]>, owner?: string): void {
	if (!Object.hasOwn(registered, name)) throw new Error('no place: ' + name);
	if (owner !== undefined && stoppedOwners.has(owner)) return;

	const place = registered[name];
	lastId++;
	place.value = [...place.value, { id: lastId, provider, owner }];
	provider.subscribe?.(() => triggerRef(place));
}

/** 止まったプラグインの分は、描かない（出ている物は、取り外す） */
export function stopPlaces(owner: string): void {
	stoppedOwners.add(owner);
	for (const place of Object.values(registered) as ShallowRef<Registered<never>[]>[]) {
		if (place.value.some(x => x.owner === owner)) place.value = place.value.filter(x => x.owner !== owner);
	}
}

function wants<T>(provider: PlaceProvider<T>, pointed: T): boolean {
	try {
		return provider.wants(pointed);
	} catch (err) {
		console.error('Failed to ask honiplug plugin about a place:', err);
		return false;
	}
}

const XContainer = defineComponent({
	props: {
		name: { type: String as PropType<PlaceName>, required: true },
		provider: { type: Object as PropType<PlaceProvider<Pointed[PlaceName]>>, required: true },
		pointed: { type: Object as PropType<Pointed[PlaceName]>, required: true },
	},
	setup(props) {
		const containerEl = shallowRef<HTMLElement | null>(null);
		const scope = useHoniPlugScope();
		let unmount: (() => void) | null = null;

		onMounted(() => {
			if (containerEl.value == null) return;
			scope.own(containerEl.value);
			try {
				unmount = props.provider.mount(containerEl.value, props.pointed);
			} catch (err) {
				console.error('Failed to mount honiplug plugin to a place:', err);
			}
		});

		onBeforeUnmount(() => {
			unmount?.();
		});

		return () => [h('div', { ref: containerEl, ...PLACE[props.name].container }), h(HoniPlugParts, { scope })];
	},
});

/** 名前つきの置き場所。描画するものがある登録ごとに、コンテナを1つ作る。なければ何も作らない */
export const HoniPlugPlace = defineComponent({
	props: {
		name: { type: String as PropType<PlaceName>, required: true },
		pointed: { type: Object as PropType<Pointed[PlaceName]>, required: true },
	},
	setup(props) {
		return () => {
			// 名前と指されたものの組み合わせは、置き場所を置くテンプレートの側で守る
			const providers = registered[props.name].value as Registered<Pointed[PlaceName]>[];
			const wanted = providers.filter(x => wants(x.provider, props.pointed));
			if (wanted.length === 0) return null;

			// 指されたものが替わったら、コンテナを作り直す
			const containers = wanted.map(x => h(XContainer, { key: `${x.id}:${props.pointed.id}`, name: props.name, provider: x.provider, pointed: props.pointed }));
			const { wrapper } = PLACE[props.name];
			return wrapper == null ? containers : h('div', wrapper, containers);
		};
	},
});
