/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { ref } from 'vue';
import type { HoniPlugScope } from '@/honiplug-scope.js';
import { declareTimelineButton, pluginTimelineTabs, registerTimelineButton, removeTimelineButton, stopTimelineButtons } from '@/honiplug-timeline.js';
import type { DeclaredTimelineButton } from '@/honiplug-timeline.js';

const scope = { own: () => {}, release: () => {} } as unknown as HoniPlugScope;
const button = (title: string) => ({ title, mount: () => () => {} });
const declared = (title: string, more: Partial<DeclaredTimelineButton> = {}): DeclaredTimelineButton => ({
	title: () => title, icon: 'ti ti-flask', allowed: () => true, order: undefined, state: () => 'done', open: () => {}, ...more,
});
const titles = () => pluginTimelineTabs.value.map(tab => tab.title);

describe('タイムラインの見出しに、プラグインが置くボタン', () => {
	test('管理者の順に並ぶ。決めていない物は、後ろに id の順。絵だけのタブで、押しても選択は変わらない（key が無く、onClick を持つ）', () => {
		declareTimelineButton('b-second', declared('second', { order: 1 }));
		declareTimelineButton('z-unordered', declared('z'));
		declareTimelineButton('a-unordered', declared('a'));
		declareTimelineButton('c-first', declared('first', { order: 0 }));

		expect(titles()).toStrictEqual(['first', 'second', 'a', 'z']);
		expect(pluginTimelineTabs.value.map(tab => [tab.key, tab.iconOnly, typeof tab.onClick])[0]).toStrictEqual([undefined, true, 'function']);

		for (const id of ['b-second', 'z-unordered', 'a-unordered', 'c-first']) stopTimelineButtons(id);
		expect(titles()).toStrictEqual([]);
	});

	test('許されていない人と、有効でないプラグインと、code が隠した物は、出さない。許可と状態は、後から変わっても付いてくる', () => {
		const allowed = ref(false);
		const state = ref<'done' | 'off'>('done');
		declareTimelineButton('gated', declared('gated', { allowed: () => allowed.value, state: () => state.value }));
		const handle = registerTimelineButton('gated', button('window'), scope);

		expect(titles()).toStrictEqual([]);
		allowed.value = true;
		expect(titles()).toStrictEqual(['gated']);
		handle.show(false);
		expect(titles()).toStrictEqual([]);
		handle.show(true);
		state.value = 'off';
		expect(titles()).toStrictEqual([]);
		stopTimelineButtons('gated');
	});

	test('code が中身を足さなかった宣言のボタンは外せる。足した後は外さない。止まったプラグインは、足し直せない', () => {
		declareTimelineButton('unused', declared('unused'));
		removeTimelineButton('unused');
		expect(titles()).toStrictEqual([]);

		declareTimelineButton('used', declared('used'));
		registerTimelineButton('used', button('window'), scope);
		removeTimelineButton('used');
		expect(titles()).toStrictEqual(['used']);

		stopTimelineButtons('used');
		declareTimelineButton('used', declared('used'));
		expect(titles()).toStrictEqual([]);
	});

	test('宣言の無いプラグインの code は、ボタンを足せない', () => {
		registerTimelineButton('undeclared', button('window'), scope).show(true);
		expect(titles()).toStrictEqual([]);
	});
});
