/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What is told of the screen side of a plugin: to the admin who approves it, and to every visitor once it is approved

import { approvalSubject } from './approval.js';
import { pluginFiles } from './files.js';
import type { PluginClient, PluginManifest } from './manifest.js';
import { bootPageOf, bootWidgetOf, type PluginPlacement } from './placement.js';

/** What the admin is shown about the screen side before approving it: no contents and no paths of the server */
export function clientSummaryOf(manifest: PluginManifest) {
	if (manifest.client == null) return null;
	const files = pluginFiles(manifest).client;
	return {
		entry: manifest.client.entry,
		// Only where declared: a plugin without it is listed without the field
		...(manifest.client.load === undefined ? {} : { load: manifest.client.load }),
		pages: manifest.client.pages ?? [],
		// Only where declared: a plugin without it is listed without the field
		...(manifest.client.widgets === undefined ? {} : { widgets: manifest.client.widgets }),
		...(manifest.client.timelineButton === undefined ? {} : { timelineButton: manifest.client.timelineButton }),
		uses: manifest.client.uses ?? [],
		coreApi: manifest.client.coreApi ?? [],
		files: [...files],
		fileCount: files.length,
		totalBytes: files.reduce((total, file) => total + file.size, 0),
	};
}

export type PluginBootEntry = ReturnType<typeof bootEntryOf>;

/**
 * What every visitor is told about an approved plugin that has a screen (`pluginClients` of `meta`): what a
 * client needs to start it. No words of `_manifest` and no list of files, whose size is up to the plugin.
 */
export function bootEntryOf(
	manifest: PluginManifest,
	client: PluginClient,
	state: 'on' | 'off',
	placement: PluginPlacement,
	pages = client.pages ?? [],
	order?: number,
) {
	return {
		id: manifest.id,
		version: manifest.version,
		digest: approvalSubject(manifest).digest,
		state,
		icon: manifest.icon ?? null,
		apiVersion: client.apiVersion,
		entry: client.entry,
		...(client.load === undefined ? {} : { load: client.load }),
		pages: pages.map(page => bootPageOf(page, placement)),
		uses: client.uses ?? [],
		coreApi: client.coreApi ?? [],
		// Only where declared: the meta and documents of a plugin without it have no such field
		...(client.widgets === undefined ? {} : { widgets: client.widgets.map(widget => bootWidgetOf(widget, placement)) }),
		...(client.timelineButton === undefined ? {} : { timelineButton: client.timelineButton }),
		...(manifest.achievements === undefined ? {} : { achievements: manifest.achievements }),
		// Only once an admin has put the plugins in order
		...(order === undefined ? {} : { order }),
	};
}
