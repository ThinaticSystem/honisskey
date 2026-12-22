/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { reactive } from 'vue';

// os.select / os.alert / os.toast をページ内のダイアログで再現する
export type DialogState =
	| { kind: 'select'; title?: string; items: { value: string; label: string; }[]; value: string; resolve: (r: { canceled: boolean; result: string | null; }) => void; }
	| { kind: 'alert'; type?: string; title?: string; text?: string; resolve: () => void; };

export const dialogs = reactive<DialogState[]>([]);
export const toasts = reactive<{ id: number; text: string; }[]>([]);

export function select(props: { title?: string; items: ({ value: string; label: string; } | undefined)[]; default?: string | null; }) {
	return new Promise<{ canceled: boolean; result: string | null; }>(resolve => {
		const items = props.items.filter((x): x is { value: string; label: string; } => x != null);
		dialogs.push({ kind: 'select', title: props.title, items, value: props.default ?? items[0]?.value ?? '', resolve });
	});
}

export function alert(props: { type?: string; title?: string; text?: string; }) {
	return new Promise<void>(resolve => {
		dialogs.push({ kind: 'alert', ...props, resolve });
	});
}

let toastId = 0;
export function toast(text: string) {
	const id = toastId++;
	toasts.push({ id, text });
	window.setTimeout(() => {
		const index = toasts.findIndex(t => t.id === id);
		if (index !== -1) toasts.splice(index, 1);
	}, 3500);
}

// プレビューにはサーバーがないので、設定の保存は送らずにそのまま返す
export async function apiWithDialog<T>(_endpoint: string, params: T): Promise<T> {
	return params;
}
