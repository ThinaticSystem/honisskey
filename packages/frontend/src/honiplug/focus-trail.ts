/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// プラグインが出した窓の印と、窓やメニューを閉じた後の、フォーカスの戻し先（影の木の中もたどる）

/** プラグインが出した本体の窓の、一番外の要素に付ける属性 */
export const WINDOW_ATTRIBUTE = 'data-honiplug-window';

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';

/** フォーカスのあった要素から上へ、親の中の何番目かを覚える（要素が消えても、近い口を探せるように） */
export type Trail = readonly { element: Element; parent: ParentNode; index: number; }[];

export function deepActiveElement(): Element | null {
	let active = window.document.activeElement;
	while (active?.shadowRoot?.activeElement != null) active = active.shadowRoot.activeElement;
	return active;
}

export function trailOf(element: Element): Trail {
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
export function restoreFocus(trail: Trail): void {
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
