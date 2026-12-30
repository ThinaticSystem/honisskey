/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import type { App } from 'vue';
import { closedOnStop, createHost } from '@/honiplug/host.js';
import { pluginWidgetNames } from '@/honiplug/host/widget.js';
import { endPlugin } from '@/honiplug/lifetime.js';

// 本体の経路の表は、読み込むと本体の画面の全部を引き込むので、空にする
vi.mock('@/router.definition.js', () => ({ ROUTE_DEF: [] }));
vi.mock('@/router.js', () => ({ mainRouter: {}, useRouter: () => ({}) }));

/** 閉じたかを控える、偽の窓 */
function fakeDialogs() {
	const closed: string[] = [];
	const answers = new Map<string, () => void>();
	const opened = (label: string) => new Promise<void>(resolve => answers.set(label, resolve));

	return {
		closed,
		answer: async (label: string) => {
			answers.get(label)!();
			await Promise.resolve();
		},
		dialog: {
			confirm: ({ text }: { text: string; }) => ({ answered: opened(text).then(() => true), close: () => { closed.push(text); } }),
			alert: ({ text }: { text: string; }) => ({ closed: opened(text), close: () => { closed.push(text); } }),
			waiting: ({ label }: { label: string; }) => ({ done: () => {}, close: () => { closed.push(label); } }),
		},
	};
}

describe('無効にされたプラグイン', () => {
	test('出したままの確かめ・誤り・待ちの窓は、閉じる。閉じた後の窓と、ほかのプラグインの窓には、触らない', async () => {
		const dialogs = fakeDialogs();
		const own = closedOnStop('window-owner', dialogs.dialog);
		const other = closedOnStop('window-bystander', dialogs.dialog);

		own.confirm({ text: 'confirm' });
		own.alert({ text: 'alert' });
		own.waiting({ label: 'waiting' });
		own.alert({ text: 'answered' });
		own.waiting({ label: 'finished' }).done();
		other.alert({ text: 'bystander' });
		await dialogs.answer('answered');

		endPlugin('window-owner', 'disabled');

		// 後から出した窓から閉じる
		expect(dialogs.closed).toStrictEqual(['waiting', 'alert', 'confirm']);
	});
});

describe('宣言に無いウィジェット', () => {
	const app = { component: () => {} } as unknown as App;

	function hostOf(id: string, declared: string[]) {
		const client = { id, pages: [], widgets: declared.map(name => ({ name })), achievements: [] };
		const lent = { parts: { createParts: () => ({}) }, dialogs: {} };
		return createHost(app, client as never, { slots: new Map(), words: {}, lent: lent as never });
	}

	const addedBy = (id: string) => pluginWidgetNames.value.filter(name => name.startsWith(`honiplug:${id}:`));

	test('宣言した名前は足す', () => {
		const host = hostOf('declaring', ['box']);

		host.widget({ name: 'box', title: 'Box', mount: () => () => {} });

		expect(addedBy('declaring')).toStrictEqual(['honiplug:declaring:box']);
	});

	test('宣言に無い名前は、記録して無視し、返った口は呼んでも何も起きない', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const host = hostOf('mine', ['box']);

		host.widget({ name: 'other', title: 'Other', mount: () => () => {} }).show(false);

		expect(addedBy('mine')).toStrictEqual([]);
		expect(warn).toHaveBeenCalledWith(expect.any(String), 'mine', 'other');
		warn.mockRestore();
	});
});
