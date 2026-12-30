/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { App } from 'vue';
import type { AtPluginEnd } from '@/honiplug/lifetime.js';
import { getDetachedScope } from '@/honiplug/scope.js';
import { mainRouter } from '@/router.js';
import { deviceKind } from '@/utility/device-kind.js';

// host.persistent: どのページにも残る面（再生中の曲、続いている通話など）の置き場所。足された面を、同じ角に縦に積む
// ホストが決めるのは置き場所だけで、箱の見た目（背景・影・角丸・余白・幅）はプラグインが描画する
// 重なり順: ページより上、ドロワーメニュー（z-index: 1001）・ウィンドウ・ダイアログ・メニュー・ツールチップ・トーストより下

export type HostPersistent = {
	/** コンテナに描画し、取り外す関数を返す。コンテナはページを移っても残る */
	mount: (container: Element) => () => void;
};

const PERSISTENT_MARGIN = 16;
// スマホ表示の判定は ui/universal.vue の MOBILE_THRESHOLD に合わせる
const MOBILE_THRESHOLD = 500;

let persistentStack: HTMLElement | null = null;

function layoutStack(stack: HTMLElement): void {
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

function getStack(): HTMLElement {
	if (persistentStack != null) return persistentStack;

	const stack = window.document.createElement('div');
	stack.style.cssText = `position: fixed; z-index: 1000; display: flex; flex-direction: column; gap: 8px; max-width: calc(100vw - ${PERSISTENT_MARGIN * 2}px);`;
	window.document.body.appendChild(stack);
	new ResizeObserver(() => layoutStack(stack)).observe(stack);
	window.addEventListener('resize', () => layoutStack(stack), { passive: true });
	layoutStack(stack);

	persistentStack = stack;
	return stack;
}

/** 面を 1 つ足す（初めは消えている）。外し方は、描く前に atEnd に渡す */
export function addPersistent(app: App, surface: HostPersistent, atEnd: AtPluginEnd): { show: (on: boolean) => void; } {
	// 面が画面に収まらないときは、プラグインが描画した箱の中でスクロールできるよう、高さを縮められるコンテナにする
	const container = window.document.createElement('div');
	container.style.cssText = 'display: none; flex-direction: column; min-height: 0;';
	getStack().appendChild(container);

	const scope = getDetachedScope(app, mainRouter);
	scope.own(container);
	let unmount: (() => void) | null = null;

	// mount が失敗しても外せるよう、先に登録する
	atEnd(() => {
		try {
			unmount?.();
		} catch (err) {
			console.error('Failed to unmount honiplug plugin from a persistent surface:', err);
		}
		scope.release(container);
		container.remove();
	});

	unmount = surface.mount(container);

	return {
		show: (on) => {
			container.style.display = on ? 'flex' : 'none';
		},
	};
}
