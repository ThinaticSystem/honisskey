/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { render } from '@testing-library/vue';
import { defineComponent, nextTick, ref } from 'vue';
import type { Component } from 'vue';
import type { HoniPlugScope } from '@/honiplug/scope.js';
import { declareTimelineButton, pluginTimelineTabs, registerTimelineButton, removeTimelineButton } from '@/honiplug/host/timeline-button.js';
import type { DeclaredTimelineButton } from '@/honiplug/host/timeline-button.js';

const popups = vi.hoisted(() => [] as { component: unknown; props: Record<string, unknown> }[]);
vi.mock('@/os.js', () => ({ popup: (component: unknown, props: Record<string, unknown>) => { popups.push({ component, props }); return { dispose: () => {} }; } }));
vi.mock('@/router.js', () => ({ mainRouter: { useListener: () => {} } }));
const closeModal = vi.hoisted(() => vi.fn());
// 窓の枠は、中身を描いて、閉じる合図を数えるだけの物に替える
vi.mock('@/components/MkModal.vue', () => ({ default: defineComponent({ setup: (_, { slots, expose }) => { expose({ close: closeModal }); return () => slots.default?.({ type: 'popup' }); } }) }));

const scope = { own: () => {}, release: () => {} } as unknown as HoniPlugScope;
const button = (title: string) => ({ title, mount: () => () => {} });
const declared = (title: string, more: Partial<DeclaredTimelineButton> = {}): DeclaredTimelineButton => ({
	title: () => title, icon: 'ti ti-flask', allowed: () => true, order: undefined, state: () => 'done', open: () => {}, ...more,
});
const titles = () => pluginTimelineTabs.value.map(tab => tab.title);
/** 1 つだけ出ているボタンを押して、開いた窓を描く */
const openWindow = () => {
	void pluginTimelineTabs.value[0].onClick?.({ currentTarget: window.document.body } as unknown as PointerEvent);
	const opened = popups.at(-1)!;
	return render(opened.component as Component, { props: opened.props });
};

describe('タイムラインの見出しに、プラグインが置くボタン', () => {
	test('管理者の順に並ぶ。決めていない物は、後ろに id の順。絵だけのタブで、押しても選択は変わらない（key が無く、onClick を持つ）', () => {
		declareTimelineButton('b-second', declared('second', { order: 1 }));
		declareTimelineButton('z-unordered', declared('z'));
		declareTimelineButton('a-unordered', declared('a'));
		declareTimelineButton('c-first', declared('first', { order: 0 }));

		expect(titles()).toStrictEqual(['first', 'second', 'a', 'z']);
		expect(pluginTimelineTabs.value.map(tab => [tab.key, tab.iconOnly, typeof tab.onClick])[0]).toStrictEqual([undefined, true, 'function']);

		for (const id of ['b-second', 'z-unordered', 'a-unordered', 'c-first']) removeTimelineButton(id);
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

		handle.remove();
		removeTimelineButton('gated');
	});

	test('code が中身を足さなかった宣言のボタンは外せる。足した後は、中身を外すまで外さない', () => {
		declareTimelineButton('unused', declared('unused'));
		removeTimelineButton('unused');
		expect(titles()).toStrictEqual([]);

		declareTimelineButton('used', declared('used'));
		const handle = registerTimelineButton('used', button('window'), scope);
		removeTimelineButton('used');
		expect(titles()).toStrictEqual(['used']);

		handle.remove();
		removeTimelineButton('used');
		expect(titles()).toStrictEqual([]);
	});

	test('窓の題と中身の間は、中身の先頭のアバターの飾り（絵の大きさの半分まで上へ出る）が収まるだけ空ける', () => {
		declareTimelineButton('decorated', declared('decorated'));
		const handle = registerTimelineButton('decorated', button('window title'), scope);
		const rendered = openWindow();

		const title = rendered.getByRole('heading', { name: 'window title' });
		const body = title.nextElementSibling as HTMLElement;
		// 題の下の余白（8px）と合わせて、64px のアイコンの半分
		expect(Number.parseFloat(body.style.paddingTop)).toBeGreaterThanOrEqual(24);

		rendered.unmount();
		handle.remove();
		removeTimelineButton('decorated');
	});

	test('閉じる動きの間に開き直しても、前の窓の片付けは、次の窓へ移った中身を外さない', async () => {
		declareTimelineButton('reopened', declared('reopened'));
		const mount = (container: Element) => { container.textContent = 'content'; return () => {}; };
		const handle = registerTimelineButton('reopened', { title: 'window title', mount }, scope);

		const closing = openWindow();
		await nextTick();
		const reopened = openWindow();
		await nextTick();
		expect(reopened.container.textContent).toContain('content');

		closing.unmount();
		expect(reopened.container.textContent).toContain('content');

		reopened.unmount();
		handle.remove();
		removeTimelineButton('reopened');
	});

	test('開いている間にボタンが消えたら（許可が無くなった、プラグインが隠した）、窓も閉じる', async () => {
		const allowed = ref(true);
		declareTimelineButton('withdrawn', declared('withdrawn', { allowed: () => allowed.value }));
		const handle = registerTimelineButton('withdrawn', button('window title'), scope);
		const rendered = openWindow();
		await nextTick();
		closeModal.mockClear();

		allowed.value = false;
		await nextTick();
		expect(closeModal).toHaveBeenCalledTimes(1);

		allowed.value = true;
		await nextTick();
		handle.show(false);
		await nextTick();
		expect(closeModal).toHaveBeenCalledTimes(2);

		rendered.unmount();
		handle.remove();
		removeTimelineButton('withdrawn');
	});

	test('宣言の無いプラグインの code は、ボタンを足せない', () => {
		registerTimelineButton('undeclared', button('window'), scope).show(true);
		expect(titles()).toStrictEqual([]);
	});
});
