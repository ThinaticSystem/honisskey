/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Which of what a manifest offers an admin picked, where two plugins would otherwise take the same place: the path
// a page is opened at and the word a page or widget is called by. A plugin always knows a page by its `path`, and
// its stored keys never depend on these choices. Only what the installed manifest offers counts: anything else that
// is stored is treated as not chosen.
//
// Beside them, under `order`, is where an admin put the plugin among the ones with navigation items or a timeline
// button. It is written
// for all of them together (PluginStateService.reorder), so it is no part of the choices for one plugin: saving
// those keeps it, and it is left out of their mark.

import { canonicalJson, isObject } from './plugin-schema.js';
import { configDigestOf } from './plugin-config.js';
import { BUDGET } from './plugin-budget.js';
import type { PluginClient, PluginManifest } from './plugin-registry.js';

export type PluginPlacement = {
	/** By the `path` of a page, the path it is opened at: one of `path` and its `alternatives` */
	pages?: Record<string, string>;
	/** By `page:<path>` or `widget:<name>`, one of the `titles` of it */
	titles?: Record<string, string>;
};

type Page = NonNullable<PluginClient['pages']>[number];
type Widget = NonNullable<PluginClient['widgets']>[number];

/** Where a page can be opened, the default first */
export const pathsOf = (page: Page): string[] => [page.path, ...page.alternatives ?? []];

/** By key of each group of a placement, what can be chosen */
function choicesOf(manifest: PluginManifest): Record<keyof PluginPlacement, Map<string, readonly string[]>> {
	const pages = manifest.client?.pages ?? [];
	return {
		pages: new Map(pages.map(page => [page.path, pathsOf(page)])),
		titles: new Map([
			...pages.flatMap(page => page.titles === undefined ? [] : [[`page:${page.path}`, page.titles] as const]),
			...(manifest.client?.widgets ?? []).flatMap(widget => widget.titles === undefined ? [] : [[`widget:${widget.name}`, widget.titles] as const]),
		]),
	};
}

/** Why an admin cannot choose this for the plugin, or null */
export function placementProblem(manifest: PluginManifest, placement: PluginPlacement): string | null {
	const choices = choicesOf(manifest);
	for (const group of ['pages', 'titles'] as const) {
		for (const [key, value] of Object.entries(placement[group] ?? {})) {
			const offered = choices[group].get(key);
			if (offered === undefined) return `the plugin has nothing to choose for ${JSON.stringify(key)} in "${group}"`;
			if (!offered.includes(value)) return `${JSON.stringify(value)} is not one of the choices of ${JSON.stringify(key)}`;
		}
	}
	return null;
}

/** The part of a stored placement that the manifest offers. Empty groups are left out */
export function effectivePlacement(manifest: PluginManifest, stored: unknown): PluginPlacement {
	const choices = choicesOf(manifest);
	const kept = (group: keyof PluginPlacement) => {
		const values = isObject(stored) && isObject(stored[group]) ? stored[group] : {};
		const entries = Object.entries(values).filter((entry): entry is [string, string] =>
			typeof entry[1] === 'string' && (choices[group].get(entry[0])?.includes(entry[1]) ?? false));
		return entries.length === 0 ? {} : { [group]: Object.fromEntries(entries) };
	};
	return { ...kept('pages'), ...kept('titles') };
}

/** A stored placement without `order`: what an admin chooses for one plugin */
export function chosenIn(stored: unknown): PluginPlacement {
	if (!isObject(stored)) return {};
	const { order: _, ...chosen } = stored;
	return chosen as PluginPlacement;
}

/** Of the stored choices, so that a save does not undo another admin's */
export const placementDigestOf = (stored: unknown): string => configDigestOf(chosenIn(stored));

export const samePlacement = (a: unknown, b: unknown): boolean => canonicalJson(chosenIn(a)) === canonicalJson(chosenIn(b));

/** Whether an admin can say where the items of the plugin go: it declares a navigation item or a timeline button */
export const isOrdered = (manifest: PluginManifest): boolean => manifest.client?.timelineButton !== undefined || (manifest.client?.pages?.some(page => page.navigation !== undefined) ?? false);

/** Where an admin put the plugin (0 is first), or undefined */
export function orderOf(manifest: PluginManifest, stored: unknown): number | undefined {
	const order = isObject(stored) ? stored.order : undefined;
	return isOrdered(manifest) && typeof order === 'number' && Number.isSafeInteger(order) && order >= 0 && order < BUDGET.client.ordered ? order : undefined;
}

/** Of the order as it stands: which plugins there are to be put in order, and where each of them was put */
export const orderDigestOf = (plugins: readonly { manifest: PluginManifest; stored: unknown }[]): string =>
	configDigestOf(Object.fromEntries(plugins.map(({ manifest, stored }) => [manifest.id, orderOf(manifest, stored) ?? null])));

const chosenTitle = (key: string, titles: readonly string[] | undefined, placement: PluginPlacement) =>
	titles === undefined ? {} : { title: placement.titles?.[key] ?? titles[0] };

/** The path a page is opened at */
export const openedAt = (page: Page, placement: PluginPlacement): string => placement.pages?.[page.path] ?? page.path;

/**
 * What a client is told about a page. `as` only where it has alternatives, `title` (a key of `_manifest.names`)
 * only where it has titles, `navigation` only where it is declared: other pages are told without these fields.
 */
export const bootPageOf = (page: Page, placement: PluginPlacement) => ({
	path: page.path,
	...(page.replace === undefined ? {} : { replace: page.replace }),
	...(page.alternatives === undefined ? {} : { as: openedAt(page, placement) }),
	...chosenTitle(`page:${page.path}`, page.titles, placement),
	...(page.navigation === undefined ? {} : { navigation: page.navigation }),
});

export const bootWidgetOf = (widget: Widget, placement: PluginPlacement) => ({
	name: widget.name,
	...chosenTitle(`widget:${widget.name}`, widget.titles, placement),
	...(widget.page === undefined ? {} : { page: widget.page }),
	...(widget.policies === undefined ? {} : { policies: widget.policies }),
});

/** The placement that makes what a client is told the longest: for the budget of what every document carries */
export function longestPlacement(manifest: PluginManifest): PluginPlacement {
	const longest = (values: readonly string[]) => values.reduce((a, b) => JSON.stringify(b).length > JSON.stringify(a).length ? b : a);
	const choices = choicesOf(manifest);
	const group = (offered: Map<string, readonly string[]>) => Object.fromEntries([...offered].map(([key, values]) => [key, longest(values)]));
	return { pages: group(choices.pages), titles: group(choices.titles) };
}
