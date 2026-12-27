/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Which permissions of plugins a token of another app may be given, and what a screen of consent says of them.
// OAuth, MiAuth and the screen that makes access tokens all ask here. Calling an endpoint still checks the
// plugin each time: a token keeps what it was given, and is refused while the plugin does not answer.

import { approvalSubject, installedPlugins, pluginFiles, type PluginManifest } from './plugin-registry.js';
import { isObject } from './plugin-schema.js';
import type { PluginStateService } from './PluginStateService.js';

/** `read:plugin:<id>` and the like. No permission of core has this form */
const PLUGIN_PERMISSION = /^(?:read|write|write:admin):plugin:/;

const MAX_NAME_LENGTH = 64;
const MAX_DESCRIPTION_LENGTH = 200;
// Controls, line breaks, invisible characters and those that change the direction of text
const UNSHOWABLE = /[\p{Cc}\u061C\u200B\u200E\u200F\u2028\u2029\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/gu;

/**
 * Each permission of the plugins that are approved and turned on, with the plugin that declares it. Read now:
 * `activePluginIds` of the registry can be some seconds behind what an admin did
 */
async function grantable(states: PluginStateService): Promise<{ permission: string; manifest: PluginManifest }[]> {
	const found = await Promise.all(installedPlugins().map(async ({ manifest }) => manifest != null && (await states.status(manifest)).active
		? approvalSubject(manifest).declaration.permissions.map(permission => ({ permission, manifest }))
		: []));
	return found.flat();
}

export async function grantablePluginPermissions(states: PluginStateService): Promise<ReadonlySet<string>> {
	return new Set((await grantable(states)).map(({ permission }) => permission));
}

/** `permissions` without those of plugins that cannot be given now. All others are left as they are */
export async function withoutUngrantablePluginPermissions(states: PluginStateService, permissions: readonly string[]): Promise<string[]> {
	if (!permissions.some(permission => PLUGIN_PERMISSION.test(permission))) return [...permissions];
	const allowed = await grantablePluginPermissions(states);
	return permissions.filter(permission => !PLUGIN_PERMISSION.test(permission) || allowed.has(permission));
}

/** A word of a plugin as one line of plain text, so that it cannot break out of where the screen puts it */
function plainLine(value: unknown, maxLength: number): string | null {
	if (typeof value !== 'string') return null;
	const line = [...value.replace(UNSHOWABLE, ' ').replace(/\s+/g, ' ').trim()].slice(0, maxLength).join('');
	return line === '' ? null : line;
}

/**
 * What can be given, with the plugin's own words in `lang`, else in en-US, else in ja-JP: its name
 * (`_manifest.title`) and `_manifest.permissions.<permission>`. They are text of the plugin, not of this server
 */
export async function describeGrantablePluginPermissions(states: PluginStateService, lang: string) {
	const languages = [lang, 'en-US', 'ja-JP'];
	return (await grantable(states)).map(({ permission, manifest }) => {
		const { texts } = pluginFiles(manifest);
		const word = (path: readonly string[], maxLength: number): string | null => {
			for (const language of languages) {
				let at: unknown = Object.hasOwn(texts, language) ? texts[language] : undefined;
				for (const key of path) at = isObject(at) && Object.hasOwn(at, key) ? at[key] : undefined;
				const line = plainLine(at, maxLength);
				if (line !== null) return line;
			}
			return null;
		};
		return {
			permission,
			pluginId: manifest.id,
			pluginName: word(['title'], MAX_NAME_LENGTH) ?? manifest.id,
			description: word(['permissions', permission], MAX_DESCRIPTION_LENGTH),
		};
	});
}
