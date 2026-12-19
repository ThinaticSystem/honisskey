/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineComponent, h } from 'vue';
import * as Misskey from 'misskey-js';
import { lang, isSafeMode } from '@@/js/config.js';
import type { MenuItem } from '@/types/menu.js';
import type { RouteDef } from '@/lib/nirax.js';
import { $i } from '@/i.js';
import * as os from '@/os.js';
import { ROUTE_DEF } from '@/router.definition.js';
import { ACHIEVEMENT_TYPES, claimAchievement } from '@/utility/achievements.js';
import XPage from '@/pages/interactive-ui.vue';

// interactive-ui のプラグインに渡すホストの口
// プラグインのコードはビルドに含めず、決まったURLから読み込む。同意・権限・語彙はここでは持たない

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

type Failure = {
	code: string;
	/** サーバーが返したエラーのID。サーバー由来でなければ null */
	id: string | null;
	message: string;
};

export type HostList = {
	phase: 'loading' | 'failed' | 'empty' | 'shown';
	/** 0件のときの文言。nullならホストの既定 */
	empty: string | null;
	more: boolean;
	loadingMore: boolean;
	reload: () => Promise<void>;
	loadMore: () => Promise<void>;
};

export type HostLends = {
	/** ノートを MkNote で描画した要素を返す。プラグインが自身の要素の子に置く */
	noteElement: (note: Misskey.entities.Note) => Element;
	/** noteElement で得た要素を返却する */
	release: (element: Element) => void;
	/** ページの中身が一覧のとき、その様子を伝える。読み込み中・0件・エラー・続き・再読み込みはホストが MkPagination で描画する */
	list: (list: HostList) => void;
};

export type HostPage = {
	path: string;
	title: string;
	icon?: string;
	/** コンテナに描画し、取り外す関数を返す */
	mount: (container: Element, lends: HostLends) => () => void;
};

type Host = {
	user: () => { id: string; username: string; } | null;
	language: () => string;
	origin: string;
	token: () => string | null;
	noteMenu: (provide: NoteMenuProvider) => void;
	page: (page: HostPage) => void;
	progress: (work: Promise<void>) => void;
	claimAchievement: (name: string) => void;
};

const PLUGIN_URL = '/interactive-ui/boot.js';

let noteMenuProvider: NoteMenuProvider | null = null;

const host: Host = {
	user: () => $i == null ? null : { id: $i.id, username: $i.username },
	language: () => lang,
	origin: window.location.origin,
	token: () => $i?.token ?? null,
	noteMenu: (provide) => {
		noteMenuProvider = provide;
	},
	page: (page) => {
		const route: RouteDef | undefined = ROUTE_DEF.find(x => x.path === page.path);
		if (route == null || !('component' in route)) throw new Error('no page route for: ' + page.path);

		// 未ログインなら、ルーターのログイン誘導に任せる
		if (route.loginRequired && $i == null) return;

		route.component = defineComponent(() => () => h(XPage, { page }));
	},
	progress: (work) => {
		os.promiseDialog(work, null, (failure: Failure) => {
			if (failure.id == null) {
				os.alert({
					type: 'error',
					text: failure.message,
				});
			} else {
				os.apiErrorDialog(PLUGIN_URL)({ code: failure.code, id: failure.id, message: failure.message });
			}
		});
	},
	claimAchievement: (name) => {
		const type = ACHIEVEMENT_TYPES.find(x => x === name);
		if (type != null) claimAchievement(type);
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

	try {
		await plugin.launch(host);
	} catch (err) {
		console.error('Failed to launch interactive-ui plugin:', err);
	}
}
