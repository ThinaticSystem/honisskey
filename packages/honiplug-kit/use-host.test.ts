/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { expect, test } from 'vitest';
import { perHost, useHost, withHost } from './use-host.js';
import type { Host } from './plugin.js';

const hostOf = (id: string) => ({ id }) as Host;

test('each plugin gets its own host, also when one is started within another', () => {
	const [a, b] = [hostOf('a'), hostOf('b')];
	expect(withHost(a, () => [useHost().id, withHost(b, () => useHost().id), useHost().id])).toEqual(['a', 'b', 'a']);
});

test('after the start there is none, also when the start failed', () => {
	expect(() => withHost(hostOf('a'), () => { throw new Error('failed'); })).toThrow('failed');
	expect(() => useHost()).toThrow('after the start');
});

test('what is made for a host is made once, and again for the next start', () => {
	let made = 0;
	const useCounter = perHost(({ id }) => `${id}${++made}`);
	const first = hostOf('a');
	expect([withHost(first, useCounter), withHost(first, useCounter), withHost(hostOf('a'), useCounter)]).toEqual(['a1', 'a1', 'a2']);
});
