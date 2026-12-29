/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineAsyncComponent, defineComponent, h, ref, shallowReactive, shallowRef, watch } from 'vue';
import * as Misskey from 'misskey-js';
import { lang, isSafeMode } from '@@/js/config.js';
import type { App, Component, Ref } from 'vue';
import type { SuperMenuDef } from '@/components/MkSuperMenu.vue';
import type { MenuItem, MenuLabel } from '@/types/menu.js';
import type { RouteDef } from '@/lib/nirax.js';
import type { HostWidget, WidgetHandle } from '@/honiplug-widget.js';
import type { SearchIndexItem } from '@/utility/inapp-search.js';
import type * as HoniPlugPartsModule from '@/honiplug-parts.js';
import type * as HoniPlugDialogsModule from '@/honiplug-dialogs.js';
import { $i, iAmAdmin } from '@/i.js';
import { useStream } from '@/stream.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { mainRouter } from '@/router.js';
import { ROUTE_DEF } from '@/router.definition.js';
import { ACHIEVEMENT_TYPES, claimAchievement } from '@/utility/achievements.js';
import { deviceKind } from '@/utility/device-kind.js';
import { prefer } from '@/preferences.js';
import { store } from '@/store.js';
import { registerPlace, stopPlaces } from '@/honiplug-place.js';
import { putNavigationItem, removeNavigationItem, removeNavigationItemsOf } from '@/honiplug-navigation.js';
import { isPluginStopped, onPluginStopped } from '@/honiplug-ports.js';
import { routeKey } from '@/honiplug-placement.js';
import { popup } from '@/os.js';
import { isTouchUsing } from '@/utility/touch.js';
import { declareWidget, registerMissingWidgets, registerWidget, stopWidgets } from '@/honiplug-widget.js';
import { declareTimelineButton, registerTimelineButton, removeTimelineButton, stopTimelineButtons } from '@/honiplug-timeline.js';
import type { HostTimelineButton, TimelineButtonHandle } from '@/honiplug-timeline.js';
import { launchPluginClients, preparePluginClients } from '@/honiplug-clients.js';
import { i18n } from '@/i18n.js';
import { pluginTips } from '@/tips.js';
import XPage from '@/pages/honiplug.vue';

// honiplug のプラグインに渡すホストの口
// プラグインのコードはビルドに含めず、サーバーから読み込む。同意・権限・語彙はここでは持たない
// 起こすのは、サーバーが承認して有効にした一覧（pluginClients）のプラグインだけ（honiplug-clients.ts）。有効・無効の正はサーバー
// ホストが持つのは入口の枠（ノートメニューの項目の位置、ページの枠、ナビゲーションバーの項目、どのページにも残る面の置き場所、本体の画面の中の名前つきの置き場所、ウィジェットの枠、「設定 → HoniPlug」の中の節）だけで、処理中やエラーのダイアログはプラグインが描画する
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

/** プラグインごとに用意する口 */
export type PluginPorts = {
	/** 「設定 → HoniPlug」の、このプラグインの表示名の節の中に描画するものを登録する */
	settings: (settings: SettingsPart) => void;
	storage: HostStorage;
	/** 本体の「ヒントとコツ」の保存先（鍵はプラグインの中の名前） */
	tips: ReturnType<typeof pluginTips>;
} & ReturnType<typeof HoniPlugPartsModule.createPartPorts>;

export type Host = {
	user: () => { id: string; username: string; name: string | null; avatarUrl: string | null; isAdmin: boolean; isModerator: boolean; } | null;
	language: () => string;
	origin: string;
	token: () => string | null;
	/** owner は、足したプラグインの id（外す時に使う） */
	noteMenu: (provide: NoteMenuProvider, owner?: string) => void;
	page: (page: HostPage) => void;
	/** key は、ナビゲーションバーの項目の鍵（プラグインの id を含む。利用者の並びに保存される） */
	navigation: (item: NavigationItem, key: string) => {
		indicate: (on: boolean) => void;
		/** 項目を出す・隠す（初めは出ている） */
		show: (on: boolean) => void;
	};
	/** どのページにも残る面（再生中の曲、続いている通話、送信中のファイルなど）を1つ足す */
	persistent: (surface: HostPersistent, owner?: string) => {
		/** 面を出す・消す（初めは消えている） */
		show: (on: boolean) => void;
	};
	/** 本体の画面の中の、名前つきの置き場所（honiplug-place.ts）に描画するものを登録する。置き場所ごとに、いくつでも登録できる */
	place: typeof registerPlace;
	/** ウィジェットを1つ足す（honiplug-widget.ts）。ウィジェットの一覧に名前が出て、ユーザーが置くと、本体のウィジェットと同じ枠の中に描画される */
	widget: (widget: HostWidget, owner: string) => WidgetHandle;
	/** 宣言した（timelineButton）タイムラインの見出しのボタンに、押すと開く小さな窓の中身を足す（honiplug-timeline.ts） */
	timelineButton: (button: HostTimelineButton, owner: string) => TimelineButtonHandle;
	/** アニメーションの設定。falseなら、動く装飾を止まった形にする */
	animation: () => boolean;
	/** 要素に本家の吹き出し（v-tooltip と同じ箱・同じ間）を付ける。文は出すたびに読み、null なら出さない */
	tooltip: (element: HTMLElement, text: () => string | null) => void;
	/** クライアントの中のリンクの、押した時（click）と右クリック（contextmenu）の動きを、本体の MkA と同じにする。path は開く経路 */
	openLink: (event: MouseEvent, link: HTMLAnchorElement, path: string) => void;
	/** 本体の確かめ・誤り・待ちの窓 */
	dialog: Pick<typeof HoniPlugDialogsModule, 'confirm' | 'alert' | 'waiting'>;
	/** 本体のトースト（見るためだけの物） */
	toast: (text: string) => void;
	claimAchievement: (name: string) => void;
	/** クライアント内のパスへ、ページを読み込み直さずに移る */
	navigate: (path: string) => void;
};

/** 開く経路と題の読み替え（管理者が重なりを避けて選んだ物）。プラグインは、ページをいつも自分の path で呼ぶ */
export type PlacementPorts = {
	/** クライアントの中のパス（`?` や `#` が付いていてもよい）を、開く経路へ。画面の中の `<a href>` を作る時に使う。名乗っていないパスはそのまま */
	pathOf: (path: string) => string;
	/** そのページの、選ばれた題。候補の宣言が無ければ null */
	titleOf: (path: string) => string | null;
};

// scope には `.` や `-` が使えないので、プラグインの名前はキーにする
const REGISTRY_SCOPE = ['client', 'honiplug'];

/** 「設定 → HoniPlug」にページを持つプラグイン（登録した順） */
export const pluginSettings = shallowRef<readonly {
	name: string;
	title: string;
	parts: readonly SettingsPart[];
}[]>([]);

/** 設定の検索の印（URL の # より後）。項目の鍵は、面の中でだけ重ならないので、プラグインと面の順を添える */
export const pluginSettingsMarkerId = (name: string, part: number, key: string): string => `honiplug.${name}.${part}.${key}`;

/**
 * 面の項目の並びは、プラグインが渡した物。読む所で例外が起きたら、そのプラグインの分だけ載せない（設定の画面と検索は開く）
 */
export function fromPluginItems<T>(name: string, read: () => T[]): T[] {
	try {
		return read();
	} catch (err) {
		console.error('Failed to read the settings items of honiplug plugin:', name, err);
		return [];
	}
}

/**
 * 設定の検索の索引に、プラグインの設定の項目を足す（「HoniPlug」の下に、プラグインの表示名を親にして。行き先は、プラグインのページ）
 * 画面を開いた後に起きたプラグインの分も出るよう、返した配列の中身を、後から足す（設定の画面の setup で呼ぶ）
 */
export function withPluginSettingsIndex(index: SearchIndexItem[]): SearchIndexItem[] {
	const root = index.find(x => x.path === '/settings/honiplug' && x.parentId == null);
	if (root == null || isSafeMode) return index;

	const combined = shallowReactive([...index]);
	watch(pluginSettings, (listed) => {
		combined.splice(index.length, combined.length, ...listed.flatMap(({ name, title, parts }) => {
			const group = `honiplug.${name}`;
			const items = fromPluginItems(name, () => parts.flatMap((part, i) => (part.items ?? []).map(item => ({
				id: pluginSettingsMarkerId(name, i, item.key),
				parentId: item.parent == null ? group : pluginSettingsMarkerId(name, i, item.parent),
				label: item.label,
				keywords: [title, name],
				texts: [...item.texts],
			}))));
			// プラグインの表示名は、親の名前としてだけ出す（検索の結果には出さない）
			return items.length === 0 ? [] : [{ id: group, parentId: root.id, path: `/settings/honiplug/${name}`, label: title, keywords: [], texts: [], unlisted: true }, ...items];
		}));
	}, { immediate: true });
	return combined;
}

let noteMenuProviders: { owner: string | null; provide: NoteMenuProvider; }[] = [];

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
	// デッキは下のナビゲーションバーやメニューの高さを --MI-deckBottomSpacing で知らせる（ui/deck.vue）
	const deckSpacing = 'var(--MI-deckBottomSpacing, 0px)';
	const bottomSpacing = isMobile ? `calc(var(--MI-minBottomSpacing, 0px) + ${deckSpacing})` : deckSpacing;
	stack.style.left = isMobile ? `${PERSISTENT_MARGIN}px` : 'auto';
	stack.style.right = isMobile ? 'auto' : `${PERSISTENT_MARGIN}px`;
	stack.style.bottom = `calc(${bottomSpacing} + ${PERSISTENT_MARGIN}px)`;
	stack.style.maxHeight = `calc(100dvh - ${bottomSpacing} - ${PERSISTENT_MARGIN * 2}px)`;

	// 下の角に出る通知のポップアップと接続状態の表示を、面の高さぶん上にずらす（ui/_common_/common.vue, stream-indicator.vue）
	const inset = stack.offsetHeight > 0 ? `${stack.offsetHeight + PERSISTENT_MARGIN}px` : '0px';
	const rootStyle = window.document.documentElement.style;
	// スマホ表示では画面の幅いっぱいになりうるので、左右どちらの角も占める
	rootStyle.setProperty('--MI-honiplugPersistentInsetLeft', isMobile ? inset : '0px');
	rootStyle.setProperty('--MI-honiplugPersistentInsetRight', inset);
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

/** 残る面に足した物。owner は、足したプラグインの id */
let persistentSurfaces: { owner: string | null; container: HTMLElement; unmount: (() => void) | null; scope: ReturnType<typeof HoniPlugPartsModule.getPersistentScope>; }[] = [];

function dropPersistentSurfaces(owner: string): void {
	const dropped = persistentSurfaces.filter(x => x.owner === owner);
	persistentSurfaces = persistentSurfaces.filter(x => x.owner !== owner);
	for (const { container, unmount, scope } of dropped) {
		try {
			unmount?.();
		} catch (err) {
			console.error('Failed to unmount honiplug plugin from a persistent surface:', err);
		}
		scope.release(container);
		container.remove();
	}
}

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

// 貸す部品・窓・リンクの動きは、code を起こす時にだけ読む。起こす前に読み終える
let lent: { parts: typeof HoniPlugPartsModule; dialogs: typeof HoniPlugDialogsModule } | null = null;
let lentLoading: Promise<void> | null = null;

function loadLent(): Promise<void> {
	lentLoading ??= Promise.all([import('@/honiplug-parts.js'), import('@/honiplug-dialogs.js')]).then(([parts, dialogs]) => {
		lent = { parts, dialogs };
	});
	return lentLoading;
}

function useLent(): NonNullable<typeof lent> {
	if (lent == null) throw new Error('honiplug: the lent parts are not loaded');
	return lent;
}

const createHost = (app: App): Host => ({
	user: () => $i == null ? null : { id: $i.id, username: $i.username, name: $i.name, avatarUrl: $i.avatarUrl, isAdmin: $i.isAdmin, isModerator: $i.isModerator },
	language: () => lang,
	origin: window.location.origin,
	token: () => $i?.token ?? null,
	noteMenu: addNoteMenuProvider,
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
	// 宣言だけで出している項目と、鍵が同じなら引き継ぐ
	navigation: (item, key) => putNavigationItem('honiplug:' + key, { title: () => item.title, icon: item.icon, to: item.path }),
	persistent: (surface, owner) => {
		// 面が画面に収まらないときは、プラグインが描画した箱の中でスクロールできるよう、高さを縮められるコンテナにする
		const container = window.document.createElement('div');
		container.style.cssText = 'display: none; flex-direction: column; min-height: 0;';
		getPersistentStack().appendChild(container);
		const scope = useLent().parts.getPersistentScope(app, mainRouter);
		scope.own(container);
		const added = { owner: owner ?? null, container, unmount: null as (() => void) | null, scope };
		persistentSurfaces.push(added);
		added.unmount = surface.mount(container);

		return {
			show: (on) => {
				container.style.display = on ? 'flex' : 'none';
			},
		};
	},
	place: registerPlace,
	widget: (widget, owner) => registerWidget(app, owner, widget),
	timelineButton: (button, owner) => registerTimelineButton(owner, button, useLent().parts.getPersistentScope(app, mainRouter)),
	animation: () => prefer.s.animation,
	tooltip: attachTooltip,
	openLink: (event, link, path) => useLent().parts.openPluginLink(event, link, path, mainRouter),
	dialog: {
		confirm: (options) => useLent().dialogs.confirm(options),
		alert: (options) => useLent().dialogs.alert(options),
		waiting: (options) => useLent().dialogs.waiting(options),
	},
	toast: (text) => useLent().dialogs.toast(text),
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
	...useLent().parts.createPartPorts(),
	tips: pluginTips(name),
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

/**
 * プラグインの code が足した物を、種類ごとに外す関数の一覧。切った時と、起こすのに失敗した時に、全部呼ぶ
 * 起こせなかった時は、宣言だけで出した項目と枠を残す（読み込めなかったことを伝える入口になる）
 */
const REMOVALS: readonly ((pluginId: string) => void)[] = [
	id => { pluginSettings.value = pluginSettings.value.filter(x => x.name !== id); },
	id => { noteMenuProviders = noteMenuProviders.filter(x => x.owner !== id); },
	dropPersistentSurfaces,
	id => removeNavigationItemsOf(id, { keepDeclared: !isPluginStopped(id) }),
	stopPlaces,
	id => stopWidgets(id, { keepDeclared: !isPluginStopped(id) }),
	id => stopTimelineButtons(id, { keepDeclared: !isPluginStopped(id) }),
];

function removeAdded(pluginId: string): void {
	for (const remove of REMOVALS) {
		try {
			remove(pluginId);
		} catch (err) {
			console.error('Failed to remove what honiplug plugin added:', pluginId, err);
		}
	}
}

/** 管理画面の「プラグイン」の項目。一覧と承認の口（admin/plugins/*）が管理者だけなので、管理者にだけ出す */
export function honiplugAdminItems(routeName: string | undefined): SuperMenuDef['items'] {
	return iAmAdmin ? [{ icon: 'ti ti-plug', text: i18n.ts._honiplug.title, to: '/admin/plugins', active: routeName === 'plugins' }] : [];
}

/** ノートメニューへ項目を足す口。プラグインがいくつ登録してもよい */
export function addNoteMenuProvider(provide: NoteMenuProvider, owner: string | null = null): void {
	noteMenuProviders.push({ owner, provide });
}

function failedMenuItem(err: unknown): MenuLabel {
	console.error('Failed to get a note menu item from honiplug plugin:', err);
	return { type: 'label', text: i18n.ts.unavailable };
}

/**
 * ノートメニューの「お気に入り」の後に足す、全部のプラグインの項目。1 つが失敗しても、ほかは出す
 * 後から失敗する項目は、本体のメニューが待ちの表示のまま残すので、ここで受けて替える
 */
export function noteMenuItems(note: Misskey.entities.Note, state: Promise<unknown>): MenuItem[] {
	return noteMenuProviders.flatMap(({ provide }) => {
		try {
			return provide({ note, state }).map((item): MenuItem => 'then' in item ? Promise.resolve(item).catch(failedMenuItem) : item);
		} catch (err) {
			console.error('Failed to get note menu items from honiplug plugin:', err);
			return [];
		}
	});
}

/**
 * プラグインの起動のあいだは、つかまえ忘れた例外と Promise の失敗を記録するだけにする
 * （本体の loader/boot.js の見張りは、画面全体を「読み込みに失敗しました」にする）。終わったら戻す
 */
async function loggingUncaughtErrors(run: () => Promise<void>): Promise<void> {
	const { onerror, onunhandledrejection } = window;
	window.onerror = (event) => { console.error('Uncaught error while launching honiplug plugins:', event); };
	window.onunhandledrejection = (event) => { console.error('Unhandled rejection while launching honiplug plugins:', event.reason); };
	try {
		await run();
	} finally {
		window.onerror = onerror;
		window.onunhandledrejection = onunhandledrejection;
	}
}

/** 起動の初めに呼ぶ。一覧の取り直しと、プラグインの file の取得を、本体の用意と同時に始める（code は動かさない） */
export function prepareHoniPlug(): void {
	// プラグインのまわりで何が起きても、本体の起動は続ける
	try {
		if (preparePluginClients(loadAllIcons)?.embedded.some(x => x.load === 'start')) loadLent().catch(() => {});
	} catch (err) {
		console.error('Failed to prepare honiplug plugins:', err);
	}
}

export async function launchHoniPlug(app: App): Promise<void> {
	await loggingUncaughtErrors(() => launchAll(app));
}

/** 画面の後に読むプラグインを起こす。launchHoniPlug の後、画面を開いてから呼ぶ */
export function launchShownHoniPlug(): void {
	launchAfterScreen?.();
}

let launchAfterScreen: (() => void) | null = null;

async function launchAll(app: App): Promise<void> {
	// プラグインのまわりで何が起きても、画面は開く
	try {
		onPluginStopped(removeAdded);
		launchAfterScreen = await launchPluginClients({
			host: createHost(app),
			createPluginPorts,
			addRoute,
			removeAdded,
			loadIcons: loadAllIcons,
			loadParts: loadLent,
			declareNavigation: (key, item, declared) => { putNavigationItem(key, item, declared); },
			removeNavigation: removeNavigationItem,
			declareWidget: (pluginId, widget) => declareWidget(app, pluginId, widget),
			declareTimelineButton,
			removeTimelineButton,
		});
	} catch (err) {
		console.error('Failed to launch honiplug plugins:', err);
	}

	// プラグインが足さなかった（置かれていない・無効・壊れている・セーフモード）のに、保存された並びに残っているウィジェットには、代わりの枠を用意する
	registerMissingWidgets(app, prefer.s.widgets.map(x => x.name));
}

// 本体のアイコンフォントは、本体で使っているアイコンだけのサブセット。プラグインが指定するアイコン（一覧・ページ・ナビゲーションバー・メニュー・画面の中）も出せるよう、全てのアイコンのCSSを読み込む
async function loadAllIcons(): Promise<void> {
	if (!import.meta.env.DEV) await import('@tabler/icons-webfont/dist/tabler-icons.min.css');
}
