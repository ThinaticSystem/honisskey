/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Permissions of server plugins on the screens that give a token to an app. The server decides which can be given

import { ref, shallowRef } from 'vue';
import { lang } from '@@/js/config.js';
import type * as Misskey from 'misskey-js';
import { misskeyApi } from '@/utility/misskey-api.js';

export type PluginPermission = Misskey.entities.PluginsPermissionsResponse[number];

/** `read:plugin:<id>` and the like. No permission of core has this form */
export const isPluginPermission = (permission: string): boolean => /^(?:read|write|write:admin):plugin:/.test(permission);

/** What can be given now, read only when `needed`. Empty while it is read, and when it cannot be */
export function usePluginPermissions(needed: boolean) {
	const offered = shallowRef<readonly PluginPermission[]>([]);
	const loading = ref(needed);
	if (needed) {
		misskeyApi('plugins/permissions', { lang })
			.then(found => { offered.value = found; })
			.catch(err => console.warn('failed to read the permissions of plugins:', err))
			.finally(() => { loading.value = false; });
	}
	return { offered, loading };
}
