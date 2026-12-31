/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/** 状態が変わったことを、見ている側（宣言と通知）へ伝える */
export function createChanges() {
	const listeners = new Set<() => void>();
	let isTelling = false;

	/** 続けて変わった分は、まとめて1度だけ伝える */
	function tell(): void {
		if (isTelling) return;
		isTelling = true;

		queueMicrotask(() => {
			isTelling = false;
			for (const listener of [...listeners]) listener();
		});
	}

	return {
		tell,

		subscribe(listener: () => void): () => void {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},

		/** 項目を書き換えると伝わる object */
		watched: <T extends object>(target: T): T => new Proxy(target, {
			set(object, key, value) {
				const isChanged = !Object.is(Reflect.get(object, key), value);
				Reflect.set(object, key, value);
				if (isChanged) tell();
				return true;
			},
		}),
	};
}

export type Changes = ReturnType<typeof createChanges>;
