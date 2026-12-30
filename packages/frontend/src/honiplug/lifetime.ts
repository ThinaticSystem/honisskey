/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// honiplug のプラグインごとの一生と、終わる時に戻すことの一覧
// プラグインが足した物と始めた購読は、足した所で戻し方を登録し、終わる時にここからまとめて戻す
// 多くの module から読まれるので、vue も本体のほかの module も読まない

/** disabled は無効にされた・取り消された。failed は起こすのに失敗した */
export type PluginEnd = 'disabled' | 'failed';

/** 終わる時に戻すことを、1 つのプラグインの一覧に登録する口 */
export type AtPluginEnd = (undo: (end: PluginEnd) => void) => void;

const ends = new Map<string, PluginEnd>();
const undos = new Map<string, Set<(end: PluginEnd) => void>>();
const stopListeners = new Set<(id: string) => void>();

export const isPluginStopped = (id: string): boolean => ends.get(id) === 'disabled';

export const hasPluginEnded = (id: string): boolean => ends.has(id);

/** 画面の持ち物を片付ける側が、無効にされたことを受ける */
export function onPluginStopped(listener: (id: string) => void): void {
	stopListeners.add(listener);
}

/** ほかの相手を、1 つの例外で止めない */
export function safely(run: () => void): void {
	try {
		run();
	} catch (err) {
		console.error('Failed to tell honiplug plugin:', err);
	}
}

/** 終わる時に 1 回呼ぶ関数を登録する。返るのは、登録を取り消す関数（undo は呼ばない） */
export function atPluginEnd(id: string, undo: (end: PluginEnd) => void): () => void {
	// 同じ関数を 2 回渡されても、別々に取り消せるように包む
	const registered = (end: PluginEnd): void => undo(end);
	const list = undos.get(id) ?? new Set();
	undos.set(id, list.add(registered));

	const ended = ends.get(id);
	if (ended !== undefined) queueMicrotask(() => {
		if (list.delete(registered)) safely(() => registered(ended));
	});

	return () => { list.delete(registered); };
}

/** 始めた購読を、終わる時にやめる。返るのは、先に自分でやめる関数。stop は、合わせて 1 回しか呼ばない */
export function untilPluginEnd(id: string, stop: () => void): () => void {
	let stopped = false;
	const stopOnce = (): void => {
		if (stopped) return;
		stopped = true;
		cancel();
		stop();
	};
	const cancel = atPluginEnd(id, stopOnce);
	return stopOnce;
}

/** プラグインが終わった。登録した物を、後から登録した順に戻す。プラグインの例外は、呼んだ側に届かない */
export function endPlugin(id: string, end: PluginEnd): void {
	const current = ends.get(id);
	if (current === 'disabled' || current === end) return;
	ends.set(id, end);

	const list = undos.get(id);
	if (list != null) {
		undos.delete(id);
		// 戻している間に取り消された物は、呼ばない
		for (const undo of [...list].reverse()) {
			if (list.delete(undo)) safely(() => undo(end));
		}
	}

	if (end === 'disabled') {
		for (const listener of stopListeners) safely(() => listener(id));
	}
}
