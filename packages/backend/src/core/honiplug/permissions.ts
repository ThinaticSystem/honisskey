/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Which permissions of plugins a token of another app may be given, and what a screen of consent says of them.
// OAuth, MiAuth, the authorization of a registered app (`app/create`) and the screen that makes access tokens all ask here.
// Calling an endpoint still checks the plugin each time: a token keeps what it was given, and is refused while
// the plugin does not answer. When a plugin is approved again after a revocation, the permissions of it are
// taken from every token (HoniPlugStateService.update): a user has to give them again.

import { approvalSubject } from './manifest/approval.js';
import { pluginFiles } from './manifest/files.js';
import type { PluginManifest } from './manifest/manifest.js';
import { isPluginPermission, permissionNamesOfPlugin } from './manifest/permission-names.js';
import { isObject } from './misc/json.js';
import type { HoniPlugStateService } from './HoniPlugStateService.js';
import { installedPlugins } from './registry.js';
import type { EntityManager } from 'typeorm';

const MAX_NAME_LENGTH = 64;
const MAX_DESCRIPTION_LENGTH = 200;
// Controls, line breaks, invisible characters and those that change the direction of text
const UNSHOWABLE = /[\p{Cc}\u061C\u200B\u200E\u200F\u2028\u2029\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/gu;

const permissionsOf = ({ manifest, revocations }: { manifest: PluginManifest; revocations: number }) =>
	approvalSubject(manifest).declaration.permissions.map(permission => ({ permission, manifest, revocations }));

const consentTo = (permissions: readonly string[], given: readonly { permission: string; revocations: number }[]): ReadonlyMap<string, number> =>
	new Map(given.filter(({ permission }) => permissions.includes(permission)).map(({ permission, revocations }) => [permission, revocations]));

/**
 * Each permission of the plugins that are approved and turned on, with the plugin that declares it. Read now:
 * `activePluginIds` of active.ts can be some seconds behind what an admin did
 */
async function grantable(states: HoniPlugStateService): Promise<{ permission: string; manifest: PluginManifest; revocations: number }[]> {
	const found = await Promise.all(installedPlugins().map(async ({ manifest }) => {
		if (manifest == null) return [];
		const { active, revocations } = await states.status(manifest);
		return active ? permissionsOf({ manifest, revocations }) : [];
	}));
	return found.flat();
}

export async function grantablePluginPermissions(states: HoniPlugStateService): Promise<ReadonlySet<string>> {
	return new Set((await grantable(states)).map(({ permission }) => permission));
}

/** `permissions` without those of plugins that cannot be given now. All others are left as they are */
export async function withoutUngrantablePluginPermissions(states: HoniPlugStateService, permissions: readonly string[]): Promise<string[]> {
	if (!permissions.some(isPluginPermission)) return [...permissions];
	const allowed = await grantablePluginPermissions(states);
	return permissions.filter(permission => !isPluginPermission(permission) || allowed.has(permission));
}

/**
 * For a consent that is turned into a token later: each of `permissions` that is of a plugin and can be given now,
 * with how often that plugin has been revoked
 */
export async function pluginConsentOf(states: HoniPlugStateService, permissions: readonly string[]): Promise<ReadonlyMap<string, number>> {
	if (!permissions.some(isPluginPermission)) return new Map();
	return consentTo(permissions, await grantable(states));
}

/**
 * Runs `write`, which gives `permissions` to a token, without those of plugins that cannot be given now, or that were
 * revoked since `consented` (a deletion of the data revokes too). A revocation is either seen here, or waits until the
 * token is stored: the approval that follows it then takes the permissions from this token too
 */
export async function givingPermissions<TValue>(
	states: HoniPlugStateService,
	permissions: readonly string[],
	write: (permissions: string[], manager: EntityManager) => Promise<TValue>,
	consented?: ReadonlyMap<string, number>,
): Promise<TValue> {
	const asked = installedPlugins().flatMap(({ manifest }) =>
		manifest != null && permissionNamesOfPlugin(manifest.id).some(permission => permissions.includes(permission)) ? [manifest] : []);

	return await states.whileUnchanged(asked, async (active, manager) => {
		const now = consentTo(permissions, active.flatMap(permissionsOf));
		const counts = (permission: string) => now.has(permission) && (consented === undefined || now.get(permission) === consented.get(permission));
		return await write(permissions.filter(permission => !isPluginPermission(permission) || counts(permission)), manager);
	});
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
export async function describeGrantablePluginPermissions(states: HoniPlugStateService, lang: string) {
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
