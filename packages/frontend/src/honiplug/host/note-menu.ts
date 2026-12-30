/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import type { MenuItem, MenuLabel } from '@/types/menu.js';
import { i18n } from '@/i18n.js';

// host.noteMenu: プラグインがノートメニューに足す項目。本体のメニュー（utility/get-note-menu.ts）は noteMenuItems を呼ぶだけ

type MenuEntry = {
	text: string;
	icon?: string;
	danger?: boolean;
	action: () => void;
};

export type NoteMenuProvider = (pointed: {
	note: Misskey.entities.Note;
	/** 呼び出し済みの notes/state の結果 */
	state: Promise<unknown>;
}) => readonly (MenuEntry | Promise<MenuEntry>)[];

let noteMenuProviders: { provide: NoteMenuProvider; }[] = [];

/** ノートメニューへ項目を足す口。プラグインがいくつ登録してもよい。返るのは、外す関数 */
export function addNoteMenuProvider(provide: NoteMenuProvider): () => void {
	const added = { provide };
	noteMenuProviders.push(added);

	return () => {
		noteMenuProviders = noteMenuProviders.filter(x => x !== added);
	};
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
