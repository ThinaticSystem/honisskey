/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What a manifest offers where two plugins would take the same place. What an admin's choice of it does is in
// client-meta.ts

import * as assert from 'node:assert';
import { describe, test } from 'vitest';
import type { PluginManifest } from '@/core/honiplug/manifest/manifest.js';
import { effectivePlacement, longestPlacement, placementProblem, type PluginPlacement } from '@/core/honiplug/manifest/placement.js';
import { put } from '../../resources/honiplug/package.js';
import { pluginDirectories } from '../../resources/honiplug/host.js';

const directories = pluginDirectories();

const NAMES = { one: 'One', two: 'Two' };

/** A plugin with only a screen. `words` is `_manifest.names` of each locale file */
function offer(root: string, id: string, client: Record<string, unknown>, words: Record<string, unknown> = { 'ja-JP': NAMES }): void {
	const locales = Object.entries(words).map(([language, names]) => [`locale.${language}.json`, JSON.stringify({ _manifest: { names } })]);
	put(root, id, Object.fromEntries(locales), {}, client);
}

const load = (root: string) => directories.load(root, { clientCode: '1' });

const loaded = (client: Record<string, unknown>, words?: Record<string, unknown>): PluginManifest => {
	const root = directories.make();
	offer(root, 'p', client, words);
	const plugin = load(root).p;
	assert.strictEqual(plugin.error, null);
	return plugin.manifest!;
};

const OFFER = {
	pages: [{ path: '/p', alternatives: ['/p2', '/p3'], titles: ['one', 'two'] }],
	widgets: [{ name: 'clock', titles: ['one', 'two'] }, { name: 'plain' }],
};

describe('plugin manifest: what it offers to choose from', () => {
	const many = (count: number) => Array.from({ length: count }, (_, i) => `/x${i}`);

	test.each([
		['an alternative that is another site', { pages: [{ path: '/a', alternatives: ['//b'] }] }, /"\/\/b" starts with "\/\/"/],
		['an alternative that ends with a slash', { pages: [{ path: '/a', alternatives: ['/b/'] }] }, /ends with "\/"/],
		['an alternative that is the path', { pages: [{ path: '/a', alternatives: ['/a'] }] }, /"\/a" is listed twice/],
		['an alternative that is another page', { pages: [{ path: '/a', alternatives: ['/b'] }, { path: '/b' }] }, /"\/b" is listed twice/],
		['too many alternatives', { pages: [{ path: '/a', alternatives: many(5) }] }, /alternatives must NOT have more than 4 items/],
		['no title in the list', { pages: [{ path: '/a', titles: [] }] }, /titles must NOT have fewer than 1 items/],
		['too many titles', { widgets: [{ name: 'w', titles: ['a', 'b', 'c', 'd', 'e'] }] }, /titles must NOT have more than 4 items/],
		['a title without words', { pages: [{ path: '/a', titles: ['one', 'three'] }] }, /"three" is not in _manifest\.names of locale\.ja-JP\.json/],
		['a title of the prototype', { widgets: [{ name: 'w', titles: ['constructor'] }] }, /"constructor" is not in _manifest\.names/],
		['a widget name a client cannot take', { widgets: [{ name: 'a b' }] }, /name must match pattern/],
		['a widget twice', { widgets: [{ name: 'w' }, { name: 'w' }] }, /client\.widgets: "w" is declared twice/],
		['too many widgets', { widgets: Array.from({ length: 17 }, (_, i) => ({ name: `w${i}` })) }, /widgets must NOT have more than 16 items/],
		['an unknown field of a widget', { widgets: [{ name: 'w', icon: 'x' }] }, /must NOT have additional properties/],
	])('%s is not loaded and says why', (_, client, reason) => {
		const root = directories.make();
		offer(root, 'bad', client);
		assert.match(load(root).bad.error ?? 'loaded', reason);
	});

	test('the words are needed in the language the others fall back to', () => {
		const client = { widgets: [{ name: 'w', titles: ['one'] }] };
		const root = directories.make();
		offer(root, 'english', client, { 'en-US': NAMES });
		offer(root, 'half', client, { 'ja-JP': {}, 'en-US': NAMES });
		const plugins = load(root);
		assert.strictEqual(plugins.english.error, null);
		assert.match(plugins.half.error ?? 'loaded', /locale\.ja-JP\.json/);
	});

	test.each<PluginPlacement>([
		{ pages: { '/p': '/p3' }, titles: { 'page:/p': 'two', 'widget:clock': 'one' } },
		{},
	])('a choice that is offered: %j', placement => {
		assert.strictEqual(placementProblem(loaded(OFFER), placement), null);
	});

	test.each<PluginPlacement>([
		{ pages: { '/p': '/p4' } }, { pages: { '/p2': '/p' } }, { pages: { constructor: '/p' } },
		{ titles: { 'page:/p': 'three' } }, { titles: { 'widget:plain': 'one' } }, { titles: { clock: 'one' } },
	])('a choice that is not offered: %j', placement => {
		assert.notStrictEqual(placementProblem(loaded(OFFER), placement), null);
	});

	test('of what is stored only what is offered counts', () => {
		const manifest = loaded(OFFER);
		assert.deepStrictEqual(effectivePlacement(manifest, { pages: { '/p': '/p2', '/gone': '/p3' }, titles: { 'widget:clock': 'gone' }, order: 1 }), { pages: { '/p': '/p2' } });
	});

	test.each([
		[undefined],
		[null],
		['x'],
		[[]],
		[{ pages: 'x', titles: [1] }],
		[{ pages: { '/p': 1 } }],
	])('of a stored value of another shape nothing counts: %j', stored => {
		assert.deepStrictEqual(effectivePlacement(loaded(OFFER), stored), {});
	});

	test('the budget of documents is counted with the longest of the choices', () => {
		const manifest = loaded({ pages: [{ path: '/a', alternatives: ['/a-much-longer'], titles: ['one'] }] });
		assert.deepStrictEqual(longestPlacement(manifest), { pages: { '/a': '/a-much-longer' }, titles: { 'page:/a': 'one' } });
	});
});
