/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Which permissions of plugins a token of another app may be given, and what a screen of consent says of them.
// OAuth, MiAuth, the authorization of a registered app (`app/create`) and the screen that makes access tokens all ask here.
// Calling an endpoint still checks the plugin each time: a token keeps what it was given, and is refused while
// the plugin does not answer. When a plugin is approved again after a revocation, the permissions of it are
// taken from every token (PluginStateService.update): a user has to give them again.

import { approvalSubject, installedPlugins, pluginFiles, type PluginManifest } from './plugin-registry.js';
import { isObject } from './plugin-schema.js';
import type { PluginStateService } from './PluginStateService.js';

/** `read:plugin:<id>` and the like. No permission of core has this form */
const PLUGIN_PERMISSION = /^(?:read|write|write:admin):plugin:/;
export const isPluginPermission = (permission: string): boolean => PLUGIN_PERMISSION.test(permission);

/** Every permission of one plugin that a token can hold, whatever its manifest declares now */
export const permissionNamesOfPlugin = (pluginId: string): string[] => ['read', 'write', 'write:admin'].map(kind => `${kind}:plugin:${pluginId}`);

/**
 * What a token made for a registered app has: the app's permissions of core, and those of its permissions of
 * plugins that the token holds itself, which its user was asked for and that were not taken from it since
 */
export const appTokenPermissions = (app: readonly string[], held: readonly string[]): string[] =>
	app.filter(permission => !isPluginPermission(permission) || held.includes(permission));

const MAX_NAME_LENGTH = 64;
const MAX_DESCRIPTION_LENGTH = 200;
// Controls, line breaks, invisible characters and those that change the direction of text
const UNSHOWABLE = /[\p{Cc}\u061C\u200B\u200E\u200F\u2028\u2029\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/gu;

/**
 * Each permission of the plugins that are approved and turned on, with the plugin that declares it. Read now:
 * `activePluginIds` of the registry can be some seconds behind what an admin did
 */
async function grantable(states: PluginStateService): Promise<{ permission: string; manifest: PluginManifest; revocations: number }[]> {
	const found = await Promise.all(installedPlugins().map(async ({ manifest }) => {
		if (manifest == null) return [];
		const { active, revocations } = await states.status(manifest);
		return active ? approvalSubject(manifest).declaration.permissions.map(permission => ({ permission, manifest, revocations })) : [];
	}));
	return found.flat();
}

export async function grantablePluginPermissions(states: PluginStateService): Promise<ReadonlySet<string>> {
	return new Set((await grantable(states)).map(({ permission }) => permission));
}

/** `permissions` without those of plugins that cannot be given now. All others are left as they are */
export async function withoutUngrantablePluginPermissions(states: PluginStateService, permissions: readonly string[]): Promise<string[]> {
	if (!permissions.some(isPluginPermission)) return [...permissions];
	const allowed = await grantablePluginPermissions(states);
	return permissions.filter(permission => !isPluginPermission(permission) || allowed.has(permission));
}

/**
 * For a consent that is turned into a token later: each of `permissions` that is of a plugin and can be given now,
 * with how often that plugin has been revoked
 */
export async function pluginConsentOf(states: PluginStateService, permissions: readonly string[]): Promise<ReadonlyMap<string, number>> {
	if (!permissions.some(isPluginPermission)) return new Map();
	return new Map((await grantable(states))
		.filter(({ permission }) => permissions.includes(permission))
		.map(({ permission, revocations }) => [permission, revocations]));
}

/**
 * `permissions` without those of plugins that were not in `consented`, cannot be given now, or were revoked since (a
 * deletion of the data revokes too): a new approval takes them from the tokens there are, and this one comes after it
 */
export async function withoutRevokedSinceConsent(states: PluginStateService, permissions: readonly string[], consented: ReadonlyMap<string, number>): Promise<string[]> {
	const now = await pluginConsentOf(states, permissions);
	return permissions.filter(permission => !isPluginPermission(permission) || (now.has(permission) && now.get(permission) === consented.get(permission)));
}

/**
 * For a token that was just given `added`, checked against `consented` before it was written: an approval after a
 * revocation made while it was being written did not see it, so what does not count any more is taken from it here
 */
export async function takeRevokedFromToken(states: PluginStateService, tokenId: string, added: readonly string[], consented: ReadonlyMap<string, number>): Promise<void> {
	const held = await withoutRevokedSinceConsent(states, added, consented);
	const lost = added.filter(permission => !held.includes(permission));
	if (lost.length > 0) await states.takeFromToken(tokenId, lost);
}

/**
 * Runs `check` on a token that was just written. Where the check itself fails (the database, say), `remove` takes back
 * what was written: nothing is kept of a token that could not be checked. Where that fails too, both errors are thrown,
 * and what was written stays until its user deletes it, or a new approval after a revocation takes it
 */
export async function removedIfUnchecked<TValue>(check: () => Promise<TValue>, remove: () => Promise<unknown>): Promise<TValue> {
	try {
		return await check();
	} catch (error) {
		try {
			await remove();
		} catch (removalError) {
			throw new AggregateError([error, removalError], 'A token that was just written could not be checked, nor taken back');
		}
		throw error;
	}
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
