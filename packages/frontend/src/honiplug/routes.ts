/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineComponent, h, onMounted, shallowRef } from 'vue';
import type { Component, PropType, ShallowRef } from 'vue';
import type { PluginClient } from '@/honiplug/client-list.js';
import type { RouteDef } from '@/lib/nirax.js';
import { loadTimeOf } from '@/honiplug/client-list.js';
import { isPluginStopped } from '@/honiplug/lifetime.js';
import { outcomeOf } from '@/honiplug/outcome.js';
import { isPagePath, openedPathOf, routeKey } from '@/honiplug/page-path.js';
import { $i } from '@/i.js';
import { page as lazyPage, ROUTE_DEF } from '@/router.definition.js';
import { mainRouter } from '@/router.js';
import XLoadingPage from '@/pages/_loading_.vue';
import XPage from '@/pages/honiplug.vue';
import XNotReadyPage from '@/pages/honiplug-not-ready.vue';

// プラグインの経路。どのプラグインが持ち、そこに何を描くか。本体にない経路は、本体の表に足す

export type HostPage = {
	path: string;
	title: string;
	icon?: string;
	/** コンテナに描画し、取り外す関数を返す */
	mount: (container: Element) => () => void;
};

/** 経路の持ち主になった、一覧の 1 件。title は読むたびに呼ぶ（訳語は、要る時に読む） */
type Claim = Readonly<{ client: PluginClient; title: () => string; }>;

/** プラグインが名乗った経路。corePath があれば本体のページの置き換え、なければ足すページ */
export type Slot = Readonly<{
	/** null は、取り直した一覧では誰の物でもない */
	claim: ShallowRef<Claim | null>;
	corePath: string | null;
	page: ShallowRef<HostPage | null>;
	/** 足した経路を外す（本体のページの置き換えは、外さない） */
	remove: () => void;
}>;

const addedRoutes = new WeakSet<RouteDef>();

/** 本体のページがある経路か（プラグインが足した経路は数えない）。管理の画面が、重なりを出すために見る */
export function isCorePath(path: string): boolean {
	const key = routeKey(path);
	return (ROUTE_DEF as RouteDef[]).some(x => !addedRoutes.has(x) && routeKey(x.path) === key);
}

/** 既存のルートにないパスを、ログインが必要なルートとして追加する（末尾の `/:(*)` より前に置く）。返るのは、外す関数 */
function addRoute(path: string, component: Component): () => void {
	const added: RouteDef = { path, component, loginRequired: true };
	addedRoutes.add(added);
	(ROUTE_DEF as RouteDef[]).splice(ROUTE_DEF.length - 1, 0, added);

	// 追加したパスを直接開いていた場合、起動時にはnot-foundに解決されているので解決し直す
	if (mainRouter.resolve(mainRouter.getCurrentFullPath())?.route === added) {
		// init は画面に知らせないので、画面を開いた後は、同じパスへ移り直す
		if ((window.document.getElementById('misskey_app')?.childElementCount ?? 0) > 0) mainRouter.replaceByPath(mainRouter.getCurrentFullPath());
		else mainRouter.init();
	}

	return () => {
		const index = (ROUTE_DEF as RouteDef[]).indexOf(added);
		if (index >= 0) (ROUTE_DEF as RouteDef[]).splice(index, 1);
	};
}

/** 開いた時に読むページの、待ちの印。画面に出たら読み始める */
const XOpening = defineComponent({
	props: {
		open: { type: Function as PropType<() => void>, required: true },
	},
	setup(props) {
		onMounted(() => props.open());
		return () => h(XLoadingPage);
	},
});

/** 経路に置く画面。original は、置き換える本体のページ */
function slotComponent(slot: Slot, original: { component: Component; loginRequired: boolean; } | null, openPlugin: (id: string) => void): Component {
	const XNotFoundPage = lazyPage(() => import('@/pages/not-found.vue'));

	return defineComponent({
		inheritAttrs: false,
		setup(_, { attrs }) {
			return () => {
				// 未ログインで開く本体のページは、置き換えずに、ルーターのログイン誘導に任せる
				if (original != null && original.loginRequired && $i == null) return h(original.component, attrs);

				const claim = slot.claim.value;
				if (claim != null && slot.page.value != null) return h(XPage, { page: slot.page.value });

				const { id } = claim?.client ?? { id: '' };
				const outcome = outcomeOf(id).value;
				if (claim != null && outcome === 'pending') {
					return loadTimeOf(claim.client) === 'opened' ? h(XOpening, { key: id, open: () => openPlugin(id) }) : h(XLoadingPage);
				}

				if (original != null) return h(original.component, attrs);
				if (claim == null) return h(XNotFoundPage);
				return h(XNotReadyPage, {
					title: claim.title(),
					icon: claim.client.icon ?? undefined,
					failed: outcome === 'failed',
					reload: isPluginStopped(id),
				});
			};
		},
	});
}

/**
 * 一覧の順に経路の持ち主を決める。先に名乗った物が、起こせなくても持ち主のまま
 * 呼び直すと、持ち主を替える（埋まった一覧で決めた後に、取り直した一覧で決め直す）。どちらも、起こす前
 */
export function claimRoutes(
	slots: Map<string, Slot>,
	listed: readonly PluginClient[],
	titleOf: (client: PluginClient) => () => string,
	openPlugin: (id: string) => void,
): void {
	const claimed = new Set<string>();

	for (const client of listed) {
		for (const page of client.pages) {
			const { replace } = page;
			// 持ち主は、開く経路（選ばれていれば as、なければ path）で決める
			const path = openedPathOf(page);
			if (!isPagePath(page.path) || !isPagePath(path)) {
				console.warn('honiplug: ignored a page path of plugin:', client.id, page.path, page.as);
				continue;
			}

			const key = routeKey(path);
			if (claimed.has(key)) continue;
			claimed.add(key);

			let slot = slots.get(key);
			if (slot == null) {
				// 自分で足した経路は、slots に在るので、ここで見つかるのは本体のページだけ
				const core = (ROUTE_DEF as RouteDef[]).find(x => routeKey(x.path) === key);
				// 本体のページと同じパスは、replace のあるページだけが場所を取る。置き換えて見せるのは、host.page が呼ばれたとき
				if (core != null && !(replace && 'component' in core)) continue;

				const state = { claim: shallowRef<Claim | null>(null), page: shallowRef<HostPage | null>(null) };
				if (core != null && 'component' in core) {
					slot = { ...state, corePath: core.path, remove: () => {} };
					core.component = slotComponent(slot, { component: core.component, loginRequired: core.loginRequired === true }, openPlugin);
				} else {
					let remove = (): void => {};
					slot = { ...state, corePath: null, remove: () => remove() };
					remove = addRoute(key, slotComponent(slot, null, openPlugin));
				}

				slots.set(key, slot);
			} else if (slot.corePath != null && !replace) {
				slot.claim.value = null;
				continue;
			}

			slot.claim.value = { client, title: titleOf(client) };
		}
	}

	for (const [key, slot] of slots) {
		if (claimed.has(key)) continue;

		slot.claim.value = null;
		if (slot.corePath == null) {
			slot.remove();
			slots.delete(key);
		}
	}
}
