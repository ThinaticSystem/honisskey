/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import type { AdminPlugin } from '@/pages/admin/honiplug-plugins.state.js';
import { arrangeNavigation, orderedNavigationKeys, putNavigationItem, removeNavigationItem } from '@/honiplug-navigation.js';
import type { NavigationPlace } from '@/honiplug-navigation.js';
import { currentOrderOf, isOrderable, moved } from '@/pages/admin/honiplug-plugins.order.js';
import { navbarItemDef } from '@/navbar.js';

const core = ['notifications', 'games', 'about'];
const place = (pluginId: string, more: Partial<NavigationPlace> = {}): NavigationPlace => ({ pluginId, index: 0, ...more });
const arrange = (keys: string[], declared: Record<string, NavigationPlace>) => arrangeNavigation(keys, new Map(Object.entries(declared)));

describe('where the items of plugins go', () => {
	test('nothing decided by the admin: each before the item it asks for, in the order of the ids', () => {
		expect(arrange([...core, 'b', 'a'], { a: place('alpha', { before: 'games' }), b: place('beta', { before: 'games' }) }))
			.toEqual(['notifications', 'a', 'b', 'games', 'about']);
	});

	test('nothing decided: an item with no wish or an unknown one is last, and items without a declaration stay where they are', () => {
		expect(arrange([...core, 'undeclared', 'none', 'unknown', 'early'], { none: place('n'), unknown: place('u', { before: 'nope' }), early: place('e', { before: 'notifications' }) }))
			.toEqual(['early', 'notifications', 'games', 'about', 'undeclared', 'none', 'unknown']);
	});

	test('decided: the plugin items together, where the first one asks to be, in the order of the admin', () => {
		const declared = { a: place('alpha', { before: 'games', order: 1 }), b: place('beta', { before: 'about', order: 0 }) };
		expect(arrange([...core, 'a', 'b'], declared)).toEqual(['notifications', 'games', 'b', 'a', 'about']);
	});

	test('decided: a plugin put in later is at the end of the group', () => {
		const declared = { a: place('alpha', { before: 'about' }), b: place('beta', { before: 'games', order: 0 }), c: place('c', { order: 1 }) };
		expect(arrange([...core, 'a', 'b', 'c'], declared)).toEqual(['notifications', 'b', 'c', 'a', 'games', 'about']);
	});

	test('decided, and the first one has no place: the group is last', () => {
		const declared = { a: place('alpha', { before: 'games', order: 1 }), b: place('beta', { order: 0 }) };
		expect(arrange([...core, 'a', 'b'], declared)).toEqual([...core, 'b', 'a']);
	});
});

describe('an item of a plugin', () => {
	const key = 'honiplug:sample:/sample';

	test('put from the declaration is taken over by the code: one item, the same condition, the new title', () => {
		let allowed = false;
		putNavigationItem(key, { title: () => 'declared', to: '/sample' }, { allowed: () => allowed, place: place('sample', { before: 'games' }) });
		const declared = navbarItemDef[key];
		const handle = putNavigationItem(key, { title: () => 'from code', icon: 'ti ti-clock', to: '/other' });

		expect(Object.keys(navbarItemDef).filter(x => x === key)).toHaveLength(1);
		expect(navbarItemDef[key]).not.toBe(declared);
		expect([navbarItemDef[key].title, navbarItemDef[key].to, navbarItemDef[key].icon]).toEqual(['from code', '/other', 'ti ti-clock']);
		expect(orderedNavigationKeys(Object.keys(navbarItemDef)).indexOf(key)).toBe(Object.keys(navbarItemDef).indexOf('games'));

		// signed out in the unit tests: never shown, whatever the plugin says
		allowed = true;
		handle.show(true);
		expect(navbarItemDef[key].show).toBeFalsy();

		removeNavigationItem(key);
		expect(navbarItemDef[key]).toBeUndefined();
	});
});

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
			{ ...plugin('bare'), client: { pages: [{ path: '/bare' }], uses: [], coreApi: [], fileCount: 1, totalBytes: 1 } },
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
