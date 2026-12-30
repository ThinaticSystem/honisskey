/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { declaredPageOf, translatePath } from '@/honiplug/page-path.js';

describe('the paths a plugin knows and the paths they are opened at', () => {
	const pages = [{ path: '/twin', replace: false, as: '/twin-b' }, { path: '/other', replace: false }];

	test('a declared path is read as the chosen one, with its query and fragment', () => {
		expect(translatePath(pages, '/twin')).toBe('/twin-b');
		expect(translatePath(pages, '/twin/')).toBe('/twin-b');
		expect(translatePath(pages, '/twin?x=1#y')).toBe('/twin-b?x=1#y');
		expect(translatePath(pages, '/twin#y')).toBe('/twin-b#y');
	});

	test('a path the plugin did not declare, or did not move, is left as it is', () => {
		expect(translatePath(pages, '/@alice')).toBe('/@alice');
		expect(translatePath(pages, '/other?x')).toBe('/other?x');
		expect(translatePath(pages, '/twin-b')).toBe('/twin-b');
		expect(translatePath(pages, '//example.com/twin')).toBe('//example.com/twin');
		expect(translatePath([{ path: '/twin', replace: false, as: '//example.com' }], '/twin')).toBe('/twin');
	});

	test('only a declared path finds a page', () => {
		expect(declaredPageOf(pages, '/twin')?.as).toBe('/twin-b');
		expect(declaredPageOf(pages, '/twin-b')).toBeNull();
		expect(declaredPageOf(pages, undefined)).toBeNull();
	});
});
