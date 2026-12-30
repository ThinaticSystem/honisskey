/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 管理の画面の、経路と名前の選び直し。admin/plugins/list から、選べる欄と、重なりと、送る値を決める所
// 経路の重なりは、サーバーが見つける（problems の pagePathTaken）。本体のページとの重なりと、題の文の重なりは、画面が見る

import { routeKey } from '@/honiplug/page-path.js';
import type { AdminPlugin } from './honiplug-plugins.state.js';

export type Placement = Readonly<{
	pages?: Readonly<Record<string, string>>;
	titles?: Readonly<Record<string, string>>;
}>;

export type PlacementField = Readonly<{
	/** 欄の中で重ならない鍵 */
	id: string;
	kind: 'path' | 'pageName' | 'widgetName';
	/** ページの path か、ウィジェットの name */
	target: string;
	/** `_manifest.names` の鍵か、経路。先頭が既定 */
	choices: readonly string[];
	current: string;
	/** 本体のページを置き換えるページ（経路の欄だけ） */
	replace: boolean;
}>;

export type Conflict =
	/** path はページの呼び名、at は取ろうとした（開くはずの）経路 */
	| Readonly<{ kind: 'path' | 'core'; path: string; at: string; by?: string; }>
	| Readonly<{ kind: 'pageName' | 'widgetName'; word: string; by: readonly string[]; }>;

type ClientPageOf = NonNullable<AdminPlugin['client']>['pages'][number];
type ClientWidgetOf = NonNullable<NonNullable<AdminPlugin['client']>['widgets']>[number];

/** 経路と名前が画面に出るプラグインか（承認していないものは持たない。画面側のコードを許さないサーバーでは、どれも出ない） */
export function isPlaced(plugin: AdminPlugin): boolean {
	return plugin.approval?.status === 'approved' && plugin.client != null && !plugin.problems.some(x => x.kind === 'clientCodeNotAllowed');
}

const openedAt = (plugin: AdminPlugin, page: ClientPageOf): string => plugin.placement?.pages?.[page.path] ?? page.path;

/** ページの今の題の鍵。題の候補が無ければ null（題は、コードの中にしかない） */
export const titleKeyOfPage = (plugin: AdminPlugin, page: ClientPageOf): string | null =>
	page.titles === undefined ? null : plugin.placement?.titles?.[`page:${page.path}`] ?? page.titles[0];

/** ウィジェットの今の題の鍵。題の候補が無ければ null */
const titleKeyOfWidget = (plugin: AdminPlugin, widget: ClientWidgetOf): string | null =>
	widget.titles === undefined ? null : plugin.placement?.titles?.[`widget:${widget.name}`] ?? widget.titles[0];

/** 選ぶ余地のある物（候補が 2 つ以上）の欄。宣言の無いプラグインは空 */
export function placementFieldsOf(plugin: AdminPlugin): PlacementField[] {
	if (plugin.client == null) return [];

	const fields: PlacementField[] = [];
	for (const page of plugin.client.pages) {
		const paths = [page.path, ...page.alternatives ?? []];
		if (paths.length > 1) fields.push({
			id: `path:${page.path}`,
			kind: 'path',
			target: page.path,
			choices: paths,
			current: openedAt(plugin, page),
			replace: page.replace === true,
		});

		const names = page.titles ?? [];
		if (names.length > 1) fields.push({
			id: `page:${page.path}`,
			kind: 'pageName',
			target: page.path,
			choices: names,
			current: titleKeyOfPage(plugin, page) ?? names[0],
			replace: false,
		});
	}

	for (const widget of plugin.client.widgets ?? []) {
		const names = widget.titles ?? [];
		if (names.length > 1) fields.push({
			id: `widget:${widget.name}`,
			kind: 'widgetName',
			target: widget.name,
			choices: names,
			current: titleKeyOfWidget(plugin, widget) ?? names[0],
			replace: false,
		});
	}

	return fields;
}

/** 欄の選びから、送る値（丸ごとの置き換え）。既定の物は書かない */
export function placementToSend(fields: readonly PlacementField[], selection: Readonly<Record<string, string>>): Placement {
	const pages: Record<string, string> = {};
	const titles: Record<string, string> = {};
	for (const field of fields) {
		const value = selection[field.id] ?? field.current;
		if (value === field.choices[0]) continue;
		if (field.kind === 'path') pages[field.target] = value;
		else titles[field.id] = value;
	}

	return { ...(Object.keys(pages).length > 0 ? { pages } : {}), ...(Object.keys(titles).length > 0 ? { titles } : {}) };
}

/** 保存してある物があるか（「既定値に戻す」を出すか） */
export const hasChoice = (plugin: AdminPlugin): boolean =>
	Object.keys(plugin.placement?.pages ?? {}).length > 0 || Object.keys(plugin.placement?.titles ?? {}).length > 0;

/** 経路（routeKey）ごとの、いま持っているプラグイン。一覧の順が先の物が勝つ（サーバーと同じ） */
function holdersOf(plugins: readonly AdminPlugin[]): Map<string, string> {
	const holders = new Map<string, string>();
	for (const plugin of plugins.filter(isPlaced)) {
		for (const page of plugin.client!.pages) {
			const key = routeKey(openedAt(plugin, page));
			if (!holders.has(key)) holders.set(key, plugin.name);
		}
	}

	return holders;
}

/** この経路を選べない理由。ほかのプラグインが持っていれば by、本体のページなら core。選べるなら null */
export type Blocked = Readonly<{ by: string; }> | Readonly<{ core: true; }> | null;

export function blockedPathsOf(
	plugins: readonly AdminPlugin[],
	name: string,
	field: PlacementField,
	isCorePath: (path: string) => boolean,
): (path: string) => Blocked {
	const holders = holdersOf(plugins);
	return path => {
		const by = holders.get(routeKey(path));
		if (by !== undefined && by !== name) return { by };
		return !field.replace && isCorePath(path) ? { core: true } : null;
	};
}

type Named = Readonly<{ plugin: string; word: string; }>;

/** 画面に出る題の一覧（題の候補を宣言した物だけ） */
function namesOf(
	plugins: readonly AdminPlugin[],
	isCorePath: (path: string) => boolean,
	wordOf: (plugin: AdminPlugin, key: string) => string | null,
): Readonly<{ pages: Named[]; widgets: Named[]; }> {
	const pages: Named[] = [];
	const widgets: Named[] = [];
	const holders = holdersOf(plugins);

	for (const plugin of plugins.filter(isPlaced)) {
		for (const page of plugin.client!.pages) {
			const key = titleKeyOfPage(plugin, page);
			const at = openedAt(plugin, page);
			// 経路を取れなかったページは、出ないので、題も比べない
			if (key === null || holders.get(routeKey(at)) !== plugin.name || (page.replace !== true && isCorePath(at))) continue;

			const word = wordOf(plugin, key);
			if (word !== null) pages.push({ plugin: plugin.name, word });
		}

		for (const widget of plugin.client!.widgets ?? []) {
			const key = titleKeyOfWidget(plugin, widget);
			const word = key === null ? null : wordOf(plugin, key);
			if (word !== null) widgets.push({ plugin: plugin.name, word });
		}
	}

	return { pages, widgets };
}

/** ほかのプラグインが、同じ題で出している物。この候補を選ぶと見分けられないことを、欄で知らせるため */
export function sameWordsOf(
	plugins: readonly AdminPlugin[],
	name: string,
	kind: 'pageName' | 'widgetName',
	word: string,
	isCorePath: (path: string) => boolean,
	wordOf: (plugin: AdminPlugin, key: string) => string | null,
): string[] {
	const names = namesOf(plugins, isCorePath, wordOf);
	const listed = kind === 'pageName' ? names.pages : names.widgets;
	return [...new Set(listed.filter(x => x.plugin !== name && x.word === word).map(x => x.plugin))];
}

/** プラグインごとの重なり。経路（サーバーが言う物と本体のページ）と、題の文 */
export function conflictsOf(
	plugins: readonly AdminPlugin[],
	isCorePath: (path: string) => boolean,
	wordOf: (plugin: AdminPlugin, key: string) => string | null,
): Map<string, Conflict[]> {
	const conflicts = new Map<string, Conflict[]>();
	const add = (name: string, conflict: Conflict) => conflicts.set(name, [...conflicts.get(name) ?? [], conflict]);

	for (const plugin of plugins.filter(isPlaced)) {
		for (const problem of plugin.problems) {
			if (problem.kind === 'pagePathTaken' && problem.path !== undefined) {
				add(plugin.name, { kind: 'path', path: problem.path, at: problem.as ?? problem.path, by: problem.by ?? '' });
			}
		}
		for (const page of plugin.client!.pages) {
			const at = openedAt(plugin, page);
			const lost = plugin.problems.some(x => x.kind === 'pagePathTaken' && x.path === page.path);
			if (!lost && page.replace !== true && isCorePath(at)) add(plugin.name, { kind: 'core', path: page.path, at });
		}
	}

	const names = namesOf(plugins, isCorePath, wordOf);
	for (const [kind, listed] of [['pageName', names.pages], ['widgetName', names.widgets]] as const) {
		for (const { plugin, word } of listed) {
			const by = [...new Set(listed.filter(x => x.plugin !== plugin && x.word === word).map(x => x.plugin))];
			if (by.length > 0) add(plugin, { kind, word, by });
		}
	}

	return conflicts;
}
