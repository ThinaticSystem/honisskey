/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as assert from 'node:assert';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'vitest';
import { readPlugin } from '@/core/honiplug/plugin.js';

describe('readPlugin', () => {
	let root: string;

	beforeEach(() => {
		root = fs.mkdtempSync(join(tmpdir(), 'honiplug-'));
	});

	afterEach(() => {
		fs.rmSync(root, { recursive: true });
	});

	const write = (name: string, content: string) => {
		fs.mkdirSync(join(root, 'a', name, '..'), { recursive: true });
		fs.writeFileSync(join(root, 'a', name), content);
	};

	const read = (manifest: Record<string, unknown> = {}) => {
		write('client/index.js', 'index');
		write('manifest.json', JSON.stringify({ apiVersion: 1, id: 'a', version: '1', client: { entry: 'client/index.js' }, ...manifest }));
		return readPlugin(root, 'a');
	};

	test('ダイジェストは、配る物が 1 つでも変わると変わり、ほかのファイルでは変わらない', () => {
		const digests = [read().digest];
		for (const name of ['client/other.js', 'locale.ja-JP.json']) {
			write(name, '{}');
			digests.push(read().digest);
		}
		write('client/other.js', '{ }');
		digests.push(read().digest, read({ version: '2' }).digest);
		assert.strictEqual(new Set(digests).size, digests.length);

		write('README.md', 'x');
		assert.strictEqual(read({ version: '2' }).digest, digests.at(-1));
	});

	test('リンクは読まない', () => {
		write('../secret/default.js', 'secret');
		read();
		fs.symlinkSync(join(root, 'secret/default.js'), join(root, 'a/client/link.js'));
		fs.symlinkSync(join(root, 'secret'), join(root, 'a/client/directory'));
		assert.deepStrictEqual([...read().files.keys()], ['client/index.js', 'manifest.json']);
	});

	const withEndpoint = (name: string, rest = {}) => ({ server: { component: 'a.wasm', endpoints: { [name]: { params: { type: 'object' }, ...rest } } } });
	test.each([
		['知らない項目', { other: 1 }],
		['ディレクトリの名前と違う id', { id: 'b' }],
		['マークアップの入った経路', { client: { entry: 'client/index.js', pages: [{ path: '/a/<b>' }] } }],
		['ほかのプラグインの経路', { client: { entry: 'client/index.js', pages: [{ path: '/ab' }] } }],
		['無いファイル', { client: { entry: 'client/none.js' } }],
		['client/ の外のファイル', { client: { entry: 'client/../manifest.js' } }],
		['ほかの所の API', withEndpoint('notes/create')],
		['誰でも呼べる管理の API', withEndpoint('admin/a/run')],
		['API に無い断り方', withEndpoint('a/run', { unavailableError: 'OFF' })],
		['設定の型の誤り', { config: { properties: { x: { type: 'none' } } } }],
		['サーバー側の無い API', { endpoints: { 'a/run': { params: { type: 'object' } } } }],
	])('読めない: %s', (_, manifest) => {
		write('a.wasm', '');
		assert.throws(() => read(manifest));
	});
});
