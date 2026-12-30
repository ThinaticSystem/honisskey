/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The names of the permissions of plugins. A plugin has at most one of each kind

const KINDS = ['read', 'write', 'write:admin'] as const;
/** `read:plugin:<id>` and the like. No permission of core has this form */
const PLUGIN_PERMISSION = /^(?:read|write|write:admin):plugin:/;

export const pluginPermission = (kind: typeof KINDS[number], pluginId: string): string => `${kind}:plugin:${pluginId}`;

export const isPluginPermission = (permission: string): boolean => PLUGIN_PERMISSION.test(permission);

/** Every permission of one plugin that a token can hold, whatever its manifest declares now */
export const permissionNamesOfPlugin = (pluginId: string): string[] => KINDS.map(kind => pluginPermission(kind, pluginId));

/**
 * What a token made for a registered app has: the app's permissions of core, and those of its permissions of
 * plugins that the token holds itself, which its user was asked for and that were not taken from it since
 */
export const appTokenPermissions = (app: readonly string[], held: readonly string[]): string[] =>
	app.filter(permission => !isPluginPermission(permission) || held.includes(permission));
