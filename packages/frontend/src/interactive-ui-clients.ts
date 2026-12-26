/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineComponent, h, shallowRef } from 'vue';
import { isSafeMode, lang } from '@@/js/config.js';
import type { Component, ShallowRef } from 'vue';
import type { Host, HostPage, PluginPorts } from '@/interactive-ui.js';
import type { RouteDef } from '@/lib/nirax.js';
import { claimPluginAchievement } from '@/interactive-ui-achievements.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { ROUTE_DEF } from '@/router.definition.js';
import XPage from '@/pages/interactive-ui.vue';
import XDisabledPage from '@/pages/interactive-ui-disabled.vue';

// サーバーが承認して有効にしたプラグインの一覧（meta の pluginClients）で起こす
// 起こすかを決めてよいのは、この起動で取り直した meta の応答だけ。保存してある instance は読まない（本体の fetchInstance は、なくなった欄を消さないので、取り消したプラグインが残る）
// 文書に埋まった一覧は、取り直すかどうかと、取り直せなかったときに「使えません」を置くページを決めるのにだけ使う
// 経路はサーバーの pages にあるものだけを、一覧の順に、起こす前に登録する。どのプラグインが何をするのかは、ホストは知らない

const API_VERSION = 1;
const LAUNCH_DEADLINE_MS = 5_000;
// id・digest・entry は URL の一部になるので、形を確かめる（id はサーバーの manifest と同じ形）
const PLUGIN_ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const DIGEST = /^[0-9a-f]{64}$/;
const ENTRY = /^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.js$/;

type PluginClient = Readonly<{
	id: string;
	digest: string;
	state: unknown;
	apiVersion: unknown;
	/** 形の違う entry は null（起こさない） */
	entry: string | null;
	icon: string | undefined;
	pages: readonly Readonly<{ path: unknown; replace: boolean; }>[];
	/** 宣言のままの実績（interactive-ui-achievements.ts が読む） */
	achievements: readonly unknown[];
}>;

/** 持ち主の決まった経路。corePath があれば本体のページの置き換え、なければ足すページ */
type Slot = Readonly<{
	owner: string;
	corePath: string | null;
	page: ShallowRef<HostPage | null>;
	/** 起こそうとして失敗した（「有効になっていません」と分ける） */
	failed: ShallowRef<boolean>;
}>;

export type PluginClientPorts = {
	host: Host;
	createPluginPorts: (about: { name: string; title: string; }) => PluginPorts;
	/** 本体にないパスを、経路に足す */
	addRoute: (path: string, component: Component) => void;
	/** 起動に失敗したプラグインの、設定の節を外す */
	dropSettings: (name: string) => void;
	loadIcons: () => Promise<void>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 欄がないのは、空の一覧と同じ */
function readList(value: unknown): PluginClient[] {
	if (!Array.isArray(value)) return [];

	const listed: PluginClient[] = [];
	for (const item of value) {
		if (!isRecord(item) || typeof item.id !== 'string' || !PLUGIN_ID.test(item.id) || typeof item.digest !== 'string' || !DIGEST.test(item.digest) || listed.some(x => x.id === item.id)) {
			console.warn('interactive-ui: skipped an invalid or duplicated entry of pluginClients:', item);
			continue;
		}

		listed.push({
			id: item.id,
			digest: item.digest,
			state: item.state,
			apiVersion: item.apiVersion,
			entry: typeof item.entry === 'string' && ENTRY.test(item.entry) ? item.entry : null,
			icon: typeof item.icon === 'string' ? item.icon : undefined,
			pages: Array.isArray(item.pages) ? item.pages.filter(isRecord).map(x => ({ path: x.path, replace: x.replace === true })) : [],
			achievements: Array.isArray(item.achievements) ? item.achievements : [],
		});
	}
	return listed;
}

export function embeddedList(): PluginClient[] {
	try {
		const meta: unknown = JSON.parse(window.document.getElementById('misskey_meta')?.textContent ?? 'null');
		return readList(isRecord(meta) ? meta.pluginClients : null);
	} catch (err) {
		console.error('Failed to read the embedded meta:', err);
		return [];
	}
}

/** いまのサーバーの一覧。取れなければ null */
export async function fetchList(signal: AbortSignal): Promise<PluginClient[] | null> {
	try {
		// detail: false の応答には、プラグインがあっても pluginClients がない
		const meta: unknown = await misskeyApi('meta', { detail: true }, undefined, signal);
		return readList(isRecord(meta) ? meta.pluginClients : null);
	} catch (err) {
		console.error('Failed to fetch the list of interactive-ui plugins:', err);
		return null;
	}
}

// digest が変われば URL が変わる。query を付けると、サーバーは 404 にする
export const assetUrl = (client: PluginClient, path: string): string => `/plugin-assets/${client.id}/${client.digest}/${path}`;

/** 表示名（訳語の _manifest.title）。読めなければ id */
async function fetchTitle(client: PluginClient, signal: AbortSignal): Promise<string> {
	try {
		const response = await window.fetch(assetUrl(client, `locale/${encodeURIComponent(lang)}.json`), { signal });
		const words: unknown = response.ok ? await response.json() : null;
		const about = isRecord(words) ? words._manifest : null;
		if (isRecord(about) && typeof about.title === 'string') return about.title;
	} catch (err) {
		console.warn('Failed to read the words of interactive-ui plugin:', client.id, err);
	}
	return client.id;
}

/** nirax は空の区切りを捨てて比べる（`/a` と `/a/` は同じページ）ので、持ち主の表の鍵も同じにする */
const routeKey = (path: string): string => '/' + path.split('/').filter(x => x !== '').join('/');

/** 経路に登録してよい形。`//…` と `\` はブラウザーが外のサイトと読みうる。制御文字は URL の解釈で消える。`:` と `(` は nirax の引数の書き方 */
function isPagePath(path: unknown): path is string {
	return typeof path === 'string' && path.startsWith('/') && !path.startsWith('//') && !/[\\:(]/.test(path) && ![...path].some(x => x < ' ' || x === '\u007f');
}

/** 一覧の順に経路の持ち主を決めて、足すページを「使えません」の中身で登録する。先に名乗った物が、起こせなくても持ち主のまま */
function claimRoutes(listed: readonly PluginClient[], titles: readonly string[], addRoute: PluginClientPorts['addRoute']): ReadonlyMap<string, Slot> {
	const claimed = new Set<string>();
	const slots = new Map<string, Slot>();

	for (const [i, client] of listed.entries()) {
		for (const { path, replace } of client.pages) {
			if (!isPagePath(path)) {
				console.warn('interactive-ui: ignored a page path of plugin:', client.id, path);
				continue;
			}

			const key = routeKey(path);
			if (claimed.has(key)) continue;
			claimed.add(key);

			const page = shallowRef<HostPage | null>(null);
			const failed = shallowRef(false);
			const core = (ROUTE_DEF as RouteDef[]).find(x => routeKey(x.path) === key);
			if (core != null) {
				// 本体のページと同じパスは、replace のあるページだけが場所を取る。置き換えるのは、host.page が呼ばれたとき
				if (replace && 'component' in core) slots.set(key, { owner: client.id, corePath: core.path, page, failed });
				continue;
			}

			slots.set(key, { owner: client.id, corePath: null, page, failed });
			addRoute(key, defineComponent(() => () => page.value == null
				? h(XDisabledPage, { title: titles[i], icon: client.icon, failed: failed.value })
				: h(XPage, { page: page.value })));
		}
	}

	return slots;
}

/** 自分のものでないパスへのページと導線は、例外にせず、記録して無視する（起動を途中で止めない） */
function createClientHost(host: Host, ports: PluginPorts, client: PluginClient, slots: ReadonlyMap<string, Slot>): Host & PluginPorts {
	const { id } = client;
	const declares = (name: string): boolean => client.achievements.some(x => isRecord(x) && x.name === name);
	const own = (path: unknown): Slot | null => {
		const slot = isPagePath(path) ? slots.get(routeKey(path)) : undefined;
		if (slot?.owner === id) return slot;
		console.warn('interactive-ui: the server did not give this path to plugin:', id, path);
		return null;
	};

	return {
		...host,
		...ports,
		page: (page) => {
			const slot = own(page.path);
			if (slot == null) return;
			if (slot.corePath != null) host.page({ ...page, path: slot.corePath });
			else slot.page.value = page;
		},
		navigation: (item) => own(item.path) != null ? host.navigation(item) : { indicate: () => {}, show: () => {} },
		widget: (widget) => host.widget(widget.link != null && own(widget.link.path) == null ? { ...widget, link: undefined } : widget),
		// 自分の宣言にある名前は、このプラグインの実績。ほかは本体の名前として扱う
		claimAchievement: (name) => declares(name) ? claimPluginAchievement(id, name) : host.claimAchievement(name),
	};
}

export async function launchPluginClients({ host, createPluginPorts, addRoute, dropSettings, loadIcons }: PluginClientPorts): Promise<void> {
	if (isSafeMode) return;

	const embedded = embeddedList();
	// プラグインのないサーバーでは、要求も読み込みも増やさない
	if (embedded.length === 0) return;

	// 取り直しから起こすまでで、1つの期限。過ぎたら、返事を待たずに画面を開く
	const deadline = AbortSignal.timeout(LAUNCH_DEADLINE_MS);
	const expired = new Promise<void>(resolve => deadline.addEventListener('abort', () => resolve(), { once: true }));

	// 利用者の時計に依らないよう、文書の古さは見ずに、いつも取り直す
	const fetched = await fetchList(deadline);
	let allowed = fetched ?? [];
	const listed = fetched ?? embedded;
	if (listed.length === 0) return;

	await Promise.race([loadIcons(), expired]);
	const titles = await Promise.all(listed.map(client => fetchTitle(client, deadline)));
	const slots = claimRoutes(listed, titles, addRoute);

	const isAllowed = (client: PluginClient): boolean => allowed.some(x => x.id === client.id && x.digest === client.digest && x.state === 'on' && x.apiVersion === API_VERSION && x.entry != null);

	const markFailed = (id: string): void => {
		for (const slot of slots.values()) if (slot.owner === id) slot.failed.value = true;
	};
	// 一覧が取れなかったのは、無効ではなく、読み込めなかった
	if (fetched == null) listed.forEach(client => markFailed(client.id));

	let library: Promise<void> | null = null;
	let refetched: Promise<void> | null = null;

	const launch = async (client: PluginClient, entry: string, title: string): Promise<void> => {
		try {
			// 束は、読み込むときにライブラリを受け取る
			library ??= import('@/interactive-ui-library/index.js').then(module => {
				(globalThis as { interactiveUiLibrary?: unknown; }).interactiveUiLibrary = module;
			});
			await library;

			const module = await import(/* @vite-ignore */ assetUrl(client, entry)).catch(async (err) => {
				// 読めないこと（404 を含む）は、取り消しの合図にしない。1回だけ取り直して、残りを起こすかはその応答で決める
				refetched ??= fetchList(AbortSignal.timeout(LAUNCH_DEADLINE_MS)).then(list => {
					allowed = list ?? [];
					if (list == null) listed.forEach(x => markFailed(x.id));
				});
				await refetched;
				throw err;
			});
			if (!isAllowed(client)) return;

			await module.launch(createClientHost(host, createPluginPorts({ name: client.id, title }), client, slots));
		} catch (err) {
			dropSettings(client.id);
			// 取り消された（取り直した一覧に無い）ものは、無効のまま
			if (isAllowed(client)) markFailed(client.id);
			console.error('Failed to launch interactive-ui plugin:', client.id, err);
		}
	};

	// 一覧の順に呼んで、順に待つ。期限を過ぎたら、残りは待たずに呼ぶ
	for (const [i, client] of listed.entries()) {
		if (client.entry != null && isAllowed(client)) await Promise.race([launch(client, client.entry, titles[i]), expired]);
	}
}
