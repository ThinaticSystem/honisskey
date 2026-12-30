/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Router } from '@/router.js';
import { deepActiveElement } from '@/honiplug/focus-trail.js';
import { findHoniPlugScope } from '@/honiplug/scope.js';
import { followLink, openLinkMenu } from '@/utility/link-handlers.js';

// host.openLink: プラグインの画面の中のリンクの動きを、本体のリンクと同じにする

/** 影の木の中のリンクは、メニューを閉じた後の戻し先に本体が選べないので、フォーカスが行き場を失っていればここで戻す */
function refocusLink(link: HTMLAnchorElement): void {
	const active = deepActiveElement();
	for (let node: Node | null = link; active != null && node != null && node !== active; node = node.parentNode ?? (node instanceof ShadowRoot ? node.host : null)) {
		if (node === window.document.body) return;
	}

	link.focus({ preventScroll: true });
}

/** 影の木の中の <a> の click と contextmenu を、本体のリンクと同じに扱う。面の外のリンクは fallback の router で開く */
export function openPluginLink(event: MouseEvent, link: HTMLAnchorElement, path: string, fallback: Router): void {
	const context = findHoniPlugScope(link)?.scope.context;
	const router = context?.router ?? fallback;

	if (event.type === 'contextmenu') {
		event.preventDefault();
		event.stopPropagation();
		// 閉じた直後はまだメニューにフォーカスがあるので、外れた後で見る
		void openLinkMenu(event as PointerEvent, path, router).then(() => window.setTimeout(() => refocusLink(link), 0));
		return;
	}

	followLink(event, path, { router, behavior: context?.behavior ?? null, inWindow: context?.inWindow ?? false });
}
