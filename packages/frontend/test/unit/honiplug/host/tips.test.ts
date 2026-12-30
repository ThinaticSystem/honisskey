/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { nextTick } from 'vue';
import { createTips } from '@/honiplug/host/tips.js';
import { store } from '@/store.js';
import { closeTip, hideAllTips, resetAllTips } from '@/tips.js';

describe('tips of a plugin', () => {
	afterEach(() => {
		resetAllTips();
	});

	test('are stored under the id of the plugin', () => {
		const tips = createTips('mogomogo');
		tips.close('home');

		expect(tips.isClosed('home')).toBe(true);
		expect(createTips('other').isClosed('home')).toBe(false);
		expect(store.r.tips.value['honiplug:mogomogo:home']).toBe(true);
	});

	test('follow hiding and showing all tips', () => {
		const tips = createTips('mogomogo');
		hideAllTips();
		expect(tips.isClosed('never-seen')).toBe(true);
		closeTip('deck');
		expect(tips.isClosed('never-seen')).toBe(true);

		resetAllTips();
		expect(tips.isClosed('never-seen')).toBe(false);
	});

	test('tell the watcher until it stops watching', async () => {
		const changed = vi.fn();
		const tips = createTips('mogomogo');
		const stop = tips.watch(changed);

		tips.closeAll();
		await nextTick();
		expect(changed).toHaveBeenCalledTimes(1);

		stop();
		resetAllTips();
		await nextTick();
		expect(changed).toHaveBeenCalledTimes(1);
	});
});
