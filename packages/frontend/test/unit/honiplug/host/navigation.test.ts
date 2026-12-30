/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { arrangeNavigation, orderedNavigationKeys, putNavigationItem, removeNavigationItem } from '@/honiplug/host/navigation.js';
import type { NavigationPosition } from '@/honiplug/host/navigation.js';
import { navbarItemDef } from '@/navbar.js';

const core = ['notifications', 'games', 'about'];
const position = (pluginId: string, more: Partial<NavigationPosition> = {}): NavigationPosition => ({ pluginId, index: 0, ...more });
const arrange = (keys: string[], declared: Record<string, NavigationPosition>) => arrangeNavigation(keys, new Map(Object.entries(declared)));

describe('where the items of plugins go', () => {
	test('nothing decided by the admin: each before the item it asks for, in the order of the ids', () => {
		expect(arrange([...core, 'b', 'a'], { a: position('alpha', { before: 'games' }), b: position('beta', { before: 'games' }) }))
			.toEqual(['notifications', 'a', 'b', 'games', 'about']);
	});

	test('nothing decided: an item with no wish or an unknown one is last, and items without a declaration stay where they are', () => {
		expect(arrange([...core, 'undeclared', 'none', 'unknown', 'early'], { none: position('n'), unknown: position('u', { before: 'nope' }), early: position('e', { before: 'notifications' }) }))
			.toEqual(['early', 'notifications', 'games', 'about', 'undeclared', 'none', 'unknown']);
	});

	test('decided: the plugin items together, where the first one asks to be, in the order of the admin', () => {
		const declared = { a: position('alpha', { before: 'games', order: 1 }), b: position('beta', { before: 'about', order: 0 }) };
		expect(arrange([...core, 'a', 'b'], declared)).toEqual(['notifications', 'games', 'b', 'a', 'about']);
	});

	test('decided: a plugin put in later is at the end of the group', () => {
		const declared = { a: position('alpha', { before: 'about' }), b: position('beta', { before: 'games', order: 0 }), c: position('c', { order: 1 }) };
		expect(arrange([...core, 'a', 'b', 'c'], declared)).toEqual(['notifications', 'b', 'c', 'a', 'games', 'about']);
	});

	test('decided, and the first one has no place: the group is last', () => {
		const declared = { a: position('alpha', { before: 'games', order: 1 }), b: position('beta', { order: 0 }) };
		expect(arrange([...core, 'a', 'b'], declared)).toEqual([...core, 'b', 'a']);
	});
});

describe('an item of a plugin', () => {
	const key = 'honiplug:sample:/sample';

	test('put from the declaration is taken over by the code: one item, the same condition, the new title', () => {
		let allowed = false;
		putNavigationItem(key, { title: () => 'declared', to: '/sample' }, { allowed: () => allowed, position: position('sample', { before: 'games' }) });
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
