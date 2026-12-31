/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { reactive } from 'vue';
import type { PluginClient } from '@/honiplug/plugins.js';
import { $i } from '@/i.js';
import { store } from '@/store.js';
import { useStream } from '@/stream.js';
import { misskeyApi } from '@/utility/misskey-api.js';

type Settings = Record<string, unknown>;

/** The settings of the user for a plugin, in the registry of core. Written at each change, and changed when another tab writes */
export async function loadSettings({ id, client: { userSettings } }: PluginClient, onStop: (() => void)[]): Promise<Settings> {
	const properties = (userSettings?.properties ?? {}) as Record<string, { default?: unknown; }>;
	const settings: Settings = reactive(Object.fromEntries(Object.entries(properties).map(([key, { default: value }]) => [key, value])));
	if ($i == null || userSettings == null) return settings;

	// A scope takes no `-`, and an id no `_`
	const scope = ['client', 'honiplug', id.replaceAll('-', '_')];
	Object.assign(settings, await misskeyApi('i/registry/get-all', { scope }));

	if (store.s.realtimeMode) {
		const connection = useStream().useChannel('main');
		connection.on('registryUpdated', updated => {
			if (updated.scope?.join() === scope.join()) settings[updated.key] = updated.value;
		});
		onStop.push(() => connection.dispose());
	}

	return new Proxy(settings, {
		set: (target, key, value) => {
			target[key as string] = value;
			misskeyApi('i/registry/set', { scope, key: key as string, value }).catch(err => console.error(`HoniPlug: failed to save a setting of "${id}":`, err));
			return true;
		},
	});
}
