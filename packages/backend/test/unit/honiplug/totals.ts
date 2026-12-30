/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What all plugins of a server may take together

import * as assert from 'node:assert';
import { join } from 'node:path';
import { describe, test } from 'vitest';
import { BUDGET } from '@/core/honiplug/misc/budget.js';
import { totalsProblem, type Totals } from '@/core/honiplug/misc/measure.js';
import { pluginDirectories } from '../../resources/honiplug/host.js';
import { put, putServerOnly, write } from '../../resources/honiplug/package.js';

const directories = pluginDirectories();

describe('plugin totals: what all plugins of a server take together', () => {
	const loaded = (root: string) => Object.values(directories.load(root)).map(plugin => [plugin.id, plugin.error] as const);
	/** `[id, whether it loaded]` */
	const which = (root: string) => loaded(root).map(([id, error]) => [id, error == null]);

	test.each(['heldBytes', 'listBytes', 'bootBytes'] as const)('at %s it fits, one more does not and adds nothing', name => {
		const nothing: Totals = { heldBytes: 0, listBytes: 0, bootBytes: 0 };
		const used = { ...nothing };
		assert.strictEqual(totalsProblem(used, { ...nothing, [name]: BUDGET.all[name] }), null);

		const problem = totalsProblem(used, { ...nothing, [name]: 1 });

		assert.match(problem ?? '', new RegExp(`${BUDGET.all[name]} ${name}: this one needs 1 and 0 are left`));
		assert.deepStrictEqual(used, { ...nothing, [name]: BUDGET.all[name] });
	});

	test('files and words up to the total are kept, one byte more leaves out the later plugin', () => {
		const root = directories.make();
		// Four plugins of two files each fill it
		const half = Buffer.alloc(BUDGET.all.heldBytes / 8, 0x20);
		for (const id of ['d', 'c', 'b', 'a']) put(root, id, { 'client/index.js': half, 'client/more.js': half });
		put(root, 'f-after', {}, {}, {});
		putServerOnly(root, 'g-no-files');
		assert.deepStrictEqual(which(root), [['a', true], ['b', true], ['c', true], ['d', true], ['f-after', false], ['g-no-files', true]]);
		assert.match(loaded(root)[4][1]!, /^not loaded: the plugins of this server together may take \d+ heldBytes: this one needs \d+ and 0 are left$/);
		// A few bytes more in the first: now the last of the four does not fit, and what is small after it does
		write(join(root, 'a'), 'locale.en-US.json', '{}');
		assert.deepStrictEqual(which(root), [['a', true], ['b', true], ['c', true], ['d', false], ['f-after', true], ['g-no-files', true]]);
	});

	test('the words of locale files count as kept bytes', () => {
		const root = directories.make();
		const WORDS_BYTES = 100 * 1024;
		const half = Buffer.alloc(BUDGET.all.heldBytes / 8, 0x20);
		for (const id of ['a', 'b', 'c']) put(root, id, { 'client/index.js': half, 'client/more.js': half });
		put(root, 'd', { 'client/index.js': half, 'client/more.js': half.subarray(WORDS_BYTES) });
		put(root, 'e', { 'locale.en-US.json': JSON.stringify({ a: 'x'.repeat(WORDS_BYTES) }) });
		assert.deepStrictEqual(which(root).slice(3), [['d', true], ['e', false]]);
	});

	test('the words listed for admins have a total', () => {
		const root = directories.make();
		// 64 languages with a title of control characters: about 12 MB of JSON
		const title = '\u0001'.repeat(32_000);
		const many = Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`locale.aa-${String(i).padStart(2, '0')}.json`, JSON.stringify({ _manifest: { title } })]));
		put(root, 'a-loud', many);
		// About 1.5 MB each: two fit, the third does not
		const some = Object.fromEntries(Object.entries(many).slice(0, 8));
		for (const id of ['b', 'c', 'd']) put(root, id, some);
		assert.deepStrictEqual(which(root), [['a-loud', false], ['b', true], ['c', true], ['d', false]]);
		assert.match(loaded(root)[0][1]!, /listBytes/);
	});

	test('what every document says about screens has a total', () => {
		const root = directories.make();
		// `<` is written into HTML as six bytes: about 24 KB for each
		const pages = Array.from({ length: 32 }, (_, i) => ({ path: `/${String(i).padStart(3, '<')}${'<'.repeat(120)}` }));
		for (let i = 10; i < 22; i++) put(root, `p${i}`, {}, {}, { pages });
		const found = loaded(root);
		const left = found.filter(([, error]) => error != null);
		assert.ok(left.length > 0 && left.length < 5, `${left.length}`);
		assert.deepStrictEqual(left.map(([id]) => id), found.slice(-left.length).map(([id]) => id));
		assert.match(left[0][1]!, /bootBytes/);
	});
});
