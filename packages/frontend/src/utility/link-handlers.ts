/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// クライアント内のリンクを押した時と右クリックの処理。MkA と、honiplug のプラグインの画面の中のリンクが共有する

import { url } from '@@/js/config.js';
import type { MkABehavior } from '@/components/global/MkA.vue';
import type { Router } from '@/router.js';
import * as os from '@/os.js';
import { copyToClipboard } from '@/utility/copy-to-clipboard.js';
import { i18n } from '@/i18n.js';

export type LinkContext = {
	/** 置かれた画面の router */
	router: Router;
	behavior: MkABehavior;
	/** ウィンドウの中か */
	inWindow: boolean;
};

/** 右クリックのメニュー。閉じたら解決する（文字を選んでいるときは出さない） */
export function openLinkMenu(ev: PointerEvent, to: string, router: Router): Promise<void> {
	const selection = window.getSelection();
	if (selection && selection.toString() !== '') return Promise.resolve();
	return os.contextMenu([{
		type: 'label',
		text: to,
	}, {
		icon: 'ti ti-app-window',
		text: i18n.ts.openInWindow,
		action: () => {
			os.pageWindow(to);
		},
	}, {
		icon: 'ti ti-player-eject',
		text: i18n.ts.showInPage,
		action: () => {
			router.pushByPath(to, 'forcePage');
		},
	}, { type: 'divider' }, {
		icon: 'ti ti-external-link',
		text: i18n.ts.openInNewTab,
		action: () => {
			window.open(to, '_blank', 'noopener');
		},
	}, {
		icon: 'ti ti-link',
		text: i18n.ts.copyLink,
		action: () => {
			copyToClipboard(`${url}${to}`);
		},
	}], ev);
}

export function followLink(ev: PointerEvent | MouseEvent, to: string, { router, behavior, inWindow }: LinkContext): void {
	// 制御キーとの組み合わせは無視（shiftを除く）
	if (ev.metaKey || ev.altKey || ev.ctrlKey) return;

	ev.preventDefault();

	if (behavior === 'browser') {
		if (inWindow) {
			window.open(to, '_blank', 'noopener');
		} else {
			window.location.href = to;
		}
		return;
	}

	if (behavior === 'window' || ev.shiftKey) {
		os.pageWindow(to);
		return;
	}

	router.pushByPath(to, ev.ctrlKey ? 'forcePage' : null);
}
