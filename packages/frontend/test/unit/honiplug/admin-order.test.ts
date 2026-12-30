/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import type { AdminPlugin } from '@/pages/admin/honiplug-plugins.state.js';
import { currentOrderOf, isOrderable, moved } from '@/pages/admin/honiplug-plugins.order.js';

const core = ['notifications', 'games', 'about'];

describe('the order the admin sees and changes', () => {
	const plugin = (name: string, before?: string, more: Partial<AdminPlugin> = {}): AdminPlugin => ({
		name,
		approval: { status: 'approved', changed: [] },
		client: { pages: [{ path: `/${name}`, navigation: before === undefined ? {} : { before } }], uses: [], coreApi: [], fileCount: 1, totalBytes: 1 },
		...more,
	} as AdminPlugin);

	test('lists approved plugins with a navigation item, in the order users see', () => {
		const listed = [
			plugin('zeta', 'games'),
			plugin('alpha'),
			plugin('pending', 'games', { approval: { status: 'none', changed: [] } }),
			{ ...plugin('bare'), client: { entry: 'client.js', files: [], pages: [{ path: '/bare' }], uses: [], coreApi: [], fileCount: 1, totalBytes: 1 } },
		];

		expect(listed.filter(isOrderable).map(x => x.name)).toEqual(['zeta', 'alpha']);
		expect(currentOrderOf(listed, core)).toEqual(['zeta', 'alpha']);
		expect(currentOrderOf([plugin('zeta', 'games', { placement: { order: 1 } }), plugin('alpha', undefined, { placement: { order: 0 } })], core)).toEqual(['alpha', 'zeta']);
	});

	test.each([
		['one up', 'b', -1, ['b', 'a', 'c']],
		['one down', 'b', 1, ['a', 'c', 'b']],
		['past the top', 'a', -1, ['a', 'b', 'c']],
		['past the bottom', 'c', 1, ['a', 'b', 'c']],
		['a name that is not there', 'x', 1, ['a', 'b', 'c']],
	] as const)('moves %s', (_, name, step, expected) => {
		expect(moved(['a', 'b', 'c'], name, step)).toEqual(expected);
	});
});
