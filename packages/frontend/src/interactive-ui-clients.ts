/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineComponent, h, shallowRef } from 'vue';
import { isSafeMode, lang } from '@@/js/config.js';
import type { Component, ShallowRef } from 'vue';
import type { Host, HostPage, PluginPorts } from '@/interactive-ui.js';
import type { ClientPorts } from '@/interactive-ui-ports.js';
import type { RouteDef } from '@/lib/nirax.js';
import { $i } from '@/i.js';
import { claimPluginAchievement } from '@/interactive-ui-achievements.js';
import { createClientPorts } from '@/interactive-ui-ports.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { page as lazyPage, ROUTE_DEF } from '@/router.definition.js';
import XLoadingPage from '@/pages/_loading_.vue';
import XPage from '@/pages/interactive-ui.vue';
import XDisabledPage from '@/pages/interactive-ui-disabled.vue';

// サーバーが承認して有効にしたプラグインの一覧（meta の pluginClients）で起こす
// 起こすかを決めてよいのは、この起動で取り直した meta の応答だけ。保存してある instance は読まない（本体の fetchInstance は、なくなった欄を消さないので、取り消したプラグインが残る）
// 文書に埋まった一覧は、取り直すかどうか、先に取っておく file、取り直しの返事の前に置くページを決めるのにだけ使う（code は動かさない）
// 経路はサーバーの pages にあるものだけを、一覧の順に、起こす前に登録する。どのプラグインが何をするのかは、ホストは知らない
// 画面を開くのは、プラグインを少しだけ待った後。間に合わなかった物は、開いた画面に、後から出る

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

/** 経路の持ち主になった、一覧の 1 件 */
type Claim = Readonly<{ client: PluginClient; title: ShallowRef<string>; }>;

/** プラグインが名乗った経路。corePath があれば本体のページの置き換え、なければ足すページ */
type Slot = Readonly<{
	/** null は、取り直した一覧では誰の物でもない */
	claim: ShallowRef<Claim | null>;
	corePath: string | null;
	page: ShallowRef<HostPage | null>;
	/** pending は、まだ決まっていない（待ちの印）。off は有効でない。failed は起こそうとして失敗した（「有効になっていません」と分ける） */
	outcome: ShallowRef<'pending' | 'off' | 'failed'>;
	/** 足した経路を外す（本体のページの置き換えは、外さない） */
	remove: () => void;
}>;

export type PluginClientPorts = {
	host: Host;
	createPluginPorts: (about: { name: string; title: string; }) => PluginPorts;
	/** 本体にないパスを、経路に足す。返るのは、外す関数 */
	addRoute: (path: string, component: Component) => () => void;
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

/** 経路に置く画面。original は、置き換える本体のページ */
function slotComponent(slot: Slot, original: { component: Component; loginRequired: boolean; } | null): Component {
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
				if (claim != null && slot.outcome.value === 'pending') return h(XLoadingPage);
				if (original != null) return h(original.component, attrs);
				if (claim == null) return h(XNotFoundPage);
				return h(XDisabledPage, { title: claim.title.value, icon: claim.client.icon, failed: slot.outcome.value === 'failed' });
			};
		},
	});
}

/**
 * 一覧の順に経路の持ち主を決める。先に名乗った物が、起こせなくても持ち主のまま
 * 呼び直すと、持ち主を替える（埋まった一覧で決めた後に、取り直した一覧で決め直す）。どちらも、起こす前
 */
function claimRoutes(slots: Map<string, Slot>, listed: readonly PluginClient[], titleOf: (client: PluginClient) => ShallowRef<string>, addRoute: PluginClientPorts['addRoute']): void {
	const claimed = new Set<string>();

	for (const client of listed) {
		for (const { path, replace } of client.pages) {
			if (!isPagePath(path)) {
				console.warn('interactive-ui: ignored a page path of plugin:', client.id, path);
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

				const state = { claim: shallowRef<Claim | null>(null), page: shallowRef<HostPage | null>(null), outcome: shallowRef<'pending' | 'off' | 'failed'>('pending') };
				if (core != null && 'component' in core) {
					slot = { ...state, corePath: core.path, remove: () => {} };
					core.component = slotComponent(slot, { component: core.component, loginRequired: core.loginRequired === true });
				} else {
					let remove = (): void => {};
					slot = { ...state, corePath: null, remove: () => remove() };
					remove = addRoute(key, slotComponent(slot, null));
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

/** 自分のものでないパスへのページと導線は、例外にせず、記録して無視する（起動を途中で止めない） */
function createClientHost(host: Host, ports: PluginPorts, client: PluginClient, slots: ReadonlyMap<string, Slot>): Host & PluginPorts & ClientPorts {
	const { id } = client;
	const declares = (name: string): boolean => client.achievements.some(x => isRecord(x) && x.name === name);
	const own = (path: unknown): Slot | null => {
		const slot = isPagePath(path) ? slots.get(routeKey(path)) : undefined;
		if (slot?.claim.value?.client.id === id) return slot;
		console.warn('interactive-ui: the server did not give this path to plugin:', id, path);
		return null;
	};

	return {
		...host,
		...ports,
		...createClientPorts(id),
		page: (page) => {
			const slot = own(page.path);
			if (slot == null) return;
			slot.page.value = slot.corePath != null ? { ...page, path: slot.corePath } : page;
		},
		navigation: (item) => own(item.path) != null ? host.navigation(item) : { indicate: () => {}, show: () => {} },
		widget: (widget) => host.widget(widget.link != null && own(widget.link.path) == null ? { ...widget, link: undefined } : widget),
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
	title: (client: PluginClient) => Promise<string>;
	loadLibrary: () => Promise<void>;
	icons: Promise<void>;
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
	const titles = new Map<string, Promise<string>>();
	const title = (client: PluginClient): Promise<string> => {
		const key = assetUrl(client, '');
		const fetching = titles.get(key) ?? fetchTitle(client, deadline.signal);
		titles.set(key, fetching);
		return fetching;
	};
	let library: Promise<void> | null = null;
	const loadLibrary = (): Promise<void> => {
		// 束は、読み込むときにライブラリを受け取る
		library ??= import('@/interactive-ui-library/index.js').then(module => {
			(globalThis as { interactiveUiLibrary?: unknown; }).interactiveUiLibrary = module;
		});
		return library;
	};

	// 利用者の時計に依らないよう、文書の古さは見ずに、いつも取り直す
	const fetched = fetchList(deadline.signal);
	const icons = loadIcons().catch(err => console.error('Failed to load icons for interactive-ui plugins:', err));
	for (const client of embedded) {
		void title(client);
		if (client.entry == null || !isUsable(client)) continue;

		const preload = window.document.createElement('link');
		preload.rel = 'modulepreload';
		preload.href = assetUrl(client, client.entry);
		window.document.head.appendChild(preload);
		// 失敗は、起こすときに見る
		loadLibrary().catch(() => {});
	}

	prepared = { embedded, deadline, fetched, title, loadLibrary, icons };
	return prepared;
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => window.setTimeout(resolve, ms));

/** 取り直した一覧が許した物を、一覧の順に起こす */
async function runPluginClients({ host, createPluginPorts, addRoute, dropSettings }: PluginClientPorts, ready: Prepared, slots: Map<string, Slot>, titleOf: (client: PluginClient) => ShallowRef<string>, expired: Promise<void>): Promise<void> {
	const fetched = await ready.fetched;
	let allowed = fetched ?? [];
	const listed = fetched ?? ready.embedded;
	claimRoutes(slots, listed, titleOf, addRoute);

	const isAllowed = (client: PluginClient): boolean => isUsable(client) && allowed.some(x => x.id === client.id && x.digest === client.digest && isUsable(x));

	/** このプラグインの、まだ決まっていないページを決める。失敗は、決まった後でも失敗にする */
	const settle = (id: string, outcome: 'off' | 'failed'): void => {
		for (const slot of slots.values()) {
			if (slot.claim.value?.client.id === id && (outcome === 'failed' || slot.outcome.value === 'pending')) slot.outcome.value = outcome;
		}
	};
	// 一覧が取れなかったのは、無効ではなく、読み込めなかった
	if (fetched == null) listed.forEach(client => settle(client.id, 'failed'));

	let refetched: Promise<void> | null = null;

	const launch = async (client: PluginClient, entry: string): Promise<void> => {
		try {
			await ready.loadLibrary();

			const module = await import(/* @vite-ignore */ assetUrl(client, entry)).catch(async (err) => {
				// 読めないこと（404 を含む）は、取り消しの合図にしない。1回だけ取り直して、残りを起こすかはその応答で決める
				refetched ??= fetchList(AbortSignal.timeout(LAUNCH_DEADLINE_MS)).then(list => {
					allowed = list ?? [];
					if (list == null) listed.forEach(x => settle(x.id, 'failed'));
				});
				await refetched;
				throw err;
			});
			const title = await ready.title(client);
			if (isAllowed(client)) await module.launch(createClientHost(host, createPluginPorts({ name: client.id, title }), client, slots));
			settle(client.id, 'off');
		} catch (err) {
			dropSettings(client.id);
			// 取り消された（取り直した一覧に無い）ものは、無効のまま
			settle(client.id, isAllowed(client) ? 'failed' : 'off');
			console.error('Failed to launch interactive-ui plugin:', client.id, err);
		}
	};

	await Promise.race([ready.icons, expired]);

	// 一覧の順に呼んで、順に待つ。期限を過ぎたら、残りは待たずに呼ぶ
	const settling: Promise<unknown>[] = [];
	for (const client of listed) {
		if (client.entry != null && isAllowed(client)) {
			const launching = launch(client, client.entry);
			settling.push(launching);
			await Promise.race([launching, expired]);
		} else {
			// 題が出てから、「有効になっていません」にする
			settling.push(ready.title(client).then(() => settle(client.id, 'off')));
		}
	}

	await Promise.race([Promise.all(settling), expired.then(() => sleep(SETTLE_AFTER_DEADLINE_MS))]);
	for (const slot of slots.values()) {
		if (slot.outcome.value === 'pending') slot.outcome.value = 'failed';
	}
}

/** 返るのは、プラグインが全部起きたときか、SCREEN_WAIT_MS が過ぎたとき。起動は、その後も続く */
export async function launchPluginClients(ports: PluginClientPorts): Promise<void> {
	const ready = preparePluginClients(ports.loadIcons);
	if (ready == null) return;

	const expired = new Promise<void>(resolve => ready.deadline.signal.addEventListener('abort', () => resolve(), { once: true }));
	window.setTimeout(() => ready.deadline.abort(), LAUNCH_DEADLINE_MS);

	const titles = new Map<string, ShallowRef<string>>();
	const titleOf = (client: PluginClient): ShallowRef<string> => {
		const key = assetUrl(client, '');
		let title = titles.get(key);
		if (title == null) {
			const added = shallowRef(client.id);
			titles.set(key, added);
			void ready.title(client).then(value => added.value = value);
			title = added;
		}
		return title;
	};

	// 画面が開く前に、埋まった一覧で経路を取る。直接開いたページは、決まるまで待ちの印になる
	const slots = new Map<string, Slot>();
	claimRoutes(slots, ready.embedded, titleOf, ports.addRoute);

	const running = runPluginClients(ports, ready, slots, titleOf, expired).catch(err => {
		console.error('Failed to launch interactive-ui plugins:', err);
		for (const slot of slots.values()) slot.outcome.value = 'failed';
	});
	await Promise.race([running, sleep(SCREEN_WAIT_MS)]);
}
