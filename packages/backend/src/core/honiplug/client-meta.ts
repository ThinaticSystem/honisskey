/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What clients are told of the plugins (`plugins` and `pluginClients` of `meta`), and which plugin has a page path

import { pathsOf, type PluginManifest, type PluginPage } from './manifest/manifest.js';
import { effectivePlacement, openedAt, orderOf } from './manifest/placement.js';
import { bootEntryOf, type PluginBootEntry } from './manifest/screen.js';
import type { HoniPlugStateService, PluginStatus } from './HoniPlugStateService.js';
import { clientCodeAllowed, installedPlugins } from './registry.js';

type States = Pick<HoniPlugStateService, 'status'>;

/** The fields of `meta` about plugins. None at all on a server without plugins */
export async function pluginMeta(states: States): Promise<{ plugins?: string[]; pluginClients?: PluginBootEntry[] }> {
	return {
		...(installedPlugins().length > 0 ? { plugins: await usablePluginIds(states) } : {}),
		...await pluginClientsMeta(states),
	};
}

/** What clients are told they can use: usable and not still starting */
async function usablePluginIds(states: States): Promise<string[]> {
	const statuses = await Promise.all(installedPlugins().map(async plugin => {
		const status = plugin.manifest == null ? null : await states.status(plugin.manifest);
		return status?.usable && !status.preparing ? plugin.id : null;
	}));
	return statuses.filter(id => id != null);
}

/**
 * `pluginClients` of `meta`, for every visitor: the screens of the approved plugins. `off`: approved but
 * not usable now. Plugins that are not approved are not named. Nothing at all when there is none, so that
 * the documents of a server without plugins stay as they are.
 */
export async function pluginClientsMeta(states: States): Promise<{ pluginClients?: PluginBootEntry[] }> {
	const entries = (await listedScreens(states)).map(({ manifest, client, usable, pages, placement, order }) =>
		bootEntryOf(manifest, client, usable ? 'on' : 'off', placement, pages, order));
	return entries.length > 0 ? { pluginClients: entries } : {};
}

/**
 * The plugins that `pluginClients` lists (approved ones with a screen), in its order, which is that of the
 * directory names. Each page is opened at the path the admin chose, or else at its own. A path that an earlier
 * plugin has is in `taken` instead of `pages` (compared as text: a path with an empty part is not loaded).
 * A plugin that is turned off keeps its pages, so that the answer depends only on the names, the approvals and
 * the choices: every process gives the same one, also one that could not run a plugin.
 * `statusOf`: an answer that also says other things of a state passes the one it has read, so that they fit.
 */
export async function listedScreens(states: States, statusOf: (manifest: PluginManifest) => PluginStatus | Promise<PluginStatus> = states.status) {
	if (!clientCodeAllowed()) return [];

	const found = await Promise.all(installedPlugins().map(async ({ manifest }) => {
		if (manifest?.client == null) return null;
		const { approved, usable, storedPlacement } = await statusOf(manifest);
		return approved ? {
			manifest,
			client: manifest.client,
			usable,
			placement: effectivePlacement(manifest, storedPlacement),
			order: orderOf(manifest, storedPlacement),
		} : null;
	}));

	const holders = new Map<string, string>();
	const screens = found.filter(screen => screen != null).map(screen => {
		const pages: PluginPage[] = [];
		const lost: { page: PluginPage; at: string; by: string }[] = [];

		for (const page of screen.client.pages ?? []) {
			const at = openedAt(page, screen.placement);
			const by = holders.get(at);
			if (by === undefined) {
				holders.set(at, screen.manifest.id);
				pages.push(page);
			} else {
				lost.push({ page, at, by });
			}
		}

		return { ...screen, pages, lost };
	});

	// Only now is every path that is held known
	return screens.map(({ lost, ...screen }) => ({
		...screen,
		taken: lost.map(({ page, at, by }) => ({
			path: page.path,
			by,
			// Only where there is something to choose: other plugins are listed without the field
			...(page.alternatives === undefined ? {} : { as: at, free: pathsOf(page).filter(path => !holders.has(path)) }),
		})),
	}));
}
