/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What browsers get of an approved plugin below `/plugin-assets`: its files and its words

import * as assert from 'node:assert';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, test, vi } from 'vitest';
import { pluginFiles } from '@/core/honiplug/manifest/files.js';
import { BUDGET } from '@/core/honiplug/misc/budget.js';
import { keptUpTo, languageChain } from '@/server/HoniPlugAssetServerService.js';
import { assetServers } from '../../resources/honiplug/asset-server.js';
import { pluginDirectories } from '../../resources/honiplug/host.js';
import { put, write, type Files } from '../../resources/honiplug/package.js';

const directories = pluginDirectories();
const host = assetServers(directories);

const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

const WORDS: Files = {
	'locale.ja-JP.json': JSON.stringify({ _manifest: { title: '題' }, a: 'ja a', b: 'ja b', nest: { c: 'ja c', d: 'ja d' } }),
	'locale.en-US.json': JSON.stringify({ _manifest: { title: 'Title' }, b: 'en b', nest: { c: 'en c' } }),
};

/** One plugin `sample` with a file of every kind and its words */
async function sample(options: { closed?: boolean } = {}) {
	const root = directories.make();
	put(root, 'sample', {
		...WORDS,
		'client/data.json': '{"a":1}',
		'client/pic.svg': '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
		'client/pic.png': Buffer.from([0x89, 0x50, 0x4e, 0x47]),
		'client/pic.webp': 'RIFF',
		'client/font.woff2': 'wOF2',
		'client/code.wasm': Buffer.from([0, 0x61, 0x73, 0x6d]),
	});

	write(join(root, 'sample'), 'README.md', '# not served');
	write(join(root, 'sample'), 'secret.js', '// not below client/');

	return { root, ...await host(root, options) };
}

describe('plugin assets: when a file is sent', () => {
	test('not approved: nothing', async () => {
		const server = await sample();
		assert.strictEqual(await server.status('sample', 'client/index.js'), 404);
		assert.strictEqual(await server.status('sample', 'locale/en-US.json'), 404);
		assert.strictEqual((await server.raw(server.url('sample', 'client/index.js'), 'HEAD')).status, 404);
	});

	test('approved and turned on: the bytes whose hash is listed', async () => {
		const server = await sample();
		server.set('sample');
		const listed = pluginFiles(server.manifestOf('sample')).client;
		assert.strictEqual(listed.length, 7);
		for (const file of listed) {
			const res = await server.get('sample', file.name);
			assert.strictEqual(res.status, 200, file.name);
			assert.strictEqual(sha256(res.body), file.sha256, file.name);
		}
		assert.strictEqual(await server.status('sample', 'locale/en-US.json'), 200);
	});

	test('turned off: no code, but still the words', async () => {
		const server = await sample();
		server.set('sample', { enabled: false });
		assert.strictEqual(await server.status('sample', 'client/index.js'), 404);
		assert.strictEqual(await server.status('sample', 'locale/en-US.json'), 200);
	});

	describe.each(['client/index.js', 'locale/en-US.json'])('%s', name => {
		test('another digest in the URL: nothing', async () => {
			const server = await sample();
			server.set('sample');
			assert.strictEqual((await server.get('sample', name, sha256('other'))).status, 404);
		});

		test('approved with another digest (changed since): nothing', async () => {
			const server = await sample();
			server.set('sample', { approvedDigest: sha256('what was there before') });
			assert.strictEqual(await server.status('sample', name), 404);
		});
	});

	test('revoked and approved again: at once, at the same URL', async () => {
		const server = await sample();
		server.set('sample');
		const answers = async () => [await server.status('sample', 'client/index.js'), await server.status('sample', 'locale/ja-JP.json')];
		assert.deepStrictEqual(await answers(), [200, 200]);
		server.rows.delete('sample');
		assert.deepStrictEqual(await answers(), [404, 404]);
		server.set('sample', { revocations: 1 });
		assert.deepStrictEqual(await answers(), [200, 200]);
	});

	test('a server that does not allow screen code: no code, but still the words', async () => {
		const server = await sample({ closed: true });
		server.set('sample');
		for (const file of pluginFiles(server.manifestOf('sample')).client) assert.strictEqual(await server.status('sample', file.name), 404, file.name);
		assert.strictEqual(await server.status('sample', 'locale/en-US.json'), 200);
	});

	test('a state that cannot be read: 404 without a reason', async () => {
		const server = await sample();
		server.set('sample');
		server.database.broken = true;
		const res = await server.get('sample', 'client/index.js');
		assert.deepStrictEqual([res.status, res.body.length], [404, 0]);
	});
});

describe('plugin assets: the bytes are those that were read at the start', () => {
	const original = 'export const version = 1;\n';
	const changes: [string, (dir: string, other: string) => void][] = [
		['overwritten', dir => fs.writeFileSync(join(dir, 'client/index.js'), 'export const version = 2;\n')],
		['overwritten through a hard link', (_, other) => fs.writeFileSync(other, 'export const version = 3;\n')],
		['in a directory that was swapped', dir => {
			fs.renameSync(join(dir, 'client'), join(dir, 'client-before'));
			write(dir, 'client/index.js', 'export const version = 4;\n');
		}],
	];

	test.each(changes)('a file %s after the start', async (_, change) => {
		const root = directories.make();
		const dir = put(root, 'kept', { 'client/index.js': original });
		const other = join(root, '..', 'other-name.js');
		fs.linkSync(join(dir, 'client/index.js'), other);

		const server = await host(root);
		server.set('kept');
		change(dir, other);

		const res = await server.get('kept', 'client/index.js');
		assert.strictEqual(res.body.toString(), original);
		assert.strictEqual(sha256(res.body), pluginFiles(server.manifestOf('kept')).client[0].sha256);
	});

	test('words overwritten after the start', async () => {
		const server = await sample();
		server.set('sample');
		write(join(server.root, 'sample'), 'locale.en-US.json', JSON.stringify({ b: 'not approved' }));
		assert.strictEqual(JSON.parse((await server.get('sample', 'locale/en-US.json')).body.toString()).b, 'en b');
	});

	test('one character changed and a restart: neither the old nor the new digest is served', async () => {
		const root = directories.make();
		const dir = put(root, 'kept', { ...WORDS, 'client/index.js': original });
		const first = await host(root);
		const approved = first.digestOf('kept');

		write(dir, 'client/index.js', original.replace('1', '9'));
		const second = await host(root);
		assert.notStrictEqual(second.digestOf('kept'), approved);
		second.set('kept', { approvedDigest: approved });

		for (const digest of [approved, second.digestOf('kept')]) {
			for (const name of ['client/index.js', 'locale/en-US.json']) assert.strictEqual((await second.get('kept', name, digest)).status, 404, `${digest} ${name}`);
		}
	});
});

describe('plugin assets: names', () => {
	let server: Awaited<ReturnType<typeof sample>>;

	beforeAll(async () => {
		server = await sample();
		server.set('sample');
	});

	const NOT_SENT: [why: string, names: string[]][] = [
		['another letter case', ['client/Index.js', 'client/INDEX.JS', 'CLIENT/index.js', 'Client/index.js', 'locale/en-us.json', 'locale/EN-US.json', 'Locale/en-US.json']],
		['`//`, `.` and `..`, which are not followed', ['client//index.js', '/client/index.js', 'client/./index.js', './client/index.js', 'client/../client/index.js', 'x/../client/index.js', 'client/../secret.js', 'client/../../sample/client/index.js', 'locale/../locale/en-US.json']],
		['percent-encoded forms, which are not decoded', ['client/%69ndex.js', 'client%2Findex.js', '%63lient/index.js', 'client/%2e%2e/client/index.js', 'client/index%2ejs', 'locale/en%2DUS.json', 'client/index.js%00', 'client/index.js%20']],
		['a slash at the end', ['client/index.js/', 'client/', 'client', 'locale/en-US.json/', 'locale/', '']],
		['a query', ['client/index.js?x=1', 'client/index.js?', 'locale/en-US.json?x=1']],
		['manifest, component, README and what is outside client/', [
			'manifest.json', 'README.md', 'secret.js', 'locale.en-US.json', 'locale.ja-JP.json', 'client/README.md', 'client/manifest.json', 'plugin.component.wasm', 'client/../manifest.json', 'client/../README.md',
		]],
	];

	test.each(NOT_SENT.flatMap(([why, names]) => names.map(name => [why, name])))('%s: "%s" is not sent', async (_, name) => {
		const res = await server.get('sample', name);

		assert.deepStrictEqual([res.status, res.body.length, res.headers['cache-control']], [404, 0, 'no-store']);
	});

	test.each<[string, (digest: string) => string]>([
		['the prefix alone', () => '/plugin-assets'],
		['the prefix and a slash', () => '/plugin-assets/'],
		['no digest', () => '/plugin-assets/sample'],
		['no file', digest => `/plugin-assets/sample/${digest}`],
		['no file after a slash', digest => `/plugin-assets/sample/${digest}/`],
		['the id in capitals', digest => `/plugin-assets/Sample/${digest}/client/index.js`],
		['the digest in capitals', digest => `/plugin-assets/sample/${digest.toUpperCase()}/client/index.js`],
		['two slashes before the id', digest => `/plugin-assets//sample/${digest}/client/index.js`],
		['two slashes before the digest', digest => `/plugin-assets/sample//${digest}/client/index.js`],
		['another plugin', digest => `/plugin-assets/other/${digest}/client/index.js`],
		['a file without a digest', () => '/plugin-assets/sample/client/index.js'],
		['the prefix encoded', digest => `/plugin%2Dassets/sample/${digest}/client/index.js`],
	])('another shape of the URL, %s: 404 without a reason', async (_, pathOf) => {
		const res = await server.raw(pathOf(server.digestOf('sample')));

		assert.deepStrictEqual([res.status, res.body.length, res.headers['cache-control']], [404, 0, 'no-store']);
	});

	test('unusual names that are listed are sent, each its own content', async () => {
		const root = directories.make();
		const long = `client/${'a'.repeat(190)}.js`;
		const names = ['client/.hidden.js', 'client/.js', 'client/.../a.js', 'client/A.js', 'client/a.js', long];
		put(root, 'odd', { ...Object.fromEntries(names.map(name => [name, `// ${name}`])), 'locale.en-US.json': '{"a":"upper"}', 'locale.en-us.json': '{"a":"lower"}' });
		const odd = await host(root);
		odd.set('odd');
		const sent = await Promise.all(names.map(async name => (await odd.get('odd', name)).body.toString()));

		assert.deepStrictEqual(sent, names.map(name => `// ${name}`));
		assert.strictEqual((await odd.get('odd', 'locale/en-US.json')).body.toString(), '{"a":"upper"}');
		assert.strictEqual(await odd.status('odd', 'locale/en-us.json'), 404);
	});
});

describe('plugin assets: the response', () => {
	const types: [string, string][] = [
		['client/index.js', 'text/javascript; charset=utf-8'],
		['client/data.json', 'application/json; charset=utf-8'],
		['client/pic.svg', 'image/svg+xml'],
		['client/pic.png', 'image/png'],
		['client/pic.webp', 'image/webp'],
		['client/font.woff2', 'font/woff2'],
		['client/code.wasm', 'application/wasm'],
		['locale/en-US.json', 'application/json; charset=utf-8'],
	];

	let server: Awaited<ReturnType<typeof sample>>;

	beforeAll(async () => {
		server = await sample();
		server.set('sample');
	});

	test.each(types)('%s is sent as %s, which the browser does not guess, and is kept by the browser only', async (name, type) => {
		const { headers } = await server.get('sample', name);

		assert.strictEqual(headers['content-type'], type);
		assert.strictEqual(headers['x-content-type-options'], 'nosniff');
		assert.strictEqual(headers['cache-control'], 'private, max-age=31536000, immutable');
	});

	// Everything but a module is sandboxed when it is opened by itself. A module that is kept cannot answer the
	// registration of a service worker
	describe.each(['GET', 'HEAD'])('%s', method => {
		test('a module is told apart by `Service-Worker`', async () => {
			const { headers } = await server.raw(server.url('sample', 'client/index.js'), method);
			assert.deepStrictEqual([headers['content-security-policy'], headers.vary], [undefined, 'Service-Worker']);
		});

		test.each(types.map(([name]) => name).filter(name => !name.endsWith('.js')))('%s is sandboxed', async name => {
			const { headers } = await server.raw(server.url('sample', name), method);
			assert.deepStrictEqual([headers['content-security-policy'], headers.vary], ['default-src \'none\'; sandbox', undefined]);
		});

		test.each<[string, Record<string, string>]>([
			['client/none.js', {}],
			['client/index.js', { 'service-worker': 'script' }],
		])('a 404 for %s says nothing of it', async (name, sent) => {
			const { status, headers } = await server.raw(server.url('sample', name), method, sent);
			assert.deepStrictEqual([status, headers.vary, headers['x-content-type-options']], [404, undefined, 'nosniff']);
		});
	});

	test('HEAD has the head of GET', async () => {
		const whole = await server.get('sample', 'client/index.js');
		const head = await server.raw(server.url('sample', 'client/index.js'), 'HEAD');
		assert.deepStrictEqual([head.status, head.body.length, head.headers['content-length']], [200, 0, String(whole.body.length)]);
		assert.strictEqual(head.headers['content-type'], whole.headers['content-type']);
		assert.strictEqual(whole.headers.etag, undefined);
	});

	test.each<Record<string, string>>([
		{ range: 'bytes=0-3' },
		{ range: 'bytes=999999-' },
		{ 'if-none-match': '*' },
		{ 'if-modified-since': new Date(0).toUTCString() },
	])('the whole file is sent whatever is asked with %j', async headers => {
		const whole = await server.get('sample', 'client/index.js');

		const res = await server.raw(server.url('sample', 'client/index.js'), 'GET', headers);

		assert.deepStrictEqual([res.status, res.body.toString()], [200, whole.body.toString()]);
	});

	test.each(['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])('%s gets nothing', async method => {
		const res = await server.raw(server.url('sample', 'client/index.js'), method, { 'content-type': 'application/x-anything' });
		assert.deepStrictEqual([res.status, res.body.length], [404, 0]);
	});
});

describe('plugin assets: a service worker', () => {
	const NAMES = ['client/index.js', 'client/data.json', 'locale/en-US.json'];

	/** `headers` on every kind of file, with GET and HEAD */
	async function answers(headers: Record<string, string>) {
		const server = await sample();
		server.set('sample');
		const found = [];
		for (const name of NAMES) {
			for (const method of ['GET', 'HEAD']) found.push(await server.raw(server.url('sample', name), method, headers));
		}
		return found;
	}

	test.each<[string, Record<string, string>]>([
		['Service-Worker: script', { 'service-worker': 'script' }],
		['Service-Worker with any other value', { 'service-worker': 'something' }],
		['an empty Service-Worker', { 'service-worker': '' }],
		['Sec-Fetch-Dest: serviceworker', { 'sec-fetch-dest': 'serviceworker' }],
	])('%s gets the same 404 as anything else that is not sent', async (_, headers) => {
		for (const res of await answers(headers)) {
			assert.deepStrictEqual([res.status, res.body.length, res.headers['cache-control'], res.headers['x-content-type-options']], [404, 0, 'no-store', 'nosniff']);
		}
	});

	// A page's `<script type="module">` and `import()`, `new Worker`, `new SharedWorker`, `fetch`, an old browser
	test.each<[string, Record<string, string>]>([
		['script', { 'sec-fetch-dest': 'script' }],
		['worker', { 'sec-fetch-dest': 'worker' }],
		['sharedworker', { 'sec-fetch-dest': 'sharedworker' }],
		['empty', { 'sec-fetch-dest': 'empty' }],
		['none of these headers', {}],
	])('an ordinary load (%s) is answered, and no scope is widened', async (_, headers) => {
		for (const res of await answers(headers)) {
			assert.strictEqual(res.status, 200);
			assert.strictEqual(res.headers['service-worker-allowed'], undefined);
		}
	});
});

describe('plugin assets: words', () => {
	const words = async (server: Awaited<ReturnType<typeof host>>, id: string, language: string) => {
		const res = await server.get(id, `locale/${language}.json`);
		assert.strictEqual(res.status, 200, language);
		return JSON.parse(res.body.toString('utf8'));
	};

	async function filled(files: Files) {
		const root = directories.make();
		put(root, 'words', files);
		const server = await host(root);
		server.set('words');
		return server;
	}

	test('the order is that of core', () => {
		const all = () => true;
		assert.deepStrictEqual(languageChain('ja-JP', all), ['ja-JP']);
		assert.deepStrictEqual(languageChain('en-US', all), ['ja-JP', 'en-US']);
		assert.deepStrictEqual(languageChain('ja-KS', all), ['ja-JP', 'ja-KS']);
		assert.deepStrictEqual(languageChain('fr-FR', all), ['ja-JP', 'en-US', 'fr-FR']);
		assert.deepStrictEqual(languageChain('en-GB', all), ['ja-JP', 'en-US', 'en-US', 'en-GB']);
		assert.deepStrictEqual(languageChain('zh-TW', all), ['ja-JP', 'en-US', 'zh-CN', 'zh-TW']);
		assert.deepStrictEqual(languageChain('fr-FR', () => false), ['en-US', 'en-US', 'fr-FR']);
	});

	test('missing words are filled for fr-FR from ja-JP and en-US', async () => {
		const server = await filled({ ...WORDS, 'locale.fr-FR.json': JSON.stringify({ nest: { d: 'fr d' }, a: '' }) });
		assert.deepStrictEqual(await words(server, 'words', 'fr-FR'), { _manifest: { title: 'Title' }, a: 'ja a', b: 'en b', nest: { c: 'en c', d: 'fr d' } });
	});

	test('ja-KS does not pass through en-US', async () => {
		// `onlyEn` is in no Japanese file: ja-KS must not get it, fr-FR does
		const server = await filled({ ...WORDS, 'locale.en-US.json': JSON.stringify({ onlyEn: 'en', b: 'en b' }), 'locale.ja-KS.json': JSON.stringify({ a: 'ks a' }) });
		assert.strictEqual((await words(server, 'words', 'fr-FR')).onlyEn, 'en');
		assert.deepStrictEqual(await words(server, 'words', 'ja-KS'), { _manifest: { title: '題' }, a: 'ks a', b: 'ja b', nest: { c: 'ja c', d: 'ja d' } });
	});

	test('a plugin with only ja-JP and en-US: fr-FR, ja-KS; en-GB is not a language of core', async () => {
		const server = await filled(WORDS);
		assert.deepStrictEqual(await words(server, 'words', 'fr-FR'), { _manifest: { title: 'Title' }, a: 'ja a', b: 'en b', nest: { c: 'en c', d: 'ja d' } });
		assert.deepStrictEqual(await words(server, 'words', 'ja-KS'), await words(server, 'words', 'ja-JP'));
		assert.strictEqual(await server.status('words', 'locale/en-GB.json'), 404);
	});

	test('the main region of a language comes before the language', async () => {
		const server = await filled({
			...WORDS,
			'locale.zh-CN.json': JSON.stringify({ a: 'cn a', b: 'cn b' }),
			'locale.zh-TW.json': JSON.stringify({ b: 'tw b' }),
		});
		assert.deepStrictEqual(await words(server, 'words', 'zh-TW'), { _manifest: { title: 'Title' }, a: 'cn a', b: 'tw b', nest: { c: 'en c', d: 'ja d' } });
	});

	test('a plugin without ja-JP has en-US as its base', async () => {
		const server = await filled({ 'locale.en-US.json': JSON.stringify({ a: 'en a', b: 'en b' }), 'locale.fr-FR.json': JSON.stringify({ b: 'fr b' }) });
		assert.deepStrictEqual(await words(server, 'words', 'ja-JP'), { a: 'en a', b: 'en b' });
		assert.deepStrictEqual(await words(server, 'words', 'ja-KS'), { a: 'en a', b: 'en b' });
		assert.deepStrictEqual(await words(server, 'words', 'fr-FR'), { a: 'en a', b: 'fr b' });
		assert.deepStrictEqual(await words(server, 'words', 'de-DE'), { a: 'en a', b: 'en b' });
	});

	test.each(['xx-XX', 'aa', 'en', 'ja', 'en-us', 'constructor', '__proto__'])('%s is no language of core: 404', async language => {
		const server = await filled({ ...WORDS, 'locale.xx-XX.json': '{"a":"x"}', 'locale.aa.json': '{"a":"y"}' });
		assert.strictEqual(await server.status('words', `locale/${language}.json`), 404);
	});

	test('a plugin without words has none', async () => {
		const server = await filled({});
		assert.strictEqual(await server.status('words', 'locale/ja-JP.json'), 404);
	});
});

describe('plugin assets: words that were built are kept', () => {
	/** How often words that hold `marker` were turned into bytes while `work` ran */
	async function builds(marker: string, work: () => Promise<unknown>): Promise<number> {
		const spy = vi.spyOn(JSON, 'stringify');
		try {
			await work();
			return spy.mock.calls.filter(([value]) => (value as Record<string, unknown> | null)?.marker === marker).length;
		} finally {
			spy.mockRestore();
		}
	}

	async function marked(files: Files = {}) {
		const root = directories.make();
		put(root, 'kept-words', { 'locale.ja-JP.json': '{"marker":"ja","a":"ja a"}', 'locale.en-US.json': '{"marker":"en","a":"en a"}', 'locale.fr-FR.json': '{"marker":"fr"}', ...files });
		const server = await host(root);
		server.set('kept-words');
		return server;
	}

	const ask = (server: Awaited<ReturnType<typeof host>>, language: string, method = 'GET', id = 'kept-words') => server.raw(server.url(id, `locale/${language}.json`), method);

	test('32 requests at once and more after them: built once', async () => {
		const server = await marked();
		const found: Awaited<ReturnType<typeof ask>>[] = [];
		assert.strictEqual(await builds('fr', async () => {
			found.push(...await Promise.all(Array.from({ length: 32 }, () => ask(server, 'fr-FR'))));
			found.push(await ask(server, 'fr-FR'));
		}), 1);
		assert.deepStrictEqual([...new Set(found.map(res => `${res.status} ${res.body.toString()}`))], ['200 {"marker":"fr","a":"en a"}']);
	});

	test('HEAD builds only when nothing is kept, and has the length of GET', async () => {
		const server = await marked();
		const heads: string[] = [];
		assert.strictEqual(await builds('fr', async () => {
			for (let i = 0; i < 3; i++) heads.push((await ask(server, 'fr-FR', 'HEAD')).headers['content-length']!);
		}), 1);
		assert.strictEqual(await builds('fr', async () => {
			const res = await ask(server, 'fr-FR');
			assert.deepStrictEqual(heads, Array.from({ length: 3 }, () => String(res.body.length)));
		}), 0);
	});

	test('languages of other files are built apart, languages of the same files once', async () => {
		const server = await marked();
		const of = async (language: string) => JSON.parse((await ask(server, language)).body.toString()).marker;
		assert.deepStrictEqual([await of('fr-FR'), await of('en-US'), await of('ja-JP'), await of('fr-FR')], ['fr', 'en', 'ja', 'fr']);
		// No file of their own: ja-JP and en-US, as for en-US
		assert.strictEqual(await builds('en', async () => {
			assert.deepStrictEqual([await of('de-DE'), await of('it-IT'), await of('en-GB').catch(() => 'none')], ['en', 'en', 'none']);
		}), 0);
	});

	test('two plugins with the same locale file names keep their own words', async () => {
		const root = directories.make();
		for (const id of ['one', 'two']) put(root, id, { 'locale.ja-JP.json': JSON.stringify({ a: id }) });
		const server = await host(root);
		for (const id of ['one', 'two']) server.set(id);
		for (const id of ['one', 'two']) assert.strictEqual((await ask(server, 'ja-JP', 'GET', id)).body.toString(), JSON.stringify({ a: id }));
	});

	test('the state is asked before what is kept: revoked is 404, turned off is 200', async () => {
		const server = await marked();
		assert.strictEqual((await ask(server, 'fr-FR')).status, 200);
		server.set('kept-words', { enabled: false });
		assert.strictEqual((await ask(server, 'fr-FR')).status, 200);
		server.rows.delete('kept-words');
		assert.strictEqual((await ask(server, 'fr-FR')).status, 404);
		server.set('kept-words', { approvedDigest: sha256('before') });
		assert.strictEqual((await ask(server, 'fr-FR')).status, 404);
	});

	test('more than the total: the oldest is built again, the newest is still kept', async () => {
		// About 250 KiB a file: the words of each of these languages are about 750 KiB, twelve of them over 8 MiB
		const large = (prefix: string) => JSON.stringify({ marker: prefix, ...Object.fromEntries(Array.from({ length: 4_000 }, (_, i) => [`${prefix}${String(i).padStart(5, '0')}`, 'x'.repeat(50)])) });
		const languages = ['ar-SA', 'ca-ES', 'cs-CZ', 'da-DK', 'de-DE', 'es-ES', 'fr-FR', 'id-ID', 'it-IT', 'ko-KR', 'nl-NL', 'pl-PL'];
		const server = await marked({ 'locale.ja-JP.json': large('ja'), 'locale.en-US.json': large('en'), ...Object.fromEntries(languages.map(language => [`locale.${language}.json`, large(language.slice(0, 2))])) });
		let bytes = 0;
		for (const language of languages) bytes += (await ask(server, language)).body.length;
		assert.ok(bytes > BUDGET.words.keptBytes, `${bytes}`);
		assert.strictEqual(await builds('it', () => ask(server, 'it-IT')), 0);
		assert.strictEqual(await builds('ca', () => ask(server, 'ca-ES')), 0);
		assert.strictEqual(await builds('ar', () => ask(server, 'ar-SA')), 1);
	});

	test('the oldest go first, and an item above the total is not kept and puts nothing out', () => {
		const kept = keptUpTo(10);
		const built: string[] = [];
		const get = (key: string, bytes = 4) => kept(key, () => {
			built.push(key);
			return Buffer.alloc(bytes);
		}).length;

		for (const key of ['a', 'b', 'a', 'b']) get(key);
		assert.deepStrictEqual(built.splice(0), ['a', 'b']);

		assert.strictEqual(get('large', 11), 11);
		get('large', 11);
		get('a');
		get('b');
		assert.deepStrictEqual(built.splice(0), ['large', 'large']);

		// 'a' was added first, although it was asked for last
		get('a');
		get('c');
		get('b');
		assert.deepStrictEqual(built.splice(0), ['c']);

		get('a');
		assert.deepStrictEqual(built.splice(0), ['a']);

		// Exactly the total is kept
		get('full', 10);
		get('full', 10);
		assert.deepStrictEqual(built.splice(0), ['full']);
	});
});
