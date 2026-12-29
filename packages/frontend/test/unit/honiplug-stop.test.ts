/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import type { App } from 'vue';
import { closedOnStop, tellPluginDisabled } from '@/honiplug-ports.js';
import { pluginWidgetNames, registerWidget, stopWidgets } from '@/honiplug-widget.js';

const app = { component: vi.fn() } as unknown as App;
const widget = (name: string) => ({ name, title: name, mount: () => () => {} });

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
	test('コードが足したウィジェットは、出さなくなる（後から出せと言っても、後から足しても）。ほかのプラグインの物は出たまま', () => {
		const handle = registerWidget(app, 'stopped-one', widget('box'));
		registerWidget(app, 'stopped-one-too', widget('box'));

		stopWidgets('stopped-one');
		handle.show(true);
		registerWidget(app, 'stopped-one', widget('late'));

		expect(pluginWidgetNames.value.filter(name => name.startsWith('honiplug:stopped-one'))).toStrictEqual(['honiplug:stopped-one-too:box']);
	});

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

		tellPluginDisabled('window-owner');

		expect(dialogs.closed).toStrictEqual(['confirm', 'alert', 'waiting']);
	});
});
