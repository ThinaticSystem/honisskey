/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { nextTick, ref } from 'vue';
import MkDialog from '@/components/MkDialog.vue';
import MkWaitingDialog from '@/components/MkWaitingDialog.vue';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import { asPlainMfm } from '@/pages/admin/honiplug-plugins.state.js';

// honiplug のプラグインへ貸す、本体の確かめ・誤り・待ちの窓とトースト
// 本体の窓には役割も名前も無く、閉じた後のフォーカスも戻らないので、ここで補う
// 本体の確かめ・誤りの窓は、文を MFM で描くので、プラグインの文は文字のまま出す（待ちの窓とトーストは、もともと文字のまま）

export const toast = (text: string): void => os.toast(text);

const WINDOW_ATTRIBUTE = 'data-honiplug-window';
const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';
/** 済んだ印を出しておく長さ（os.waiting と同じ） */
const DONE_SHOWN_MS = 1000;
/** 読み上げの区画を足してから、文を入れるまで */
const ANNOUNCE_DELAY_MS = 100;

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; } {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>(done => {
		resolve = done;
	});
	return { promise, resolve };
}

/** フォーカスのあった要素から上へ、親の中の何番目かを覚える（要素が消えても、近い口を探せるように） */
type Trail = readonly { element: Element; parent: ParentNode; index: number; }[];

function deepActiveElement(): Element | null {
	let active = window.document.activeElement;
	while (active?.shadowRoot?.activeElement != null) active = active.shadowRoot.activeElement;
	return active;
}

function trailOf(element: Element): Trail {
	const trail: Trail[number][] = [];
	for (let node: Element | null = element; node != null && node !== window.document.body;) {
		const parent: ParentNode | null = node.parentNode as ParentNode | null;
		if (parent == null) break;
		trail.push({ element: node, parent, index: Array.prototype.indexOf.call(parent.children, node) });
		node = parent instanceof ShadowRoot ? parent.host : node.parentElement;
	}
	return trail;
}

function usable(element: Element): element is HTMLElement {
	return element instanceof HTMLElement && element.isConnected && element.matches(FOCUSABLE) && !element.matches(':disabled') &&
		element.getClientRects().length > 0 && window.getComputedStyle(element).visibility !== 'hidden';
}

function firstUsable(element: Element): HTMLElement | null {
	if (usable(element)) return element;
	for (const child of [...element.shadowRoot?.children ?? [], ...element.children]) {
		const found = firstUsable(child);
		if (found != null) return found;
	}
	return null;
}

/** 元の要素へ戻す。消えていれば、いちばん近い所に出ている口へ */
function restoreFocus(trail: Trail): void {
	const [origin] = trail;
	if (origin != null && usable(origin.element)) {
		origin.element.focus();
		return;
	}
	for (const { parent, index } of trail) {
		if (!parent.isConnected) continue;
		const nearest = [...parent.children]
			.map((child, i) => ({ child, distance: Math.abs(i - index) }))
			.sort((a, b) => a.distance - b.distance);
		for (const { child } of nearest) {
			const found = firstUsable(child);
			if (found != null) {
				found.focus();
				return;
			}
		}
	}
}

let lastId = 0;
let openWindows = 0;
/** いま出ている窓が、閉じた後に戻る先。窓が次の窓に替わる間も引き継ぐ */
let returnTrail: Trail = [];

function openWindow(): { id: string; finish: () => void; } {
	const active = deepActiveElement();
	const fromPage = active != null && active !== window.document.body && active.closest(`[${WINDOW_ATTRIBUTE}]`) == null;
	const trail = fromPage ? trailOf(active) : returnTrail;
	returnTrail = trail;
	openWindows++;

	let finished = false;
	return {
		id: String(++lastId),
		finish: () => {
			if (finished) return;
			finished = true;
			openWindows--;
			// 本体の窓がフォーカスの閉じ込めを解いた後で、次の窓が開いていなければ戻す
			window.setTimeout(() => {
				if (openWindows > 0) return;
				returnTrail = [];
				const now = deepActiveElement();
				// 呼んだ側がもう別の所へ移していれば、動かさない
				if (now == null || now === window.document.body || now.closest(`[${WINDOW_ATTRIBUTE}]`) != null) restoreFocus(trail);
			}, 0);
		},
	};
}

/** 窓の一番外の要素へ付ける属性（本体の窓は、渡した属性を外の要素へ通す） */
function windowAttributes(id: string, role: 'dialog' | 'alertdialog', title: string | undefined, text: string | undefined) {
	return {
		[WINDOW_ATTRIBUTE]: id,
		role,
		'aria-modal': 'true',
		'aria-label': title ?? text,
		'aria-description': title == null ? undefined : text,
	};
}

export function confirm({ title, text, ok, cancel }: { title?: string; text: string; ok?: string; cancel?: string; }): { answered: Promise<boolean | null>; close: () => void; } {
	const opened = openWindow();
	const { promise: answered, resolve } = deferred<boolean | null>();
	const settle = (answer: boolean | null): void => {
		resolve(answer);
		opened.finish();
	};
	const { dispose } = os.popup(MkDialog, {
		type: 'warning',
		title: title == null ? undefined : asPlainMfm(title),
		text: asPlainMfm(text),
		okText: ok,
		cancelText: cancel,
		showCancelButton: true,
		...windowAttributes(opened.id, 'dialog', title, text),
	}, {
		done: result => settle(!result.canceled),
		closed: () => dispose(),
	});
	return {
		answered,
		close: () => {
			settle(null);
			dispose();
		},
	};
}

export function alert({ title, text }: { title?: string; text: string; }): { closed: Promise<void>; close: () => void; } {
	const opened = openWindow();
	const { promise: closed, resolve } = deferred<void>();
	const settle = (): void => {
		resolve();
		opened.finish();
	};
	const { dispose } = os.popup(MkDialog, {
		type: 'error',
		title: title == null ? undefined : asPlainMfm(title),
		text: asPlainMfm(text),
		...windowAttributes(opened.id, 'alertdialog', title, text),
	}, {
		done: settle,
		closed: () => dispose(),
	});
	return {
		closed,
		close: () => {
			settle();
			dispose();
		},
	};
}

/** 窓の中に読み上げの区画を置いて、文を知らせる（os.waiting のように body 全体を inert にしないので、ほかの区画も黙らない） */
function announceInWindow(id: string, text: string): void {
	const root = window.document.querySelector(`[${WINDOW_ATTRIBUTE}="${id}"]`);
	if (root == null) return;
	const region = window.document.createElement('span');
	region.setAttribute('role', 'status');
	region.style.cssText = 'position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap;';
	root.append(region);
	root.setAttribute('aria-label', text);
	window.setTimeout(() => {
		region.textContent = text;
	}, ANNOUNCE_DELAY_MS);
}

/** 待ちの窓。Esc や外を押しても閉じない。done で済んだ印を出してから閉じ、close はすぐ閉じる */
export function waiting({ label, text }: { label: string; text?: string; }): { done: (label?: string) => void; close: () => void; } {
	const opened = openWindow();
	const showing = ref(true);
	const success = ref(false);
	let ended = false;
	// 窓が描かれる前に消すと、本体の窓が気付かないので、描かれた後で消す
	const hide = (): void => {
		void nextTick(() => {
			showing.value = false;
		});
	};
	const { dispose } = os.popup(MkWaitingDialog, {
		success,
		showing,
		text,
		...windowAttributes(opened.id, 'dialog', label, undefined),
	}, {
		done: () => opened.finish(),
		closed: () => dispose(),
	});
	return {
		done: (doneLabel) => {
			if (ended) return;
			ended = true;
			success.value = true;
			// 窓が描かれた後で足す
			window.setTimeout(() => announceInWindow(opened.id, doneLabel ?? i18n.ts.done), 0);
			window.setTimeout(hide, DONE_SHOWN_MS);
		},
		close: () => {
			ended = true;
			hide();
		},
	};
}
