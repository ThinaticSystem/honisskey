/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Everywhere in the client an icon is the class names of an `<i>`. So a picture of a plugin is a class, too

import type * as Misskey from 'misskey-js';

export const FALLBACK_ICON = 'ti ti-plug';

const added = new Set<string>();

/** @param assetUrl Where the plugin's own files are. Without it, as before the plugin is approved, a picture cannot be shown */
export function iconClass(id: string, icon: Misskey.entities.HoniPlugIcon | null | undefined, assetUrl: ((name: string) => string) | null): string {
	if (icon?.type === 'ti') return `ti ti-${icon.name}`;
	if (icon == null || assetUrl == null) return FALLBACK_ICON;

	const name = `honiplug-icon-${id}`;
	if (!added.has(name)) {
		added.add(name);
		const style = window.document.createElement('style');
		style.textContent = `.${name}::before { content: ''; display: inline-block; width: 1em; height: 1em; background: url(${JSON.stringify(assetUrl(icon.src))}) center / contain no-repeat; }`;
		window.document.head.append(style);
	}
	return `ti ${name}`;
}
