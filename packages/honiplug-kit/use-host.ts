/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// So that a declaration (MSIE) takes nothing: what it needs of the client, its own implementation asks for here

import type { Host } from './plugin.js';

let current: Host | null = null;

/** `run` and what it calls, until they return, are of the plugin that this host is for */
export function withHost<T>(host: Host, run: () => T): T {
	const outer = current;
	current = host;
	try {
		return run();
	} finally {
		current = outer;
	}
}

/** What the client gives to the plugin that is being started. In `definePlugin` and `app`, and in what they call, but not after an `await` */
export function useHost(): Host {
	if (current == null) throw new Error('useHost() was called after the start of the plugin: call it at the top of definePlugin() or app()');
	return current;
}

/** Something that a plugin has one of for each start, whoever asks first. `const useSession = perHost(createSession)` */
export function perHost<T>(create: (host: Host) => T): () => T {
	const made = new WeakMap<Host, { value: T }>();

	return () => {
		const host = useHost();
		let found = made.get(host);
		if (found == null) {
			found = { value: create(host) };
			made.set(host, found);
		}
		return found.value;
	};
}
