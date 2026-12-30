/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Plugins installed on this server, read from disk. Reading them runs no plugin code. This module has no DI
// dependency on purpose, so that core services can ask what is installed without depending on HoniPlug.

import * as fs from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadPlugin, reservedError, type InstalledPlugin } from './manifest/load.js';
import type { Totals } from './misc/measure.js';
import { repositoryDir } from './misc/repository-dir.js';

let installed: readonly InstalledPlugin[] | null = null;
let allowClientCode = false;
let coreNames: ReadonlySet<string> = new Set();

export function pluginsDir(): string {
	if (process.env.HONIPLUG_PLUGINS_DIR) return resolve(process.env.HONIPLUG_PLUGINS_DIR);
	return resolve(repositoryDir(), 'plugins');
}

/** The directory of the cache: the one `HONIPLUG_CACHE_DIR` names, else one beside the plugins */
export function pluginCacheRoot(pluginsDir: string): string {
	const named = process.env.HONIPLUG_CACHE_DIR;
	// An empty value names nothing
	return resolve(named != null && named !== '' ? named : `${dirname(pluginsDir)}/.plugin-cache`);
}

/**
 * Whether this server sends the code of plugin screens to browsers. Only the environment of the server says
 * so, read when the plugins are: no screen or endpoint of the server can turn it on.
 */
export const clientCodeAllowed = (): boolean => allowClientCode;

export function reloadInstalledPlugins(): readonly InstalledPlugin[] {
	const root = pluginsDir();
	allowClientCode = ['1', 'true'].includes(process.env.HONIPLUG_ALLOW_CLIENT_CODE ?? '');
	const used: Totals = { heldBytes: 0, listBytes: 0, bootBytes: 0 };

	installed = fs.existsSync(root)
		? fs.readdirSync(root, { withFileTypes: true })
			.filter(entry => (entry.isDirectory() || entry.isSymbolicLink()) && !entry.name.startsWith('.'))
			// Which plugins the totals leave out must not depend on the file system
			.sort((a, b) => a.name < b.name ? -1 : 1)
			.map((entry): InstalledPlugin => entry.isDirectory()
				? loadPlugin(resolve(root, entry.name), entry.name, used, coreNames)
				// Said, so that an admin does not wonder why the plugin is missing
				: {
					id: entry.name,
					dir: resolve(root, entry.name),
					manifest: null,
					error: 'a symbolic link is not loaded: put the directory itself here',
				})
		: [];

	return installed;
}

export function installedPlugins(): readonly InstalledPlugin[] {
	return installed ?? reloadInstalledPlugins();
}

/** `names` is the first path segment of every core endpoint: a plugin with such an id is not loaded */
export function reserveIds(names: Iterable<string>): readonly InstalledPlugin[] {
	coreNames = new Set(names);
	installed = installedPlugins().map(plugin => plugin.manifest != null && coreNames.has(plugin.id)
		? { id: plugin.id, dir: plugin.dir, manifest: null, error: reservedError(plugin.id) }
		: plugin);
	return installed;
}
