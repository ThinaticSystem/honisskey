/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineAsyncComponent, ref } from 'vue';
import type { Ref } from 'vue';
import { popup } from '@/os.js';
import { isTouchUsing } from '@/utility/touch.js';

// host.tooltip: 本体の吹き出しを貸す

/**
 * 本家の v-tooltip と同じ箱（MkTooltip）・同じ間・同じ触り方を、要素に付ける。要素が文書から外れたら、出ている吹き出しは閉じる
 * （v-tooltip の directive は document.body.contains で確かめるので、プラグインの影の木の中の要素には出ない）
 */
export function attachTooltip(element: HTMLElement, text: () => string | null): void {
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

		const { dispose } = popup(defineAsyncComponent(() => import('@/components/MkTooltip.vue')), {
			showing,
			text: value,
			direction: 'top',
			anchorElement: element,
		}, {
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
