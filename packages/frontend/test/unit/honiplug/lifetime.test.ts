/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test, vi } from 'vitest';

beforeEach(() => {
	// 終わったことは戻せないので、ケースごとに module を作り直す
	vi.resetModules();
});

const load = () => import('@/honiplug/lifetime.js');

describe('終わる時に戻すこと', () => {
	test('後から登録した物から呼ぶ。2 回目の同じ終わりでは呼ばない', async () => {
		const { atPluginEnd, endPlugin } = await load();
		const called: string[] = [];
		atPluginEnd('mine', end => called.push(`first:${end}`));
		atPluginEnd('mine', end => called.push(`second:${end}`));
		atPluginEnd('other', () => called.push('other'));

		endPlugin('mine', 'failed');
		endPlugin('mine', 'failed');

		expect(called).toStrictEqual(['second:failed', 'first:failed']);
	});

	test('1 つの例外で、ほかを止めない', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { atPluginEnd, endPlugin } = await load();
		const first = vi.fn();
		atPluginEnd('mine', first);
		atPluginEnd('mine', () => { throw new Error('broken'); });

		endPlugin('mine', 'disabled');

		expect(first).toHaveBeenCalledTimes(1);
		expect(error).toHaveBeenCalledTimes(1);
		error.mockRestore();
	});

	test('取り消した物は呼ばない。同じ関数を 2 回渡しても、別々に取り消せる', async () => {
		const { atPluginEnd, endPlugin } = await load();
		const undo = vi.fn();
		const cancel = atPluginEnd('mine', undo);
		atPluginEnd('mine', undo);

		cancel();
		endPlugin('mine', 'disabled');

		expect(undo).toHaveBeenCalledTimes(1);
	});

	test.each([
		['先に自分でやめる', 2, false],
		['終わる時にやめる', 0, true],
		['終わった後に、自分でもやめる', 1, true],
	])('untilPluginEnd の stop は 1 回だけ: %s', async (_, own, ends) => {
		const { untilPluginEnd, endPlugin } = await load();
		const stop = vi.fn();
		const cancel = untilPluginEnd('mine', stop);

		if (ends) endPlugin('mine', 'disabled');
		for (let i = 0; i < own; i++) cancel();
		endPlugin('mine', 'disabled');

		expect(stop).toHaveBeenCalledTimes(1);
	});

	test('終わった後の atPluginEnd は、後から呼ぶ。呼ぶ前に取り消したら呼ばない', async () => {
		const { atPluginEnd, endPlugin } = await load();
		const undo = vi.fn();
		const cancelled = vi.fn();
		endPlugin('mine', 'failed');

		atPluginEnd('mine', undo);
		atPluginEnd('mine', cancelled)();
		expect(undo).not.toHaveBeenCalled();
		await Promise.resolve();

		expect(undo.mock.calls).toStrictEqual([['failed']]);
		expect(cancelled).not.toHaveBeenCalled();
	});

	test.each([
		['failed の後の disabled は受ける', 'failed', 'disabled', true, ['mine']],
		['disabled の後の failed は受けない', 'disabled', 'failed', true, ['mine']],
		['failed だけなら、無効にはならない', 'failed', 'failed', false, []],
	] as const)('%s', async (_, first, second, stopped, told) => {
		const { endPlugin, isPluginStopped, hasPluginEnded, onPluginStopped } = await load();
		const heard: string[] = [];
		onPluginStopped(id => heard.push(id));

		endPlugin('mine', first);
		endPlugin('mine', second);

		expect([isPluginStopped('mine'), hasPluginEnded('mine')]).toStrictEqual([stopped, true]);
		expect(heard).toStrictEqual(told);
	});
});
