/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { expect, test, vi } from 'vitest';
import { client } from './fakes.js';

vi.mock('@/instance.js', () => ({
	instance: { honiPlugClients: [client('mine', { client: { pages: [{ path: '/mine' }, { path: '/mine/list' }, { path: '/about' }] } })] },
}));

test('a page of a plugin and what is below it are shown without loading the client again, and none is in the place of one of core', async () => {
	const { mainRouter } = await import('@/router.js');
	const routeOf = (path: string) => mainRouter.resolve(path)?.route.path;

	expect(routeOf('/mine')).toBe('/mine/:rest(*)?');
	expect(routeOf('/mine/of/ai?sort=new')).toBe('/mine/:rest(*)?');
	expect(routeOf('/about')).toBe('/about');
	// The server is asked for these
	expect(routeOf('/mines')).toBe('/:(*)');
});
