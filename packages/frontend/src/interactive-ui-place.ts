/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineComponent, h, onBeforeUnmount, onMounted, shallowRef, triggerRef } from 'vue';
import type { PropType, ShallowRef } from 'vue';
import type * as Misskey from 'misskey-js';

// interactive-ui のプラグインが、本体の画面の決まった場所（名前つきの置き場所）に描画するための枠
// ホストが持つのは置き場所（どこに・どの大きさで・押せるか）だけで、中身はプラグインが描画する。何が描画されるのか（どの機能の何の印か）は知らない
// 本体のコンポーネントには、置き場所ごとに <InteractiveUiPlace name="…" :pointed="…"/> を1行置く
// 多くのコンポーネントから読み込まれるので、本体のほかのモジュールには依存しない

/** 置き場所の名前と、そこで指されるもの */
type Pointed = {
	/** ユーザーのアバター（MkAvatar）の中。オンラインインジケーターの次 */
	avatar: Misskey.entities.User;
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

/** 置き場所ごとのコンテナの属性 */
const CONTAINER: Record<PlaceName, Record<string, string>> = {
	// アバターと同じ大きさで重ねる。クリックはアバターに通し、支援技術からは隠す（装飾のための置き場所）
	avatar: { style: 'position: absolute; inset: 0; pointer-events: none;', 'aria-hidden': 'true' },
};

type Registered<T> = { id: number; provider: PlaceProvider<T>; };

// 登録が増えたとき・wants の答えが変わったときに、出ている置き場所を描画し直せるよう、refで持つ
const registered: { [K in PlaceName]: ShallowRef<Registered<Pointed[K]>[]> } = { avatar: shallowRef([]) };
let lastId = 0;

/** 置き場所に描画するものを登録する。置き場所ごとに、いくつでも登録できる */
export function registerPlace<K extends PlaceName>(name: K, provider: PlaceProvider<Pointed[K]>): void {
	if (!Object.hasOwn(registered, name)) throw new Error('no place: ' + name);

	const place = registered[name];
	lastId++;
	place.value = [...place.value, { id: lastId, provider }];
	provider.subscribe?.(() => triggerRef(place));
}

function wants<T>(provider: PlaceProvider<T>, pointed: T): boolean {
	try {
		return provider.wants(pointed);
	} catch (err) {
		console.error('Failed to ask interactive-ui plugin about a place:', err);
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
		let unmount: (() => void) | null = null;

		onMounted(() => {
			if (containerEl.value == null) return;
			try {
				unmount = props.provider.mount(containerEl.value, props.pointed);
			} catch (err) {
				console.error('Failed to mount interactive-ui plugin to a place:', err);
			}
		});

		onBeforeUnmount(() => {
			unmount?.();
		});

		return () => h('div', { ref: containerEl, ...CONTAINER[props.name] });
	},
});

/** 名前つきの置き場所。描画するものがある登録ごとに、コンテナを1つ作る。なければ何も作らない */
export const InteractiveUiPlace = defineComponent({
	props: {
		name: { type: String as PropType<PlaceName>, required: true },
		pointed: { type: Object as PropType<Pointed[PlaceName]>, required: true },
	},
	setup(props) {
		return () => {
			const wanted = registered[props.name].value.filter(x => wants(x.provider, props.pointed));
			if (wanted.length === 0) return null;

			// 指されたものが替わったら、コンテナを作り直す
			return wanted.map(x => h(XContainer, { key: `${x.id}:${props.pointed.id}`, name: props.name, provider: x.provider, pointed: props.pointed }));
		};
	},
});
