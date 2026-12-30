/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { lang } from '@@/js/config.js';
import type { App } from 'vue';
import type { PluginClient } from '@/honiplug/client-list.js';
import type { PluginAccount } from '@/honiplug/host/account.js';
import type * as HoniPlugDialogsModule from '@/honiplug/host/dialogs.js';
import type { NoteMenuProvider } from '@/honiplug/host/note-menu.js';
import type * as HoniPlugPartsModule from '@/honiplug/host/parts.js';
import type { HostPersistent } from '@/honiplug/host/persistent.js';
import type { PlaceName } from '@/honiplug/host/place.js';
import type { SettingsPart } from '@/honiplug/host/settings.js';
import type { HostStorage } from '@/honiplug/host/storage.js';
import type { HostStream } from '@/honiplug/host/stream.js';
import type { HostTimelineButton, TimelineButtonHandle } from '@/honiplug/host/timeline-button.js';
import type { HostWidget, WidgetHandle } from '@/honiplug/host/widget.js';
import type { AtPluginEnd } from '@/honiplug/lifetime.js';
import type { HostPage, Slot } from '@/honiplug/routes.js';
import type { PluginTexts } from '@/honiplug/texts.js';
import { claimPluginAchievement } from '@/honiplug/achievements.js';
import { createAccount, createApi } from '@/honiplug/host/account.js';
import { navigationKey, putNavigationItem, releaseNavigationItem } from '@/honiplug/host/navigation.js';
import { addNoteMenuProvider } from '@/honiplug/host/note-menu.js';
import { openPluginLink } from '@/honiplug/host/open-link.js';
import { addPersistent } from '@/honiplug/host/persistent.js';
import { registerPlace } from '@/honiplug/host/place.js';
import { registerSettings } from '@/honiplug/host/settings.js';
import { createStorage } from '@/honiplug/host/storage.js';
import { createStream, pollingIntervalInMs } from '@/honiplug/host/stream.js';
import { registerTimelineButton } from '@/honiplug/host/timeline-button.js';
import { createTips } from '@/honiplug/host/tips.js';
import { attachTooltip } from '@/honiplug/host/tooltip.js';
import { registerWidget } from '@/honiplug/host/widget.js';
import { atPluginEnd, hasPluginEnded, untilPluginEnd } from '@/honiplug/lifetime.js';
import { declaredPageOf, isPagePath, openedPathOf, routeKey, translatePath } from '@/honiplug/page-path.js';
import { getDetachedScope } from '@/honiplug/scope.js';
import { chosenName, pluginTitle } from '@/honiplug/texts.js';
import { $i } from '@/i.js';
import { prefer } from '@/preferences.js';
import { mainRouter } from '@/router.js';
import { ACHIEVEMENT_TYPES, claimAchievement } from '@/utility/achievements.js';

// プラグインの launch(host) に渡す口。1 つのプラグインに 1 つ作る。並びは plugin-sources/AUTHORING.md の「画面側の口」と同じ
// ここでするのは、宣言に在るか・まだ終わっていないかの確かめと、終わる時に戻すことの登録だけ。口ごとの中身は host/<口の名前>.ts
// ホストが持つのは入口の枠だけで、中身も、処理中やエラーの見せ方も、プラグインが描画する。どのプラグインが何をするのかは知らない

type NavigationItem = {
	/** 遷移先 */
	path: string;
	title: string;
	icon?: string;
};

export type Host = {
	/** 自分のものでないパスのページは、記録して無視する（導線も同じ） */
	page: (page: HostPage) => void;
	navigation: (item: NavigationItem) => {
		/** 項目を出す・隠す（初めは出ている） */
		show: (on: boolean) => void;
	};
	/** ウィジェットを1つ足す。ウィジェットの一覧に名前が出て、ユーザーが置くと、本体のウィジェットと同じ枠の中に描画される */
	widget: (widget: HostWidget) => WidgetHandle;
	/** どのページにも残る面（再生中の曲、続いている通話、送信中のファイルなど）を1つ足す */
	persistent: (surface: HostPersistent) => {
		/** 面を出す・消す（初めは消えている） */
		show: (on: boolean) => void;
	};
	/** 宣言した（timelineButton）タイムラインの見出しのボタンに、押すと開く小さな窓の中身を足す */
	timelineButton: (button: HostTimelineButton) => TimelineButtonHandle;
	noteMenu: (provide: NoteMenuProvider) => void;
	/** 本体の画面の中の、名前つきの置き場所に描画するものを登録する。置き場所ごとに、いくつでも登録できる */
	place: <K extends PlaceName>(name: K, provider: Parameters<typeof registerPlace<K>>[1]) => void;
	/** 「設定 → HoniPlug」の、このプラグインの表示名の節の中に描画するものを登録する */
	settings: (settings: SettingsPart) => void;

	/** 断られたら `{ code, id, message }` を投げる。本文の無い答えは null */
	api: (endpoint: string, params?: Record<string, unknown>) => Promise<unknown>;
	/** リアルタイムモードを切っている利用者では null（`pollingIntervalInMs` の間隔で取り直す）。返るのは、出る関数 */
	stream: HostStream | null;
	pollingIntervalInMs: () => number;
	/** ログインしていなければ null。通信しない */
	account: () => PluginAccount | null;
	/** account の中身が変わったら呼ぶ。返るのは、止める関数 */
	watchAccount: (changed: () => void) => () => void;

	/** 本体の確かめ・誤り・待ちの窓 */
	dialog: Pick<typeof HoniPlugDialogsModule, 'confirm' | 'alert' | 'waiting'>;
	/** 本体のトースト（見るためだけの物） */
	toast: (text: string) => void;
	/** 要素に本家の吹き出し（v-tooltip と同じ箱・同じ間）を付ける。文は出すたびに読み、null なら出さない */
	tooltip: (element: HTMLElement, text: () => string | null) => void;

	storage: HostStorage;
	/** 本体の「ヒントとコツ」の保存先（鍵はプラグインの中の名前） */
	tips: ReturnType<typeof createTips>;

	/** クライアント内のパスへ、ページを読み込み直さずに移る */
	navigate: (path: string) => void;
	/** クライアントの中のパス（`?` や `#` が付いていてもよい）を、管理者が選んだ、開く経路へ。画面の中の `<a href>` を作る時に使う。名乗っていないパスはそのまま */
	pathOf: (path: string) => string;
	/** そのページの、選ばれた題。候補の宣言が無ければ null */
	titleOf: (path: string) => string | null;
	/** クライアントの中のリンクの、押した時（click）と右クリック（contextmenu）の動きを、本体の MkA と同じにする。path は開く経路 */
	openLink: (event: MouseEvent, link: HTMLAnchorElement, path: string) => void;

	user: () => { id: string; username: string; name: string | null; avatarUrl: string | null; isAdmin: boolean; isModerator: boolean; } | null;
	language: () => string;
	origin: string;
	token: () => string | null;
	/** アニメーションの設定。falseなら、動く装飾を止まった形にする */
	animation: () => boolean;

	claimAchievement: (name: string) => void;
	/** このプラグインが、無効にされた・取り消された時と、起こすのに失敗した時に呼ぶ。返るのは、止める関数 */
	watchDisabled: (turnedOff: () => void) => () => void;
} & ReturnType<typeof HoniPlugPartsModule.createParts>;

/** 貸す本体の部品と窓。code を起こす時にだけ読む */
type Lent = Readonly<{ parts: typeof HoniPlugPartsModule; dialogs: typeof HoniPlugDialogsModule; }>;

let lent: Promise<Lent> | null = null;

export function loadLent(): Promise<Lent> {
	lent ??= Promise.all([import('@/honiplug/host/parts.js'), import('@/honiplug/host/dialogs.js')])
		.then(([parts, dialogs]) => ({ parts, dialogs }));
	return lent;
}

/** プラグインが出した窓を、そのプラグインが終わる時に閉じる。閉じた窓は覚えない */
export function closedOnStop(id: string, dialog: Host['dialog']): Host['dialog'] {
	const closeAtEnd = (close: () => void) => atPluginEnd(id, () => close());

	const remember = <T extends { close: () => void; }>(opened: T, ended: Promise<unknown>): T => {
		const forget = closeAtEnd(opened.close);
		void ended.then(forget);
		return opened;
	};

	return {
		confirm: (options) => {
			const opened = dialog.confirm(options);
			return remember(opened, opened.answered);
		},
		alert: (options) => {
			const opened = dialog.alert(options);
			return remember(opened, opened.closed);
		},
		waiting: (options) => {
			const opened = dialog.waiting(options);
			const forget = closeAtEnd(opened.close);

			return {
				done: (label) => {
					forget();
					opened.done(label);
				},
				close: () => {
					forget();
					opened.close();
				},
			};
		},
	};
}

/** 自分のものでないパスへのページと導線、宣言に無いウィジェットは、例外にせず、記録して無視する（起動を途中で止めない） */
export function createHost(
	app: App,
	client: PluginClient,
	{ slots, words, lent: { parts, dialogs } }: Readonly<{ slots: ReadonlyMap<string, Slot>; words: PluginTexts; lent: Lent; }>,
): Host {
	const { id } = client;
	const noHandle = { show: () => {} };

	/** 切った後と、起こすのに失敗した後に、code が足す物は、受けない */
	const ended = (): boolean => hasPluginEnded(id);
	const atEnd: AtPluginEnd = (undo) => { atPluginEnd(id, undo); };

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
	const pathOf = (path: string): string => translatePath(client.pages, path);
	const titleOf = (path: string): string | null => chosenName(words, declaredPageOf(client.pages, path)?.title);

	const storage = createStorage(id);
	const tips = createTips(id);

	return {
		page: (page) => {
			const owned = own(page.path);
			if (owned == null || ended()) return;

			owned.slot.page.value = { ...page, title: titleOf(page.path) ?? page.title, path: owned.slot.corePath ?? owned.at };
			// 経路は残り、知らせが出る
			atEnd(() => { owned.slot.page.value = null; });
		},
		navigation: (item) => {
			const owned = own(item.path);
			if (owned == null || ended()) return noHandle;

			// 宣言だけで出している項目と、鍵が同じなら引き継ぐ
			const key = navigationKey(id, item.path);
			const title = titleOf(item.path) ?? item.title;
			const handle = putNavigationItem(key, { title: () => title, icon: item.icon, to: owned.at });
			atEnd(end => releaseNavigationItem(key, { keepDeclared: end === 'failed' }));
			return handle;
		},
		widget: (widget) => {
			const declared = client.widgets?.find(x => x.name === widget.name);
			if (declared === undefined) {
				console.warn('honiplug: the manifest does not declare this widget of plugin:', id, widget.name);
				return noHandle;
			}
			if (ended()) return noHandle;

			const { link } = widget;
			const owned = link == null ? null : own(link.path);
			const { show, remove } = registerWidget(app, id, {
				...widget,
				title: chosenName(words, declared.title) ?? widget.title,
				link: link == null || owned == null ? undefined : { path: owned.at, title: titleOf(link.path) ?? link.title },
			});
			atEnd(end => remove({ keepDeclared: end === 'failed' }));
			return { show };
		},
		persistent: (surface) => ended() ? noHandle : addPersistent(app, surface, atEnd),
		timelineButton: (button) => {
			if (client.timelineButton === undefined || ended()) {
				console.warn('honiplug: ignored a timeline button of plugin:', id);
				return noHandle;
			}

			const { show, remove } = registerTimelineButton(id, button, getDetachedScope(app, mainRouter));
			atEnd(remove);
			return { show };
		},
		noteMenu: (provide) => {
			if (!ended()) atEnd(addNoteMenuProvider(provide));
		},
		place: (name, provider) => {
			if (!ended()) atEnd(registerPlace(name, provider));
		},
		settings: (part) => {
			if (!ended()) atEnd(registerSettings(id, pluginTitle(words, id), part));
		},

		api: createApi(),
		stream: createStream(id),
		pollingIntervalInMs,
		...createAccount(id),

		dialog: closedOnStop(id, dialogs),
		toast: dialogs.toast,
		tooltip: attachTooltip,

		...parts.createParts(),

		storage: { ...storage, watch: (changed) => untilPluginEnd(id, storage.watch(changed)) },
		tips: { ...tips, watch: (changed) => untilPluginEnd(id, tips.watch(changed)) },

		navigate: (path) => {
			mainRouter.pushByPath(pathOf(path));
		},
		pathOf,
		titleOf,
		openLink: (event, link, path) => openPluginLink(event, link, path, mainRouter),

		user: () => $i == null ? null : {
			id: $i.id,
			username: $i.username,
			name: $i.name,
			avatarUrl: $i.avatarUrl,
			isAdmin: $i.isAdmin,
			isModerator: $i.isModerator,
		},
		language: () => lang,
		origin: window.location.origin,
		token: () => $i?.token ?? null,
		animation: () => prefer.s.animation,

		claimAchievement: (name) => {
			// 自分の宣言にある名前は、このプラグインの実績。ほかは本体の名前として扱う
			if (client.achievements?.some(x => x.name === name)) return claimPluginAchievement(id, name);

			const type = ACHIEVEMENT_TYPES.find(x => x === name);
			if (type != null) claimAchievement(type);
		},
		watchDisabled: (turnedOff) => atPluginEnd(id, () => turnedOff()),
	};
}
