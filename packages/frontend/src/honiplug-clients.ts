/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineComponent, h, onMounted, shallowRef } from 'vue';
import { isSafeMode, lang } from '@@/js/config.js';
import type { Component, ShallowRef, PropType } from 'vue';
import type { Host, HostPage, PlacementPorts, PluginPorts } from '@/honiplug.js';
import type { NavigationItemContent, NavigationPlace } from '@/honiplug-navigation.js';
import type { DeclaredWidget } from '@/honiplug-widget.js';
import type { DeclaredTimelineButton } from '@/honiplug-timeline.js';
import type { ClientPorts } from '@/honiplug-ports.js';
import type { RouteDef } from '@/lib/nirax.js';
import { $i } from '@/i.js';
import { declaredPageOf, isPagePath, openedPathOf, routeKey, translatePath } from '@/honiplug-placement.js';
import { i18n } from '@/i18n.js';
import type { ClientPage } from '@/honiplug-placement.js';
import { claimPluginAchievement } from '@/honiplug-achievements.js';
import { closedOnStop, createClientPorts, isPluginStopped, LIST_FIRST_WAIT_MS, LIST_MAX_WAIT_MS, onPluginStopped, watchServerForDisabled } from '@/honiplug-ports.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { suggestReload } from '@/utility/reload-suggest.js';
import { page as lazyPage, ROUTE_DEF } from '@/router.definition.js';
import XLoadingPage from '@/pages/_loading_.vue';
import XPage from '@/pages/honiplug.vue';
import XDisabledPage from '@/pages/honiplug-disabled.vue';

// サーバーが承認して有効にしたプラグインの一覧（meta の pluginClients）で起こす
// 起こすかを決めてよいのは、この起動で取り直した meta の応答だけ。保存してある instance は読まない（本体の fetchInstance は、なくなった欄を消さないので、取り消したプラグインが残る）
// 文書に埋まった一覧は、取り直すかどうか、先に取っておく file、取り直しの返事の前に置くページを決めるのにだけ使う（code は動かさない）
// 経路はサーバーの pages にあるものだけを、一覧の順に、起こす前に登録する。どのプラグインが何をするのかは、ホストは知らない
// いつ code を読むかは、宣言の client.load（ログイン中と未ログインで別）。書かなければ start
//   start: 起動の時。画面を開くのは、プラグインを少しだけ待った後。間に合わなかった物は、開いた画面に、後から出る
//   shown: 画面を開いた後。画面は待たない
//   opened: そのページかウィジェットが、初めて描かれた時。一覧を取り直してから起こす
//   never: 読まない（未ログインだけ）
// 一覧が取れなければ、start と shown の物は、間を空けて取り直してから起こす（画面は待たせない）
// ナビの項目とウィジェットの枠は、code を読む前に、宣言と訳語だけで出す（ログイン中だけ）

const API_VERSION = 1;
/** 取り直しから起こすまでの期限。過ぎたら、決まっていないページは「読み込めません」にする */
const LAUNCH_DEADLINE_MS = 5_000;
/** 本体の用意が済んでから、画面を開く前にプラグインを待つ時間 */
const SCREEN_WAIT_MS = 1_000;
/** 期限が来てから呼んだ起動が、決まるのを待つ時間 */
const SETTLE_AFTER_DEADLINE_MS = 500;
// id・digest・entry は URL の一部になるので、形を確かめる（id はサーバーの manifest と同じ形）
const PLUGIN_ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const DIGEST = /^[0-9a-f]{64}$/;
const ENTRY = /^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.js$/;

type LoadTime = 'start' | 'shown' | 'opened' | 'never';

type ScreenPage = ClientPage & Readonly<{ navigation?: Readonly<{ before?: string; policies?: readonly string[]; }>; }>;

type PluginClient = Readonly<{
	id: string;
	digest: string;
	state: unknown;
	apiVersion: unknown;
	/** 形の違う entry は null（起こさない） */
	entry: string | null;
	icon: string | undefined;
	/** この人（ログイン中か、未ログイン）の、読む時 */
	load: LoadTime;
	/** 管理者の並び。決めていなければ undefined */
	order: number | undefined;
	pages: readonly ScreenPage[];
	/** 宣言のままの名前と、選ばれた題の鍵。page は行き先（pages の path）、policies はロールの決まりの名前 */
	widgets: readonly Readonly<{ name: unknown; title?: string; page?: string; policies?: readonly string[]; }>[];
	/** タイムラインの見出しのボタン。宣言が無ければ undefined */
	timelineButton: Readonly<{ policies?: readonly string[]; }> | undefined;
	/** 宣言のままの実績（honiplug-achievements.ts が読む） */
	achievements: readonly unknown[];
}>;

/** 訳語の file の `_manifest`。title は表示名（読めなければ id）、names は題の鍵の文 */
type PluginWords = Readonly<{ title: string; names: Readonly<Record<string, unknown>>; }>;

/** pending は読み込みが決まっていない（待ちの印）。done は起きた。off は有効でない。failed は起こそうとして失敗した（「有効になっていません」と分ける） */
type Outcome = 'pending' | 'done' | 'off' | 'failed';

/** 経路の持ち主になった、一覧の 1 件。title は読むたびに呼ぶ（訳語は、要る時に読む） */
type Claim = Readonly<{ client: PluginClient; title: () => string; }>;

/** プラグインが名乗った経路。corePath があれば本体のページの置き換え、なければ足すページ */
type Slot = Readonly<{
	/** null は、取り直した一覧では誰の物でもない */
	claim: ShallowRef<Claim | null>;
	corePath: string | null;
	page: ShallowRef<HostPage | null>;
	/** 足した経路を外す（本体のページの置き換えは、外さない） */
	remove: () => void;
}>;

export type PluginClientPorts = {
	host: Host;
	createPluginPorts: (about: { name: string; title: string; }) => PluginPorts;
	/** 本体にないパスを、経路に足す。返るのは、外す関数 */
	addRoute: (path: string, component: Component) => () => void;
	/** 起こすのに失敗したプラグインの、code が足した物を全部外す（切った時の分は、ホストが自分で外す） */
	removeAdded: (pluginId: string) => void;
	loadIcons: () => Promise<void>;
	/** 貸す部品と窓を読む。code を起こす前に待つ */
	loadParts: () => Promise<void>;
	/** code を読む前に出す、ナビの項目。同じ鍵を code が呼んだら、引き継ぐ */
	declareNavigation: (key: string, item: NavigationItemContent, declared: Readonly<{ allowed: () => boolean; place: NavigationPlace; }>) => void;
	removeNavigation: (key: string) => void;
	/** code を読む前に出す、ウィジェットの枠。返るのは、一覧から外す関数 */
	declareWidget: (pluginId: string, widget: DeclaredWidget) => () => void;
	/** code を読む前に出す、タイムラインの見出しのボタン */
	declareTimelineButton: (pluginId: string, button: DeclaredTimelineButton) => void;
	removeTimelineButton: (pluginId: string) => void;
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 知らない値と、ログイン中の never（サーバーは断る）は、start */
function loadTimeOf(load: unknown): LoadTime {
	const time = isRecord(load) ? ($i == null ? load.signedOut : load.signedIn) : undefined;
	return time === 'shown' || time === 'opened' || (time === 'never' && $i == null) ? time : 'start';
}

const namesOf = (value: unknown): string[] | undefined => Array.isArray(value) && value.every(x => typeof x === 'string') ? value : undefined;

const navigationOf = (value: unknown): ScreenPage['navigation'] => !isRecord(value) ? undefined : {
	before: typeof value.before === 'string' ? value.before : undefined,
	policies: namesOf(value.policies),
};

/** 欄がないのは、空の一覧と同じ */
function readList(value: unknown): PluginClient[] {
	if (!Array.isArray(value)) return [];

	const listed: PluginClient[] = [];
	for (const item of value) {
		if (!isRecord(item) || typeof item.id !== 'string' || !PLUGIN_ID.test(item.id) || typeof item.digest !== 'string' || !DIGEST.test(item.digest) || listed.some(x => x.id === item.id)) {
			console.warn('honiplug: skipped an invalid or duplicated entry of pluginClients:', item);
			continue;
		}

		listed.push({
			id: item.id,
			digest: item.digest,
			state: item.state,
			apiVersion: item.apiVersion,
			entry: typeof item.entry === 'string' && ENTRY.test(item.entry) ? item.entry : null,
			icon: typeof item.icon === 'string' ? item.icon : undefined,
			load: loadTimeOf(item.load),
			order: typeof item.order === 'number' && Number.isInteger(item.order) && item.order >= 0 ? item.order : undefined,
			pages: Array.isArray(item.pages) ? item.pages.filter(isRecord).map(x => ({ path: x.path, replace: x.replace === true, as: x.as, title: typeof x.title === 'string' ? x.title : undefined, navigation: navigationOf(x.navigation) })) : [],
			widgets: Array.isArray(item.widgets) ? item.widgets.filter(isRecord).map(x => ({ name: x.name, title: typeof x.title === 'string' ? x.title : undefined, page: typeof x.page === 'string' ? x.page : undefined, policies: namesOf(x.policies) })) : [],
			timelineButton: isRecord(item.timelineButton) ? { policies: namesOf(item.timelineButton.policies) } : undefined,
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
		console.error('Failed to fetch the list of honiplug plugins:', err);
		return null;
	}
}

// digest が変われば URL が変わる。query を付けると、サーバーは 404 にする
export const assetUrl = (client: PluginClient, path: string): string => `/plugin-assets/${client.id}/${client.digest}/${path}`;

async function fetchWords(client: PluginClient, signal: AbortSignal): Promise<PluginWords> {
	try {
		const response = await window.fetch(assetUrl(client, `locale/${encodeURIComponent(lang)}.json`), { signal });
		const words: unknown = response.ok ? await response.json() : null;
		const about = isRecord(words) ? words._manifest : null;
		if (isRecord(about)) return { title: typeof about.title === 'string' ? about.title : client.id, names: isRecord(about.names) ? about.names : {} };
	} catch (err) {
		console.warn('Failed to read the words of honiplug plugin:', client.id, err);
	}
	return { title: client.id, names: {} };
}

/** 選ばれた題の文。題の候補を宣言していないか、文が引けなければ null */
const wordOf = (words: PluginWords, key: string | undefined): string | null => {
	const word = key === undefined || !Object.hasOwn(words.names, key) ? undefined : words.names[key];
	return typeof word === 'string' && word !== '' ? word : null;
};

/** プラグインごとの状態と、開いた時に読む口 */
type Screens = Readonly<{
	outcomeOf: (id: string) => ShallowRef<Outcome>;
	open: (id: string) => void;
}>;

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
function slotComponent(slot: Slot, original: { component: Component; loginRequired: boolean; } | null, screens: Screens): Component {
	// NOTE: この file は、実績の一覧からも早く読み込まれるので、ほかの module の値（lazyPage など）を、読み込みの時に使わない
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
				const outcome = screens.outcomeOf(id).value;
				if (claim != null && outcome === 'pending') return claim.client.load === 'opened' ? h(XOpening, { key: id, open: () => screens.open(id) }) : h(XLoadingPage);
				if (original != null) return h(original.component, attrs);
				if (claim == null) return h(XNotFoundPage);
				return h(XDisabledPage, { title: claim.title(), icon: claim.client.icon, failed: outcome === 'failed', reload: isPluginStopped(id) });
			};
		},
	});
}

/**
 * 一覧の順に経路の持ち主を決める。先に名乗った物が、起こせなくても持ち主のまま
 * 呼び直すと、持ち主を替える（埋まった一覧で決めた後に、取り直した一覧で決め直す）。どちらも、起こす前
 */
function claimRoutes(slots: Map<string, Slot>, listed: readonly PluginClient[], titleOf: (client: PluginClient) => () => string, screens: Screens, addRoute: PluginClientPorts['addRoute']): void {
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
					core.component = slotComponent(slot, { component: core.component, loginRequired: core.loginRequired === true }, screens);
				} else {
					let remove = (): void => {};
					slot = { ...state, corePath: null, remove: () => remove() };
					remove = addRoute(key, slotComponent(slot, null, screens));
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

/** 起こすのに失敗したプラグイン */
const failedPlugins = new Set<string>();

/** 自分のものでないパスへのページと導線、宣言に無いウィジェットは、例外にせず、記録して無視する（起動を途中で止めない） */
export function createClientHost(host: Host, ports: PluginPorts, client: PluginClient, slots: ReadonlyMap<string, Slot>, words: PluginWords): Host & PluginPorts & ClientPorts & PlacementPorts {
	const { id } = client;
	const declares = (name: string): boolean => client.achievements.some(x => isRecord(x) && x.name === name);
	/** プラグインが path と呼ぶページの、経路の持ち主の欄。at は開く経路 */
	const own = (path: unknown): { slot: Slot; at: string; } | null => {
		const declared = declaredPageOf(client.pages, path);
		const at = declared == null ? null : openedPathOf(declared);
		if (isPagePath(at)) {
			const slot = slots.get(routeKey(at));
			if (slot?.claim.value?.client.id === id) return { slot, at };
		}
		console.warn('honiplug: the server did not give this path to plugin:', id, path);
		return null;
	};
	const pageTitle = (path: string): string | null => wordOf(words, declaredPageOf(client.pages, path)?.title);
	const widgetTitle = (name: string): string | null => wordOf(words, client.widgets.find(x => x.name === name)?.title);
	const pathOf = (path: string): string => translatePath(client.pages, path);
	/** 切った後と、起こすのに失敗した後に、code が足す物は、受けない */
	const gone = (): boolean => isPluginStopped(id) || failedPlugins.has(id);
	const noNavigation = { indicate: () => {}, show: () => {} };
	const noHandle = { show: () => {} };

	return {
		...host,
		...ports,
		...createClientPorts(id),
		dialog: closedOnStop(id, host.dialog),
		pathOf,
		titleOf: pageTitle,
		settings: (part) => {
			if (!gone()) ports.settings(part);
		},
		noteMenu: (provide) => {
			if (!gone()) host.noteMenu(provide, id);
		},
		persistent: (surface) => gone() ? noHandle : host.persistent(surface, id),
		place: (name, provider) => {
			if (!gone()) host.place(name, provider, id);
		},
		page: (page) => {
			const owned = own(page.path);
			if (owned == null || gone()) return;
			owned.slot.page.value = { ...page, title: pageTitle(page.path) ?? page.title, path: owned.slot.corePath ?? owned.at };
		},
		// 利用者が並べた項目の鍵は、経路を選び直しても変わらないように、プラグインの id と path にする
		navigation: (item) => {
			const owned = own(item.path);
			if (owned == null || gone()) return noNavigation;
			return host.navigation({ ...item, path: owned.at, title: pageTitle(item.path) ?? item.title }, `${id}:${item.path}`);
		},
		widget: (widget) => {
			if (!client.widgets.some(x => x.name === widget.name)) {
				console.warn('honiplug: the manifest does not declare this widget of plugin:', id, widget.name);
				return noHandle;
			}
			if (gone()) return noHandle;
			const { link } = widget;
			const owned = link == null ? null : own(link.path);
			return host.widget({
				...widget,
				title: widgetTitle(widget.name) ?? widget.title,
				link: link == null || owned == null ? undefined : { path: owned.at, title: pageTitle(link.path) ?? link.title },
			}, id);
		},
		navigate: (path) => host.navigate(pathOf(path)),
		timelineButton: (button) => (client.timelineButton === undefined || gone()
			? (console.warn('honiplug: ignored a timeline button of plugin:', id), noHandle)
			: host.timelineButton(button, id)),
		// 自分の宣言にある名前は、このプラグインの実績。ほかは本体の名前として扱う
		claimAchievement: (name) => declares(name) ? claimPluginAchievement(id, name) : host.claimAchievement(name),
	};
}

const isUsable = (client: PluginClient): boolean => client.state === 'on' && client.apiVersion === API_VERSION && client.entry != null;

type Prepared = Readonly<{
	/** 文書に埋まった一覧 */
	embedded: readonly PluginClient[];
	/** 取り直しと訳語を打ち切る合図。期限は、launchPluginClients が数え始める */
	deadline: AbortController;
	fetched: Promise<PluginClient[] | null>;
	words: (client: PluginClient) => Promise<PluginWords>;
	loadLibrary: () => Promise<void>;
	icons: () => Promise<void>;
}>;

let prepared: Prepared | null = null;

/**
 * 取り直しを出し、埋まった一覧の訳語・ライブラリ・入口を、同時に取り始める。入口は取るだけで、動かさない（modulepreload）
 * プラグインのないサーバーとセーフモードでは、何もしない（要求も読み込みも増やさない）
 */
export function preparePluginClients(loadIcons: PluginClientPorts['loadIcons']): Prepared | null {
	if (prepared != null) return prepared;
	if (isSafeMode) return null;

	const embedded = embeddedList();
	if (embedded.length === 0) return null;

	const deadline = new AbortController();
	const fetchedWords = new Map<string, Promise<PluginWords>>();
	const words = (client: PluginClient): Promise<PluginWords> => {
		const key = assetUrl(client, '');
		const fetching = fetchedWords.get(key) ?? fetchWords(client, AbortSignal.timeout(LAUNCH_DEADLINE_MS));
		fetchedWords.set(key, fetching);
		return fetching;
	};
	let library: Promise<void> | null = null;
	const loadLibrary = (): Promise<void> => {
		// 束は、読み込むときにライブラリを受け取る
		library ??= import('honiplug-client/host/misskey.library.js').then(module => {
			(globalThis as { honiplugLibrary?: unknown; }).honiplugLibrary = module;
		});
		return library;
	};

	// 利用者の時計に依らないよう、文書の古さは見ずに、いつも取り直す
	const fetched = fetchList(deadline.signal);
	let loadingIcons: Promise<void> | null = null;
	const icons = (): Promise<void> => {
		loadingIcons ??= loadIcons().catch(err => console.error('Failed to load icons for honiplug plugins:', err));
		return loadingIcons;
	};
	// 起動の時に読むプラグインだけ、先に取る。ほかは、読む時まで何も取らない
	for (const client of embedded.filter(x => x.load === 'start')) {
		void icons();
		void words(client);
		if (client.entry == null || !isUsable(client)) continue;

		const preload = window.document.createElement('link');
		preload.rel = 'modulepreload';
		preload.href = assetUrl(client, client.entry);
		window.document.head.appendChild(preload);
		// 失敗は、起こすときに見る
		loadLibrary().catch(() => {});
	}

	prepared = { embedded, deadline, fetched, words, loadLibrary, icons };
	return prepared;
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => window.setTimeout(resolve, ms));

const settledStates = new Map<string, ShallowRef<Outcome>>();

/** 設定のページが読む物。プラグインのないサーバーとセーフモードでは null */
let forSettings: Readonly<{
	iconOf: (id: string) => string | undefined;
	read: (id: string | null) => () => boolean;
}> | null = null;

export const pluginIconOf = (id: string): string | undefined => forSettings?.iconOf(id);

/**
 * 設定のページを開いた時に呼ぶ。開いた時に読むプラグインも起こす（id が null なら全部）
 * 返るのは、まだ読み込みが終わっていないかを答える関数
 */
export const readPluginsForSettings = (id: string | null): (() => boolean) => forSettings?.read(id) ?? (() => false);

function outcomeOf(id: string): ShallowRef<Outcome> {
	let outcome = settledStates.get(id);
	if (outcome == null) {
		outcome = shallowRef<Outcome>('pending');
		settledStates.set(id, outcome);
	}
	return outcome;
}

/** このプラグインの、まだ決まっていない状態を決める。失敗は、決まった後でも失敗にする。切られた物は、切られたまま */
function settle(id: string, outcome: Exclude<Outcome, 'pending'>): void {
	const current = outcomeOf(id);
	if (!isPluginStopped(id) && (outcome === 'failed' || current.value === 'pending')) current.value = outcome;
}

/** 期限を過ぎた。まだ決まっていなければ、読み込めなかった */
function expire(id: string): void {
	if (outcomeOf(id).value === 'pending') settle(id, 'failed');
}

const allowedBy = (id: string, policies: readonly string[] | undefined) => (): boolean =>
	policies === undefined || policies.some(name => ($i?.policies as Record<string, unknown> | undefined)?.[`${id}:${name}`] === true);

/** 起こしてよい一覧が取れるまで、間を空けて取り直す。画面は待っていないので、1 回の返事は長く待つ */
async function fetchListUntilAnswered(): Promise<PluginClient[]> {
	for (let wait = LIST_FIRST_WAIT_MS; ; wait = Math.min(wait * 2, LIST_MAX_WAIT_MS)) {
		await sleep(wait);
		const list = await fetchList(AbortSignal.timeout(LIST_MAX_WAIT_MS));
		if (list != null) return list;
	}
}

/** 訳語。届くまでは、id を題にする。読むたびに呼べば、届いた後の文になる */
function createWordsReader(ready: Prepared): (client: PluginClient) => PluginWords {
	const refs = new Map<string, ShallowRef<PluginWords | null>>();
	return (client) => {
		const key = assetUrl(client, '');
		let words = refs.get(key);
		if (words == null) {
			const added = shallowRef<PluginWords | null>(null);
			refs.set(key, added);
			void ready.words(client).then(value => added.value = value);
			words = added;
		}
		return words.value ?? { title: client.id, names: {} };
	};
}

/** この起動の状態 */
type Boot = {
	readonly ready: Prepared;
	readonly ports: PluginClientPorts;
	readonly slots: Map<string, Slot>;
	readonly wordsNow: (client: PluginClient) => PluginWords;
	readonly titleOf: (client: PluginClient) => () => string;
	/** いま画面が基にしている一覧。取り直しの答えが来たら、それに替える */
	listed: readonly PluginClient[];
	/** 起こしてよい物を決める、この起動で取り直した答え。取れなければ空 */
	allowed: readonly PluginClient[];
	/** 有効だった物と、起こした物。切られたら、この画面に案内を出す */
	readonly running: Set<string>;
	/** 起こしている（起きた）物 */
	readonly launches: Map<string, Promise<void>>;
	/** 宣言から出した物の、外す関数。鍵は項目の鍵。unused は、code が足さなければ外す物 */
	readonly declared: Map<string, { id: string; remove: () => void; unused: boolean; }>;
	/** 束が読めなかった時の、1 回だけの取り直し */
	refetched: Promise<void> | null;
};

function createBoot(ready: Prepared, ports: PluginClientPorts): Boot {
	const wordsNow = createWordsReader(ready);
	return {
		ready, ports, wordsNow,
		titleOf: client => () => wordsNow(client).title,
		slots: new Map(),
		listed: ready.embedded,
		allowed: [],
		running: new Set(),
		launches: new Map(),
		declared: new Map(),
		refetched: null,
	};
}

const isAllowed = (boot: Boot, client: PluginClient): boolean => isUsable(client) && boot.allowed.some(x => x.id === client.id && x.digest === client.digest && isUsable(x));

function watchServer(boot: Boot): void {
	watchServerForDisabled(() => [...boot.running], async () => {
		const list = await fetchList(AbortSignal.timeout(LAUNCH_DEADLINE_MS));
		return list == null ? null : new Set(list.filter(isUsable).map(x => x.id));
	});
}

/** プラグインの code が足したページを外す（経路は残り、知らせが出る） */
function clearPages(slots: ReadonlyMap<string, Slot>, id: string): void {
	for (const slot of slots.values()) {
		if (slot.claim.value?.client.id === id) slot.page.value = null;
	}
}

/** ナビの項目・タイムラインのボタン・ウィジェットの枠を、code を読む前に宣言から出す。呼び直すと、一覧に合わせる */
function declare(boot: Boot, screens: Screens, next: readonly PluginClient[]): void {
	const { ports, slots, wordsNow, declared } = boot;
	const kept = new Set<string>();
	for (const client of $i == null ? [] : next.filter(x => isUsable(x) && !isPluginStopped(x.id))) {
		const { id } = client;
		// 起こしている（起きた）物は、code が足した物のまま
		if (boot.launches.has(id)) {
			for (const [key, item] of declared) if (item.id === id) kept.add(key);
			continue;
		}
		const pageWords = (page: ScreenPage) => wordOf(wordsNow(client), page.title) ?? wordsNow(client).title;
		/** このプラグインが経路を持つページの、開く経路 */
		const openedPage = (path: string): { page: ScreenPage; at: string; } | null => {
			const page = declaredPageOf(client.pages, path) as ScreenPage | null;
			const at = page == null ? null : openedPathOf(page);
			return page != null && isPagePath(at) && slots.get(routeKey(at))?.claim.value?.client.id === id ? { page, at } : null;
		};
		const current = (): PluginClient => boot.listed.find(x => x.id === id) ?? client;
		const openIfOnDemand = (): void => {
			if (current().load === 'opened') screens.open(id);
		};

		client.pages.forEach((page, index) => {
			const { navigation } = page;
			const opened = navigation === undefined || !isPagePath(page.path) ? null : openedPage(page.path);
			if (navigation === undefined || opened == null) return;
			void boot.ready.icons();
			wordsNow(client);
			const key = `honiplug:${id}:${page.path}`;
			kept.add(key);
			ports.declareNavigation(key, { title: () => pageWords(page), icon: client.icon, to: opened.at }, {
				allowed: allowedBy(id, navigation.policies),
				place: { pluginId: id, index, before: navigation.before, order: client.order },
			});
			declared.set(key, { id, unused: false, remove: () => ports.removeNavigation(key) });
		});

		if (client.timelineButton !== undefined) {
			void boot.ready.icons();
			wordsNow(client);
			const key = `${id}:timeline`;
			kept.add(key);
			const { policies } = client.timelineButton;
			// 呼び直すたびに、並びと条件を替える
			ports.declareTimelineButton(id, {
				title: () => wordsNow(client).title,
				icon: client.icon,
				order: client.order,
				before: client.pages.find(page => page.navigation !== undefined)?.navigation?.before,
				allowed: allowedBy(id, policies),
				state: () => outcomeOf(id).value,
				open: openIfOnDemand,
			});
			declared.set(key, { id, unused: true, remove: () => ports.removeTimelineButton(id) });
		}

		for (const widget of client.widgets) {
			const { name, page, policies } = widget;
			// 起動の時に読むプラグインの、行き先も決まりも書いていないウィジェットは、code が足すまで出さない
			if (typeof name !== 'string' || !/^[A-Za-z0-9_.-]+$/.test(name) || (client.load === 'start' && page === undefined && policies === undefined)) continue;
			void boot.ready.icons();
			wordsNow(client);
			const key = `${id}:widget:${name}`;
			kept.add(key);
			if (declared.has(key)) continue;
			declared.set(key, {
				id,
				unused: true,
				remove: ports.declareWidget(id, {
					name,
					title: () => wordOf(wordsNow(client), widget.title) ?? wordsNow(client).title,
					icon: client.icon,
					link: () => {
						const opened = page === undefined ? null : openedPage(page);
						return opened == null ? null : { path: opened.at, title: pageWords(opened.page) };
					},
					allowed: allowedBy(id, policies),
					state: () => outcomeOf(id).value,
					offText: () => i18n.tsx.honiplugPluginNotEnabled({ name: wordsNow(client).title }),
					open: openIfOnDemand,
				}),
			});
		}
	}
	for (const [key, item] of declared) {
		if (kept.has(key)) continue;
		item.remove();
		declared.delete(key);
	}
}

/** code が起きた後に残っている、足されなかったウィジェットの枠やボタンを、外す */
function dropUnused(boot: Boot, id: string): void {
	for (const item of boot.declared.values()) {
		if (item.id === id && item.unused) item.remove();
	}
}

async function runPlugin(boot: Boot, client: PluginClient, entry: string): Promise<void> {
	if (isPluginStopped(client.id)) return;
	const { ready, ports } = boot;
	boot.running.add(client.id);
	// 読んでいる間に無効になった知らせも受けるよう、読み始める前に聞き始める
	watchServer(boot);
	try {
		await Promise.all([ready.loadLibrary(), ports.loadParts()]);

		const module = await import(/* @vite-ignore */ assetUrl(client, entry)).catch(async (err) => {
			// 読めないこと（404 を含む）は、取り消しの合図にしない。1回だけ取り直して、残りを起こすかはその応答で決める
			boot.refetched ??= fetchList(AbortSignal.timeout(LAUNCH_DEADLINE_MS)).then(list => {
				boot.allowed = list ?? [];
				// 開いた時に読む物で、まだ読んでいないものは、開いた時に取り直す
				if (list == null) boot.listed.filter(x => x.load !== 'opened' || boot.launches.has(x.id)).forEach(x => settle(x.id, 'failed'));
			});
			await boot.refetched;
			throw err;
		});
		const words = await ready.words(client);
		if (isAllowed(boot, client) && !isPluginStopped(client.id)) {
			await module.launch(createClientHost(ports.host, ports.createPluginPorts({ name: client.id, title: words.title }), client, boot.slots, words));
			dropUnused(boot, client.id);
			settle(client.id, 'done');
		} else {
			settle(client.id, 'off');
		}
	} catch (err) {
		failedPlugins.add(client.id);
		clearPages(boot.slots, client.id);
		ports.removeAdded(client.id);
		// 取り消された（取り直した一覧に無い）ものは、無効のまま
		settle(client.id, isAllowed(boot, client) ? 'failed' : 'off');
		console.error('Failed to launch honiplug plugin:', client.id, err);
	}
}

/** 1 つのプラグインは、1 回だけ起こす。2 つ目の呼び出しは、同じ読み込みを待つ */
function launch(boot: Boot, client: PluginClient, entry: string): Promise<void> {
	let launching = boot.launches.get(client.id);
	if (launching == null) {
		launching = runPlugin(boot, client, entry);
		boot.launches.set(client.id, launching);
	}
	return launching;
}

/** 取り直した一覧（取れなければ null）に、画面を合わせる。経路と宣言は、起こす前に決め直す */
function adoptList(boot: Boot, screens: Screens, fetched: PluginClient[] | null): void {
	boot.allowed = fetched ?? [];
	boot.listed = fetched ?? boot.ready.embedded;
	claimRoutes(boot.slots, boot.listed, boot.titleOf, screens, boot.ports.addRoute);
	declare(boot, screens, boot.listed);
	for (const client of boot.listed.filter(isUsable)) boot.running.add(client.id);
	// 宣言だけで出している物が在れば、切られた知らせを聞く
	if ($i != null && boot.listed.some(isUsable)) watchServer(boot);
}

/** 起動の時に読む物を、一覧の順に起こす。起こさない物（切れている・読まない）は、ここで決める。期限（expired）を過ぎたら、待たない */
async function startListed(boot: Boot, expired: Promise<void>): Promise<void> {
	// 一覧の順に呼んで、順に待つ。期限を過ぎたら、残りは待たずに呼ぶ
	const settling: Promise<unknown>[] = [];
	for (const client of boot.listed) {
		if (client.entry == null || !isAllowed(boot, client) || client.load === 'never') {
			// 題が出てから、「有効になっていません」にする
			if (client.load === 'start') settling.push(boot.ready.words(client).then(() => settle(client.id, 'off')));
			else settle(client.id, 'off');
		} else if (client.load === 'start') {
			const launching = Promise.race([boot.ready.icons(), expired]).then(() => launch(boot, client, client.entry!));
			settling.push(launching);
			await Promise.race([launching, expired]);
		}
	}

	await Promise.race([Promise.all(settling), expired.then(() => sleep(SETTLE_AFTER_DEADLINE_MS))]);
	for (const client of boot.listed) {
		if (client.load === 'start') expire(client.id);
	}
}

/** 画面を開いた後に読む物を、一覧の順に起こす */
async function startShown(boot: Boot): Promise<void> {
	for (const client of boot.listed.filter(x => x.load === 'shown')) {
		if (client.entry == null || !isAllowed(boot, client)) continue;
		const launching = Promise.race([boot.ready.icons(), sleep(LAUNCH_DEADLINE_MS)]).then(() => launch(boot, client, client.entry!));
		await Promise.race([launching, sleep(LAUNCH_DEADLINE_MS)]);
		expire(client.id);
	}
}

/** 一覧が取れない間に「読み込めない」にする物。開いた時に読む物は、開いた時に取り直す */
const waitingForList = (boot: Boot): readonly PluginClient[] => boot.listed.filter(x => x.load !== 'opened');

/** 間を空けて一覧を取り直し、取れたら、画面を合わせ直して起こす。開いた時にだけ読む物しか無ければ、何もしない */
async function startAfterRetry(boot: Boot, screens: Screens): Promise<void> {
	if (!boot.listed.some(x => isUsable(x) && (x.load === 'start' || x.load === 'shown'))) return;
	const list = await fetchListUntilAnswered();
	for (const client of waitingForList(boot)) {
		if (!boot.launches.has(client.id) && !isPluginStopped(client.id)) outcomeOf(client.id).value = 'pending';
	}
	adoptList(boot, screens, list);
	await startListed(boot, sleep(LAUNCH_DEADLINE_MS));
}

/** 開いた時に読む。承認を確かめ直してから動かす */
async function openOnDemand(boot: Boot, answered: Promise<unknown>, id: string): Promise<void> {
	if (boot.launches.has(id) || isPluginStopped(id)) return;
	let done = false;
	const run = (async () => {
		await answered;
		const fresh = await fetchList(AbortSignal.timeout(LAUNCH_DEADLINE_MS));
		const client = boot.listed.find(x => x.id === id);
		const found = fresh?.find(x => x.id === id);
		if (client == null || (fresh != null && (found == null || !isUsable(found)))) {
			settle(id, 'off');
		} else if (found == null || found.digest !== client.digest || client.entry == null) {
			// 一覧が取れないか、画面を開いた後に中身が替わった。読み込み直せば直る
			settle(id, 'failed');
		} else {
			boot.allowed = fresh!;
			await Promise.race([boot.ready.icons(), sleep(LAUNCH_DEADLINE_MS)]);
			await launch(boot, client, client.entry);
		}
	})().then(() => { done = true; });
	await Promise.race([run, sleep(LAUNCH_DEADLINE_MS)]);
	if (!done) expire(id);
}

function handleStops(boot: Boot): void {
	onPluginStopped((id) => {
		outcomeOf(id).value = 'off';
		clearPages(boot.slots, id);
		// この画面で動いていないもの（前から切れている物）には、案内を出さない
		if (boot.running.has(id)) suggestReload();
	});
}

/** 返るのは、画面を開いた後に読むプラグインを起こす関数（画面を開いた後に呼ぶ） */
export async function launchPluginClients(ports: PluginClientPorts): Promise<(() => void) | null> {
	const ready = preparePluginClients(ports.loadIcons);
	if (ready == null) return null;

	const expired = new Promise<void>(resolve => ready.deadline.signal.addEventListener('abort', () => resolve(), { once: true }));
	window.setTimeout(() => ready.deadline.abort(), LAUNCH_DEADLINE_MS);

	const boot = createBoot(ready, ports);
	const screens: Screens = { outcomeOf, open: id => void openOnDemand(boot, answered, id) };
	handleStops(boot);

	const fetchedRef = shallowRef(false);
	/** 1 回目の答えに、画面を合わせる */
	const answered = ready.fetched.then(fetched => {
		fetchedRef.value = true;
		adoptList(boot, screens, fetched);
		return fetched;
	});

	forSettings = {
		iconOf: id => boot.listed.find(x => x.id === id)?.icon,
		read: (id) => {
			const wanted = (): PluginClient[] => boot.listed.filter(x => isUsable(x) && x.load !== 'never' && (id === null || x.id === id));
			void answered.then(() => {
				for (const client of wanted()) if (client.load === 'opened') screens.open(client.id);
			});
			return () => !fetchedRef.value || wanted().some(x => outcomeOf(x.id).value === 'pending');
		},
	};

	// 画面が開く前に、埋まった一覧で経路を取り、宣言だけで出す物を出す。直接開いたページは、決まるまで待ちの印になる
	claimRoutes(boot.slots, ready.embedded, boot.titleOf, screens, ports.addRoute);
	declare(boot, screens, ready.embedded);

	const failAll = (err: unknown): void => {
		console.error('Failed to launch honiplug plugins:', err);
		for (const client of boot.listed) settle(client.id, 'failed');
	};
	/** 画面を開く前に待つのは、1 回目の答えの分だけ */
	const starting = answered.then(async fetched => {
		if (fetched != null) await startListed(boot, expired);
		// 一覧が取れなかったのは、無効ではなく、読み込めなかった
		else for (const client of waitingForList(boot)) settle(client.id, 'failed');
	}).catch(failAll);
	/** 起こしてよい一覧が取れた */
	const listedByServer = answered.then(async fetched => {
		if (fetched == null) await startAfterRetry(boot, screens);
	}).catch(failAll);

	if (ready.embedded.some(x => x.load === 'start')) await Promise.race([starting, sleep(SCREEN_WAIT_MS)]);

	return () => {
		void listedByServer.then(() => startShown(boot)).catch(err => console.error('Failed to launch honiplug plugins after the screen:', err));
	};
}
