/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/** 知らせの名前ごとの聞き手。emit で、本体の代わりに知らせる */
function fakeEmitter() {
	const listeners = new Map<string, ((body?: unknown) => void)[]>();

	return {
		on: (type: string, listener: (body?: unknown) => void) => {
			listeners.set(type, [...listeners.get(type) ?? [], listener]);
		},
		emit: (type: string) => (listeners.get(type) ?? []).forEach(listener => listener(null)),
		clear: () => listeners.clear(),
	};
}

/** 本体の WebSocket の偽物。all は全員あて（つながった・切れたも）、main は本人あての知らせ */
export function fakeStream() {
	const all = fakeEmitter();
	const main = fakeEmitter();
	const stream = {
		state: 'initializing' as 'initializing' | 'connected' | 'reconnecting',
		on: all.on,
		useChannel: () => ({ on: main.on }),
	};

	return {
		all, main, stream,
		reset: () => {
			all.clear();
			main.clear();
			stream.state = 'initializing';
		},
	};
}
