/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, defineComponent, h, ref } from 'vue';
import * as Misskey from 'misskey-js';
import { lang, isSafeMode } from '@@/js/config.js';
import type { MenuItem } from '@/types/menu.js';
import type { RouteDef } from '@/lib/nirax.js';
import { $i } from '@/i.js';
import { navbarItemDef } from '@/navbar.js';
import { mainRouter } from '@/router.js';
import { ROUTE_DEF } from '@/router.definition.js';
import { ACHIEVEMENT_TYPES, claimAchievement } from '@/utility/achievements.js';
import XPage from '@/pages/interactive-ui.vue';

// interactive-ui のプラグインに渡すホストの口
// プラグインのコードはビルドに含めず、決まったURLから読み込む。同意・権限・語彙はここでは持たない
// ホストが持つのは入口の枠（ノートメニューの項目の位置、ページの枠、ナビゲーションバーの項目）だけで、処理中やエラーのダイアログはプラグインが描画する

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

type NavigationItem = {
	/** 遷移先 */
	path: string;
	title: string;
	icon?: string;
};

type Host = {
	user: () => { id: string; username: string; name: string | null; avatarUrl: string | null; } | null;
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
	claimAchievement: (name: string) => void;
	/** クライアント内のパスへ、ページを読み込み直さずに移る */
	navigate: (path: string) => void;
};

const PLUGIN_URL = '/interactive-ui/boot.js';

let noteMenuProvider: NoteMenuProvider | null = null;

const host: Host = {
	user: () => $i == null ? null : { id: $i.id, username: $i.username, name: $i.name, avatarUrl: $i.avatarUrl },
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
			// 既存のルートにないパスは、ログインが必要なルートとして追加する（末尾の `/:(*)` より前に置く）
			const added: RouteDef = { path: page.path, component, loginRequired: true };
			(ROUTE_DEF as RouteDef[]).splice(ROUTE_DEF.length - 1, 0, added);

			// 追加したパスを直接開いていた場合、起動時にはnot-foundに解決されているので解決し直す
			if (mainRouter.resolve(mainRouter.getCurrentFullPath())?.route === added) mainRouter.init();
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
	claimAchievement: (name) => {
		const type = ACHIEVEMENT_TYPES.find(x => x === name);
		if (type != null) claimAchievement(type);
	},
	navigate: (path) => {
		mainRouter.pushByPath(path);
	},
};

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

export async function launchInteractiveUi(): Promise<void> {
	if (isSafeMode) return;

	// プラグインが置かれていないサーバーでは読み込みに失敗する。その場合は何もしない
	// 置かれているのに壊れている場合に気づけるよう、理由は残す
	const plugin: { launch: (host: Host) => Promise<void>; } | null = await import(/* @vite-ignore */ PLUGIN_URL).catch((err) => {
		console.info('interactive-ui plugin is not loaded:', err);
		return null;
	});
	if (plugin == null) return;

	// 本体のアイコンフォントは、本体で使っているアイコンだけのサブセット。プラグインが指定するアイコン（ページ・ナビゲーションバー・メニュー・画面の中）も出せるよう、全てのアイコンのCSSを読み込む
	if (!import.meta.env.DEV) await import('@tabler/icons-webfont/dist/tabler-icons.min.css');

	try {
		await plugin.launch(host);
	} catch (err) {
		console.error('Failed to launch interactive-ui plugin:', err);
	}
}
