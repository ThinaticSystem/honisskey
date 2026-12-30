/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { App } from 'vue';
import type { PluginClient } from '@/honiplug/client-list.js';
import type { Slot } from '@/honiplug/routes.js';
import type { PluginTexts } from '@/honiplug/texts.js';
import { isUsable, loadTimeOf } from '@/honiplug/client-list.js';
import { navigationKey, putNavigationItem, removeNavigationItem } from '@/honiplug/host/navigation.js';
import { declareTimelineButton, removeTimelineButton } from '@/honiplug/host/timeline-button.js';
import { declareWidget, isWidgetName } from '@/honiplug/host/widget.js';
import { isPluginStopped } from '@/honiplug/lifetime.js';
import { outcomeOf } from '@/honiplug/outcome.js';
import { declaredPageOf, isPagePath, openedPathOf, routeKey } from '@/honiplug/page-path.js';
import { chosenName, pluginTitle } from '@/honiplug/texts.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';

// ナビの項目・タイムラインのボタン・ウィジェットの枠を、code を読む前に、宣言と訳語だけで出す（ログイン中だけ）

type ScreenPage = PluginClient['pages'][number];

/** 宣言から出した物。unused は、code が足さなければ外す物。framed は、枠の中に有効でない文を出すので、無効にされても残す物 */
type Declared = { id: string; remove: () => void; unused: boolean; framed: boolean; };

type Context = Readonly<{
	app: App;
	/** ページの経路の持ち主 */
	slots: ReadonlyMap<string, Slot>;
	/** いま読めている訳語。読むたびに呼ぶ */
	wordsNow: (client: PluginClient) => PluginTexts;
	loadIcons: () => Promise<void>;
	/** いま画面が基にしている一覧 */
	listed: () => readonly PluginClient[];
	/** 起こしている（起きた）物か */
	isLaunched: (id: string) => boolean;
	openPlugin: (id: string) => void;
}>;

export type Declarations = Readonly<{
	/** 呼び直すと、一覧に合わせる */
	show: (list: readonly PluginClient[]) => void;
	/** code が起きた後に残っている、足されなかったウィジェットの枠やボタンを、外す */
	dropUnused: (id: string) => void;
	/** 無効にされたプラグインの物を、外す */
	dropStopped: (id: string) => void;
}>;

const allowedBy = (id: string, policies: readonly string[] | undefined) => (): boolean =>
	policies === undefined || policies.some(name => ($i?.policies as Record<string, unknown> | undefined)?.[`${id}:${name}`] === true);

export function createDeclarations({ app, slots, wordsNow, loadIcons, listed, isLaunched, openPlugin }: Context): Declarations {
	/** 鍵は項目の鍵 */
	const declared = new Map<string, Declared>();

	const titleNow = (client: PluginClient): string => pluginTitle(wordsNow(client), client.id);
	/** ページやウィジェットの、選ばれた題。無ければプラグインの題 */
	const nameNow = (client: PluginClient, key: string | undefined): string => chosenName(wordsNow(client), key) ?? titleNow(client);

	/** このプラグインが経路を持つページの、開く経路 */
	function openedPage(client: PluginClient, path: string): { page: ScreenPage; at: string; } | null {
		const page = declaredPageOf(client.pages, path) as ScreenPage | null;
		const at = page == null ? null : openedPathOf(page);
		return page != null && isPagePath(at) && slots.get(routeKey(at))?.claim.value?.client.id === client.id ? { page, at } : null;
	}

	function openIfOnDemand(client: PluginClient): void {
		const current = listed().find(x => x.id === client.id) ?? client;
		if (loadTimeOf(current) === 'opened') openPlugin(client.id);
	}

	/** 出した物の鍵を返す（ほかの種類も同じ） */
	function declarePages(client: PluginClient): string[] {
		const { id } = client;
		return client.pages.flatMap((page, index) => {
			const { navigation } = page;
			const opened = navigation === undefined || !isPagePath(page.path) ? null : openedPage(client, page.path);
			if (navigation === undefined || opened == null) return [];

			void loadIcons();
			wordsNow(client);

			const key = navigationKey(id, page.path);
			putNavigationItem(key, { title: () => nameNow(client, page.title), icon: client.icon ?? undefined, to: opened.at }, {
				allowed: allowedBy(id, navigation.policies),
				position: { pluginId: id, index, before: navigation.before, order: client.order },
			});
			declared.set(key, { id, unused: false, framed: false, remove: () => removeNavigationItem(key) });

			return [key];
		});
	}

	function declareButton(client: PluginClient): string[] {
		if (client.timelineButton === undefined) return [];

		void loadIcons();
		wordsNow(client);

		const { id } = client;
		const key = `${id}:timeline`;
		const { policies } = client.timelineButton;
		// 呼び直すたびに、並びと条件を替える
		declareTimelineButton(id, {
			title: () => titleNow(client),
			icon: client.icon ?? undefined,
			order: client.order,
			before: client.pages.find(page => page.navigation !== undefined)?.navigation?.before,
			allowed: allowedBy(id, policies),
			state: () => outcomeOf(id).value,
			open: () => openIfOnDemand(client),
		});
		declared.set(key, { id, unused: true, framed: false, remove: () => removeTimelineButton(id) });

		return [key];
	}

	function declareWidgets(client: PluginClient): string[] {
		const { id } = client;
		return (client.widgets ?? []).flatMap(widget => {
			const { name, page, policies } = widget;
			// 起動の時に読むプラグインの、行き先も決まりも書いていないウィジェットは、code が足すまで出さない
			const waitsForCode = loadTimeOf(client) === 'start' && page === undefined && policies === undefined;
			if (!isWidgetName(name) || waitsForCode) return [];

			void loadIcons();
			wordsNow(client);

			const key = `${id}:widget:${name}`;
			if (declared.has(key)) return [key];

			declared.set(key, {
				id,
				unused: true,
				framed: true,
				remove: declareWidget(app, id, {
					name,
					title: () => nameNow(client, widget.title),
					icon: client.icon ?? undefined,
					link: () => {
						const opened = page === undefined ? null : openedPage(client, page);
						return opened == null ? null : { path: opened.at, title: nameNow(client, opened.page.title) };
					},
					allowed: allowedBy(id, policies),
					state: () => outcomeOf(id).value,
					offText: () => i18n.tsx.honiplugPluginNotEnabled({ name: titleNow(client) }),
					open: () => openIfOnDemand(client),
				}),
			});

			return [key];
		});
	}

	return {
		show: (list) => {
			const kept = new Set<string>();
			for (const client of $i == null ? [] : list.filter(x => isUsable(x) && !isPluginStopped(x.id))) {
				// 起こしている（起きた）物は、code が足した物のまま
				const keys = isLaunched(client.id)
					? [...declared].filter(([, item]) => item.id === client.id).map(([key]) => key)
					: [...declarePages(client), ...declareButton(client), ...declareWidgets(client)];
				for (const key of keys) kept.add(key);
			}

			for (const [key, item] of declared) {
				if (kept.has(key)) continue;
				item.remove();
				declared.delete(key);
			}
		},
		dropUnused: (id) => {
			for (const item of declared.values()) {
				if (item.id === id && item.unused) item.remove();
			}
		},
		dropStopped: (id) => {
			for (const [key, item] of declared) {
				if (item.id !== id || item.framed) continue;
				item.remove();
				declared.delete(key);
			}
		},
	};
}
