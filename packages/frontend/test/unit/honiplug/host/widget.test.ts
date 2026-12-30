/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import type { App } from 'vue';
import { pluginWidgetNames, registerWidget } from '@/honiplug/host/widget.js';

const app = { component: vi.fn() } as unknown as App;
const widget = (name: string) => ({ name, title: name, mount: () => () => {} });

describe('無効にされたプラグイン', () => {
	test('コードが足したウィジェットは、外すと出さなくなる（後から出せと言っても）。ほかのプラグインの物は出たまま', () => {
		const handle = registerWidget(app, 'stopped-one', widget('box'));
		registerWidget(app, 'stopped-one-too', widget('box'));

		handle.remove({ keepDeclared: false });
		handle.show(true);

		expect(pluginWidgetNames.value.filter(name => name.startsWith('honiplug:stopped-one'))).toStrictEqual(['honiplug:stopped-one-too:box']);
	});
});
