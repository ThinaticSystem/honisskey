/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The permissions of plugins on the screens where an app asks for them

import { shallowRef } from 'vue';
import * as Misskey from 'misskey-js';
import { parsePermission } from '@/honiplug/names.js';
import { i18n } from '@/i18n.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { lang } from '@@/js/config.js';

/** What the server can give to an app now */
const given = shallowRef<Misskey.entities.HoniplugPermissionsResponse | null>(null);
let asked: Promise<Misskey.entities.HoniplugPermissionsResponse> | null = null;

export async function loadHoniPlugPermissions(): Promise<string[]> {
	try {
		asked ??= misskeyApi('honiplug/permissions', { lang });
		given.value = await asked;
	} catch (err) {
		console.error('HoniPlug: failed to get the permissions:', err);
		asked = null;
	}
	return (given.value ?? []).map(({ permission }) => permission);
}

/** Something that an app can ask for: of core, or of a plugin */
export const isPermission = (name: string) => (Misskey.permissions as readonly string[]).includes(name) || parsePermission(name) != null;

/**
 * What a permission allows. For one of a plugin: which plugin, and the kind of access in words that the plugin cannot
 * choose. Reactive: until its words are here, and when it cannot be given, it is the permission itself
 */
export function permissionText(permission: string): string {
	const parsed = parsePermission(permission);
	if (parsed == null) return i18n.ts._permissions[permission as keyof typeof i18n.ts._permissions] ?? permission;

	void loadHoniPlugPermissions();
	const found = given.value?.find(x => x.permission === permission);
	if (found == null) return permission;

	const isolate = (text: string) => `\u2068${text}\u2069`;
	return i18n.tsx._honiplug.permissionOfPlugin({
		name: isolate(found.pluginName),
		id: found.pluginId,
		access: i18n.ts._honiplug._access[parsed.access === 'write:admin' ? 'admin' : parsed.access],
		description: isolate(found.description ?? permission),
	});
}
