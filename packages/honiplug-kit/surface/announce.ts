/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/** So that it does not compete with what is read for the press itself */
const DELAY_IN_MS = 500;

let region: HTMLElement | null = null;
let timer: number | null = null;

/** Tells screen readers. Nothing is seen. A later text takes the place of one that still waits */
export function announce(text: string): void {
	if (region == null) {
		region = window.document.createElement('div');
		region.setAttribute('role', 'status');
		region.style.cssText = 'position: fixed; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%);';
		window.document.body.append(region);
	}

	region.textContent = '';
	if (timer != null) window.clearTimeout(timer);
	timer = window.setTimeout(() => { region!.textContent = text; }, DELAY_IN_MS);
}
