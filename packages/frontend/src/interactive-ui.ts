/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, defineAsyncComponent, defineComponent, h, ref, shallowReactive, shallowRef, watch } from 'vue';
import * as Misskey from 'misskey-js';
import { lang, isSafeMode } from '@@/js/config.js';
import type { App, Component, Ref } from 'vue';
import type { SuperMenuDef } from '@/components/MkSuperMenu.vue';
import type { MenuItem } from '@/types/menu.js';
import type { RouteDef } from '@/lib/nirax.js';
import type { HostWidget, WidgetHandle } from '@/interactive-ui-widget.js';
import type { SearchIndexItem } from '@/utility/inapp-search.js';
import { $i, iAmAdmin } from '@/i.js';
import { instance } from '@/instance.js';
import { useStream } from '@/stream.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { navbarItemDef } from '@/navbar.js';
import { mainRouter } from '@/router.js';
import { ROUTE_DEF } from '@/router.definition.js';
import { ACHIEVEMENT_TYPES, claimAchievement } from '@/utility/achievements.js';
import { deviceKind } from '@/utility/device-kind.js';
import { prefer } from '@/preferences.js';
import { store } from '@/store.js';
import { registerPlace } from '@/interactive-ui-place.js';
import { popup } from '@/os.js';
import { UserPreview } from '@/directives/user-preview.js';
import { isTouchUsing } from '@/utility/touch.js';
import { registerMissingWidgets, registerWidget } from '@/interactive-ui-widget.js';
import { launchPluginClients, preparePluginClients } from '@/interactive-ui-clients.js';
import { i18n } from '@/i18n.js';
import XPage from '@/pages/interactive-ui.vue';
import XDisabledPage from '@/pages/interactive-ui-disabled.vue';

// interactive-ui のプラグインに渡すホストの口
// プラグインのコードはビルドに含めず、サーバーから読み込む。同意・権限・語彙はここでは持たない
// 起こし方は2つで、文書の印（meta name="interactive-ui-loader" content="boot"）があるかで決める。届いたデータでは決めない
// 印がなければ、サーバーの一覧（pluginClients）で起こす（interactive-ui-clients.ts）。有効・無効の正はサーバー
// 印があれば、決まったURLのモジュールが一覧を出す形。サーバー全体で無効にされたプラグインは起動せず（切り替えはリロード後に反映される）、追加するはずだったページのパスには、無効であることを知らせるページを置く
// ホストが持つのは入口の枠（ノートメニューの項目の位置、ページの枠、ナビゲーションバーの項目、どのページにも残る面の置き場所、本体の画面の中の名前つきの置き場所、ウィジェットの枠、「設定 → プラグイン」の中の節）だけで、処理中やエラーのダイアログはプラグインが描画する
// 保存の置き場はプラグインごとのレジストリで、中身の意味はプラグインが決める

type MenuEntry = {
	text: string;
	icon?: string;
	danger?: boolean;
	action: () => void;
};

type NoteMenuProvider = (pointed: {
	note: Misskey.entities.Note;
	/** 呼び出し済みの notes/state の結果 */
	state: Promise<unknown>;
}) => readonly (MenuEntry | Promise<MenuEntry>)[];

export type HostPage = {
	path: string;
	title: string;
	icon?: string;
	/** コンテナに描画し、取り外す関数を返す */
	mount: (container: Element) => () => void;
};

type HostPersistent = {
	/** コンテナに描画し、取り外す関数を返す。コンテナはページを移っても残る */
	mount: (container: Element) => () => void;
};

type NavigationItem = {
	/** 遷移先 */
	path: string;
	title: string;
	icon?: string;
};

/** 1人のユーザーの、1つのプラグインの保存（中身はホストは読まない） */
type HostStorage = {
	/** 保存していなければ undefined */
	read: () => Promise<unknown>;
	write: (value: unknown) => Promise<void>;
	/** ほかの端末やタブを含め、値が書かれるたびに呼ぶ。戻り値の関数でやめる */
	watch: (changed: (value: unknown) => void) => () => void;
};

/** 設定の面の項目1つ（設定の検索の索引に足す） */
type SettingsItem = {
	/** 面の中で重ならない鍵 */
	key: string;
	label: string;
	/** 探す文（説明） */
	texts: readonly string[];
	/** 外側の項目の鍵 */
	parent?: string;
};

type SettingsPart = {
	/** コンテナに描画し、取り外す関数を返す。marked は、検索の結果から開いたときに示す項目の鍵 */
	mount: (container: Element, marked?: string | null) => () => void;
	items?: readonly SettingsItem[];
};

/** プラグインごとに用意する口。名前のある（一覧に載る）プラグインにだけ渡す */
export type PluginPorts = {
	/** 「設定 → プラグイン」の、このプラグインの表示名の節の中に描画するものを登録する */
	settings: (settings: SettingsPart) => void;
	storage: HostStorage;
};

export type Host = {
	user: () => { id: string; username: string; name: string | null; avatarUrl: string | null; isAdmin: boolean; isModerator: boolean; } | null;
	language: () => string;
	origin: string;
	token: () => string | null;
	noteMenu: (provide: NoteMenuProvider) => void;
	page: (page: HostPage) => void;
	navigation: (item: NavigationItem) => {
		indicate: (on: boolean) => void;
		/** 項目を出す・隠す（初めは出ている） */
		show: (on: boolean) => void;
	};
	/** どのページにも残る面（再生中の曲、続いている通話、送信中のファイルなど）を1つ足す */
	persistent: (surface: HostPersistent) => {
		/** 面を出す・消す（初めは消えている） */
		show: (on: boolean) => void;
	};
	/** 本体の画面の中の、名前つきの置き場所（interactive-ui-place.ts）に描画するものを登録する。置き場所ごとに、いくつでも登録できる */
	place: typeof registerPlace;
	/** ウィジェットを1つ足す（interactive-ui-widget.ts）。ウィジェットの一覧に名前が出て、ユーザーが置くと、本体のウィジェットと同じ枠の中に描画される */
	widget: (widget: HostWidget) => WidgetHandle;
	/** アニメーションの設定。falseなら、動く装飾を止まった形にする */
	animation: () => boolean;
	/** 要素に本家の吹き出し（v-tooltip と同じ箱・同じ間）を付ける。文は出すたびに読み、null なら出さない */
	tooltip: (element: HTMLElement, text: () => string | null) => void;
	/** 要素に本家の利用者の紹介の窓（v-user-preview と同じ）を付ける。返るのは、外す関数。タッチの端末では出さない */
	userPreview: (element: HTMLElement, userId: string) => () => void;
	claimAchievement: (name: string) => void;
	/** クライアント内のパスへ、ページを読み込み直さずに移る */
	navigate: (path: string) => void;
};

/** 載っているプラグイン1つの記述。データと、起動する関数 */
type HostedPlugin = {
	/** 他と重ならない名前（英数字と `_`・`.`・`-`）。有効・無効の記録のキーになる */
	name: string;
	version: string;
	/** 表示名 */
	title: string;
	description?: string;
	icon?: string;
	/** このプラグインが新しく追加するページのパス。無効の間は、ホストが無効であることを知らせるページを置く */
	path?: string;
	/** 有効なときだけ、1度呼ぶ */
	launch: (host: Host & PluginPorts) => Promise<void>;
	/** いま有効にできるか。管理画面を開いたときだけ呼ぶ（起動時には呼ばない）。なければ、いつでも有効にできる */
	usable?: (host: Host) => Promise<{ usable: true; } | { usable: false; reason: string; }>;
};

type PluginModule = {
	plugins?: (language: string) => readonly HostedPlugin[];
	/** 一覧を出さない古い形。名前のないプラグイン1つ（常に有効）として起動する */
	launch?: (host: Host) => Promise<void>;
};

export type HostedPluginState = Omit<HostedPlugin, 'launch' | 'usable'> & {
	/** 起動時の結果。disabled はサーバー全体で無効、safeMode はセーフモードのため起動していない */
	status: 'launched' | 'failed' | 'disabled' | 'safeMode';
	/** 起動に失敗した理由 */
	error: string | null;
};

const PLUGIN_URL = '/interactive-ui/boot.js';
/** 起動の初めに1度だけ読む。印のない文書では、サーバーが承認したプラグインしか起こさない */
const loadsFromBoot = window.document.head.querySelector('meta[name="interactive-ui-loader"]')?.getAttribute('content') === 'boot';
const PLUGIN_NAME = /^[\w.-]+$/;
// scope には `.` や `-` が使えないので、プラグインの名前はキーにする
const REGISTRY_SCOPE = ['client', 'interactiveUi'];

/** 載っているプラグインと、起動時の結果（一覧の順） */
export const hostedPlugins = shallowRef<readonly HostedPluginState[]>([]);

/** 「設定 → プラグイン」に節を持つプラグイン（登録した順） */
export const pluginSettings = shallowRef<readonly {
	name: string;
	title: string;
	parts: readonly SettingsPart[];
}[]>([]);

/** 設定の検索の印（URL の # より後）。項目の鍵は、面の中でだけ重ならないので、プラグインと面の順を添える */
export const pluginSettingsMarkerId = (name: string, part: number, key: string): string => `interactive-ui.${name}.${part}.${key}`;

/**
 * 面の項目の並びは、プラグインが渡した物。読む所で例外が起きたら、そのプラグインの分だけ載せない（設定の画面と検索は開く）
 */
export function fromPluginItems<T>(name: string, read: () => T[]): T[] {
	try {
		return read();
	} catch (err) {
		console.error('Failed to read the settings items of interactive-ui plugin:', name, err);
		return [];
	}
}

/**
 * 設定の検索の索引に、プラグインの設定の項目を足す（本体の「プラグイン」の下に、プラグインの表示名を親にして）
 * 画面を開いた後に起きたプラグインの分も出るよう、返した配列の中身を、後から足す（設定の画面の setup で呼ぶ）
 */
export function withPluginSettingsIndex(index: SearchIndexItem[]): SearchIndexItem[] {
	const root = index.find(x => x.path === '/settings/plugin' && x.parentId == null);
	if (root == null || isSafeMode) return index;

	const combined = shallowReactive([...index]);
	watch(pluginSettings, (listed) => {
		combined.splice(index.length, combined.length, ...listed.flatMap(({ name, title, parts }) => {
			const group = `interactive-ui.${name}`;
			const items = fromPluginItems(name, () => parts.flatMap((part, i) => (part.items ?? []).map(item => ({
				id: pluginSettingsMarkerId(name, i, item.key),
				parentId: item.parent == null ? group : pluginSettingsMarkerId(name, i, item.parent),
				label: item.label,
				keywords: [title, name],
				texts: [...item.texts],
			}))));
			// プラグインの表示名は、親の名前としてだけ出す（検索の結果には出さない）
			return items.length === 0 ? [] : [{ id: group, parentId: root.id, label: title, keywords: [], texts: [], unlisted: true }, ...items];
		}));
	}, { immediate: true });
	return combined;
}

/** プラグインの名前から、いま有効にできるかを答える関数 */
const usabilityChecks = new Map<string, () => Promise<{ usable: true; } | { usable: false; reason: string; }>>();

/** プラグインをいま有効にできない理由（プラグインが渡した文）。有効にできるか、プラグインが答えを持たなければ null */
export async function pluginUnusableReason(name: string): Promise<string | null> {
	try {
		const answer = await usabilityChecks.get(name)?.();
		return answer != null && !answer.usable ? answer.reason : null;
	} catch (err) {
		// 答えられなかったプラグインは、有効にできるものとして扱う
		console.error('Failed to ask whether interactive-ui plugin is usable:', name, err);
		return null;
	}
}

/**
 * サーバー全体で無効にされたプラグインの名前
 * meta の clientOptions.interactiveUi.disabled（本体の型にないキー）を、形を確かめて読む。記録がなければ、どれも有効
 */
export function disabledPluginNames(clientOptions: unknown): string[] {
	const record = (clientOptions as { interactiveUi?: unknown; } | null | undefined)?.interactiveUi;
	if (record == null) return [];

	const disabled = (record as { disabled?: unknown; }).disabled;
	if (Array.isArray(disabled) && disabled.every(x => typeof x === 'string')) return disabled;

	// 名前の並びとして読めない記録は、記録なし（どれも有効）として扱う
	console.warn('interactive-ui: clientOptions.interactiveUi.disabled is not a list of names:', record);
	return [];
}

let noteMenuProvider: NoteMenuProvider | null = null;

// どのページにも残る面の置き場所。足された面を、同じ角に縦に積む
// ホストが決めるのは置き場所だけで、箱の見た目（背景・影・角丸・余白・幅）はプラグインが描画する
// 重なり順: ページより上、ドロワーメニュー（z-index: 1001）・ウィンドウ・ダイアログ・メニュー・ツールチップ・トーストより下
const PERSISTENT_MARGIN = 16;
// スマホ表示の判定は ui/universal.vue の MOBILE_THRESHOLD に合わせる
const MOBILE_THRESHOLD = 500;
let persistentStack: HTMLElement | null = null;

function placePersistentStack(stack: HTMLElement): void {
	// スマホ表示ではフッターメニューの上、PC表示では左のナビゲーションバーを避けて右下に置く
	const isMobile = deviceKind === 'smartphone' || window.innerWidth <= MOBILE_THRESHOLD;
	const bottomSpacing = isMobile ? 'var(--MI-minBottomSpacing, 0px)' : '0px';
	stack.style.left = isMobile ? `${PERSISTENT_MARGIN}px` : 'auto';
	stack.style.right = isMobile ? 'auto' : `${PERSISTENT_MARGIN}px`;
	stack.style.bottom = `calc(${bottomSpacing} + ${PERSISTENT_MARGIN}px)`;
	stack.style.maxHeight = `calc(100dvh - ${bottomSpacing} - ${PERSISTENT_MARGIN * 2}px)`;

	// 下の角に出る通知のポップアップと接続状態の表示を、面の高さぶん上にずらす（ui/_common_/common.vue, stream-indicator.vue）
	const inset = stack.offsetHeight > 0 ? `${stack.offsetHeight + PERSISTENT_MARGIN}px` : '0px';
	const rootStyle = window.document.documentElement.style;
	// スマホ表示では画面の幅いっぱいになりうるので、左右どちらの角も占める
	rootStyle.setProperty('--MI-interactiveUiPersistentInsetLeft', isMobile ? inset : '0px');
	rootStyle.setProperty('--MI-interactiveUiPersistentInsetRight', inset);
}

function getPersistentStack(): HTMLElement {
	if (persistentStack != null) return persistentStack;

	const stack = window.document.createElement('div');
	stack.style.cssText = `position: fixed; z-index: 1000; display: flex; flex-direction: column; gap: 8px; max-width: calc(100vw - ${PERSISTENT_MARGIN * 2}px);`;
	window.document.body.appendChild(stack);
	new ResizeObserver(() => placePersistentStack(stack)).observe(stack);
	window.addEventListener('resize', () => placePersistentStack(stack), { passive: true });
	placePersistentStack(stack);

	persistentStack = stack;
	return stack;
}

/** 既存のルートにないパスを、ログインが必要なルートとして追加する（末尾の `/:(*)` より前に置く）。返るのは、外す関数 */
function addRoute(path: string, component: Component): () => void {
	const added: RouteDef = { path, component, loginRequired: true };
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

/** 本家の v-user-preview（directives/user-preview.ts）の mounted と同じ: タッチの端末では付けない */
function attachUserPreview(element: HTMLElement, userId: string): () => void {
	if (isTouchUsing) return () => {};
	const preview = new UserPreview(element, userId);
	return () => preview.dispose();
}

/**
 * 本家の v-tooltip と同じ箱（MkTooltip）・同じ間・同じ触り方を、要素に付ける。要素が文書から外れたら、出ている吹き出しは閉じる
 * （v-tooltip の directive は document.body.contains で確かめるので、プラグインの影の木の中の要素には出ない）
 */
function attachTooltip(element: HTMLElement, text: () => string | null): void {
	let shown: Ref<boolean> | null = null;
	let timer: number | null = null;
	const close = (): void => {
		if (shown != null) shown.value = false;
		shown = null;
	};
	const show = (): void => {
		const value = text();
		if (shown != null || value == null || !element.isConnected) return;
		const showing = ref(true);
		shown = showing;
		const { dispose } = popup(defineAsyncComponent(() => import('@/components/MkTooltip.vue')), { showing, text: value, direction: 'top', anchorElement: element }, {
			closed: () => dispose(),
		});
		const watch = (): void => {
			if (!showing.value) return;
			if (!element.isConnected) close();
			else window.requestAnimationFrame(watch);
		};
		window.requestAnimationFrame(watch);
	};
	const later = (run: () => void): void => {
		if (timer != null) window.clearTimeout(timer);
		timer = window.setTimeout(run, 100);
	};
	element.addEventListener(isTouchUsing ? 'touchstart' : 'mouseenter', () => later(show), { passive: true });
	element.addEventListener(isTouchUsing ? 'touchend' : 'mouseleave', () => later(close), { passive: true });
	element.addEventListener('click', () => {
		if (timer != null) window.clearTimeout(timer);
		close();
	}, { passive: true });
	element.addEventListener('selectstart', event => event.preventDefault());
}

const createHost = (app: App): Host => ({
	user: () => $i == null ? null : { id: $i.id, username: $i.username, name: $i.name, avatarUrl: $i.avatarUrl, isAdmin: $i.isAdmin, isModerator: $i.isModerator },
	language: () => lang,
	origin: window.location.origin,
	token: () => $i?.token ?? null,
	noteMenu: (provide) => {
		noteMenuProvider = provide;
	},
	page: (page) => {
		const component = defineComponent(() => () => h(XPage, { page }));
		const route: RouteDef | undefined = ROUTE_DEF.find(x => x.path === page.path);

		if (route == null) {
			addRoute(page.path, component);
			return;
		}

		if (!('component' in route)) throw new Error('no page route for: ' + page.path);

		// 未ログインなら、ルーターのログイン誘導に任せる
		if (route.loginRequired && $i == null) return;

		route.component = component;
	},
	navigation: (item) => {
		const indicated = ref(false);
		const shown = ref(true);

		// ユーザーがナビゲーションバーに追加していなければ「もっと！」の中に出る
		navbarItemDef['interactiveUi:' + item.path] = {
			title: item.title,
			icon: item.icon ?? 'ti ti-plug',
			show: computed(() => $i != null && shown.value),
			indicated: computed(() => indicated.value),
			to: item.path,
		};

		return {
			indicate: (on) => {
				indicated.value = on;
			},
			show: (on) => {
				shown.value = on;
			},
		};
	},
	persistent: (surface) => {
		// 面が画面に収まらないときは、プラグインが描画した箱の中でスクロールできるよう、高さを縮められるコンテナにする
		const container = window.document.createElement('div');
		container.style.cssText = 'display: none; flex-direction: column; min-height: 0;';
		getPersistentStack().appendChild(container);
		surface.mount(container);

		return {
			show: (on) => {
				container.style.display = on ? 'flex' : 'none';
			},
		};
	},
	place: registerPlace,
	widget: (widget) => registerWidget(app, widget),
	animation: () => prefer.s.animation,
	tooltip: attachTooltip,
	userPreview: attachUserPreview,
	claimAchievement: (name) => {
		const type = ACHIEVEMENT_TYPES.find(x => x === name);
		if (type != null) claimAchievement(type);
	},
	navigate: (path) => {
		mainRouter.pushByPath(path);
	},
});

const createPluginPorts = ({ name, title }: { name: string; title: string; }): PluginPorts => ({
	settings: (part) => {
		const listed = pluginSettings.value.find(x => x.name === name);
		pluginSettings.value = listed == null
			? [...pluginSettings.value, { name, title, parts: [part] }]
			: pluginSettings.value.map(x => x === listed ? { ...x, parts: [...x.parts, part] } : x);
	},
	storage: {
		read: async () => {
			// i/registry/get はキーがないとエラーになるので、まとめて読む
			const stored = await misskeyApi('i/registry/get-all', { scope: REGISTRY_SCOPE }) as Record<string, unknown>;
			return Object.hasOwn(stored, name) ? stored[name] : undefined;
		},
		write: async (value) => {
			await misskeyApi('i/registry/set', { scope: REGISTRY_SCOPE, key: name, value });
		},
		watch: (changed) => {
			// リアルタイムモードを切っている利用者では、本体と同じく、WebSocket を開かない
			if (!store.s.realtimeMode) return () => {};
			const connection = useStream().useChannel('main');
			connection.on('registryUpdated', ({ scope, key, value }) => {
				if (key === name && scope?.join('/') === REGISTRY_SCOPE.join('/')) changed(value);
			});
			return () => connection.dispose();
		},
	},
});

function dropSettings(name: string): void {
	pluginSettings.value = pluginSettings.value.filter(x => x.name !== name);
}

/** サーバーが承認した一覧で起こす画面か（管理の一覧と保存先も、サーバーの口になる） */
export const interactiveUiFromServer = !loadsFromBoot;

/** 管理画面の「プラグイン」の項目。サーバーの一覧で起こす画面では、口が管理者だけなので、管理者にだけ出す */
export function interactiveUiAdminItems(routeName: string | undefined): SuperMenuDef['items'] {
	return loadsFromBoot || iAmAdmin ? [{ icon: 'ti ti-plug', text: i18n.ts.plugins, to: '/admin/plugins', active: routeName === 'plugins' }] : [];
}

/** ノートメニューの「お気に入り」の位置に出す項目。プラグインが登録していなければ null */
export function noteMenuItems(note: Misskey.entities.Note, state: Promise<unknown>): MenuItem[] | null {
	if (noteMenuProvider == null) return null;

	try {
		return [...noteMenuProvider({ note, state })];
	} catch (err) {
		console.error('Failed to get note menu items from interactive-ui plugin:', err);
		return null;
	}
}

/**
 * プラグインの起動のあいだは、つかまえ忘れた例外と Promise の失敗を記録するだけにする
 * （boot.js の見張りは、画面全体を「読み込みに失敗しました」にする）。終わったら戻す
 */
async function loggingUncaughtErrors(run: () => Promise<void>): Promise<void> {
	const { onerror, onunhandledrejection } = window;
	window.onerror = (event) => { console.error('Uncaught error while launching interactive-ui plugins:', event); };
	window.onunhandledrejection = (event) => { console.error('Unhandled rejection while launching interactive-ui plugins:', event.reason); };
	try {
		await run();
	} finally {
		window.onerror = onerror;
		window.onunhandledrejection = onunhandledrejection;
	}
}

/** 起動の初めに呼ぶ。一覧の取り直しと、プラグインの file の取得を、本体の用意と同時に始める（code は動かさない） */
export function prepareInteractiveUi(): void {
	if (loadsFromBoot) return;
	// プラグインのまわりで何が起きても、本体の起動は続ける
	try {
		preparePluginClients(loadAllIcons);
	} catch (err) {
		console.error('Failed to prepare interactive-ui plugins:', err);
	}
}

export async function launchInteractiveUi(app: App): Promise<void> {
	await loggingUncaughtErrors(() => launchAll(app));
}

async function launchAll(app: App): Promise<void> {
	if (loadsFromBoot) {
		await launchPlugins(app);
	} else {
		// プラグインのまわりで何が起きても、画面は開く
		try {
			await launchPluginClients({
				host: createHost(app),
				createPluginPorts,
				addRoute,
				dropSettings,
				loadIcons: loadAllIcons,
			});
		} catch (err) {
			console.error('Failed to launch interactive-ui plugins:', err);
		}
	}

	// プラグインが足さなかった（置かれていない・無効・壊れている・セーフモード）のに、保存された並びに残っているウィジェットには、代わりの枠を用意する
	registerMissingWidgets(app, prefer.s.widgets.map(x => x.name));
}

async function launchPlugins(app: App): Promise<void> {
	// プラグインが置かれていないサーバーでは読み込みに失敗する。その場合は何もしない
	// 置かれているのに壊れている場合に気づけるよう、理由は残す
	const module: PluginModule | null = await import(/* @vite-ignore */ PLUGIN_URL).catch((err) => {
		console.info('interactive-ui plugin is not loaded:', err);
		return null;
	});
	if (module == null) return;

	if (typeof module.plugins !== 'function') {
		if (isSafeMode || typeof module.launch !== 'function') return;

		await loadAllIcons();
		try {
			await module.launch(createHost(app));
		} catch (err) {
			console.error('Failed to launch interactive-ui plugin:', err);
		}
		return;
	}

	let listed: readonly HostedPlugin[];
	try {
		listed = module.plugins(lang);
	} catch (err) {
		console.error('Failed to list interactive-ui plugins:', err);
		return;
	}

	await loadAllIcons();

	const disabled = disabledPluginNames(instance.clientOptions);
	const host = createHost(app);
	const states: HostedPluginState[] = [];

	// 1つの起動が失敗しても、他は起動する
	for (const { launch, usable, ...about } of listed) {
		if (!PLUGIN_NAME.test(about.name) || typeof launch !== 'function' || states.some(x => x.name === about.name)) {
			console.error('Invalid or duplicated interactive-ui plugin:', about.name);
			continue;
		}

		if (typeof usable === 'function') usabilityChecks.set(about.name, () => usable(host));

		if (isSafeMode) {
			states.push({ ...about, status: 'safeMode', error: null });
			continue;
		}

		if (disabled.includes(about.name)) {
			states.push({ ...about, status: 'disabled', error: null });

			// 本体にあるパス（プラグインが置き換えるページ）は、本体のページのままにする
			if (about.path != null && !ROUTE_DEF.some(x => x.path === about.path)) {
				addRoute(about.path, defineComponent(() => () => h(XDisabledPage, { title: about.title, icon: about.icon })));
			}
			continue;
		}

		try {
			await launch({ ...host, ...createPluginPorts(about) });
			states.push({ ...about, status: 'launched', error: null });
		} catch (err) {
			// 起動に失敗したプラグインの節は出さない
			dropSettings(about.name);
			console.error('Failed to launch interactive-ui plugin:', about.name, err);
			states.push({ ...about, status: 'failed', error: err instanceof Error ? err.message : String(err) });
		}
	}

	hostedPlugins.value = states;
}

// 本体のアイコンフォントは、本体で使っているアイコンだけのサブセット。プラグインが指定するアイコン（一覧・ページ・ナビゲーションバー・メニュー・画面の中）も出せるよう、全てのアイコンのCSSを読み込む
async function loadAllIcons(): Promise<void> {
	if (!import.meta.env.DEV) await import('@tabler/icons-webfont/dist/tabler-icons.min.css');
}
