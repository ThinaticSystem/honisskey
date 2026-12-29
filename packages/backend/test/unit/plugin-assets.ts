/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What browsers get of an approved plugin (`/plugin-assets`, `pluginClients`), the server switch for screen code
// and what all plugins may take together. The HTTP server and the state service are the real ones; only the
// stored rows are kept here instead of in a database.

import * as assert from 'node:assert';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { request, type IncomingHttpHeaders } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, describe, test, vi } from 'vitest';
import { approvalSubject, pluginFiles, reloadInstalledPlugins, type InstalledPlugin } from '@/core/honiplug/plugin-registry.js';
import { BUDGET, totalsProblem, type Totals } from '@/core/honiplug/plugin-budget.js';
import { PluginStateService } from '@/core/honiplug/PluginStateService.js';
import { HoniPlugService } from '@/core/honiplug/HoniPlugService.js';
import { keptUpTo, languageChain, PLUGIN_ASSETS_PREFIX, PluginAssetServerService } from '@/core/honiplug/PluginAssetServerService.js';
import { KIB, MIB, write } from '../resources/plugin-package.js';

const ENV = ['HONIPLUG_PLUGINS_DIR', 'HONIPLUG_ALLOW_CLIENT_CODE'] as const;
const before = ENV.map(name => [name, process.env[name]] as const);
const roots: string[] = [];
const apps: FastifyInstance[] = [];

afterAll(async () => {
	for (const app of apps) await app.close();
	for (const [name, value] of before) {
		if (value === undefined) delete process.env[name];
		else process.env[name] = value;
	}
	// Only what these tests made themselves
	for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

function newRoot(): string {
	const base = fs.mkdtempSync(join(tmpdir(), 'plugin-assets-'));
	roots.push(base);
	const root = join(base, 'plugins');
	fs.mkdirSync(root);
	return root;
}

type Files = Record<string, string | Buffer>;

/** A plugin with a screen. `manifest` adds to or replaces fields; `client` adds to the screen's declaration */
function put(root: string, id: string, files: Files = {}, manifest: Record<string, unknown> = {}, client: Record<string, unknown> = {}): string {
	const dir = join(root, id);
	const all: Files = { 'client/index.js': `export const id = ${JSON.stringify(id)};\n`, ...files };
	for (const [name, content] of Object.entries(all)) write(dir, name, content);
	write(dir, 'manifest.json', JSON.stringify({ apiVersion: 1, id, version: '1.0.0', client: { apiVersion: 1, entry: 'client/index.js', ...client }, ...manifest }));
	return dir;
}

/** A plugin without a screen: a component that these tests never run */
function putServerOnly(root: string, id: string, files: Files = {}, manifest: Record<string, unknown> = {}): void {
	const dir = join(root, id);
	for (const [name, content] of Object.entries({ 'plugin.component.wasm': 'not run', ...files })) write(dir, name, content);
	write(dir, 'manifest.json', JSON.stringify({ apiVersion: 1, id, version: '1.0.0', component: 'plugin.component.wasm', ...manifest }));
}

type Row = { enabled: boolean; approvedDigest: string | null; approvedDeclaration: unknown; config: Record<string, unknown>; revocations: number };

/** A server over the plugins of `root`, with the real state service on rows kept here */
async function host(root: string, options: { closed?: boolean } = {}) {
	process.env.HONIPLUG_PLUGINS_DIR = root;
	if (options.closed) delete process.env.HONIPLUG_ALLOW_CLIENT_CODE;
	else process.env.HONIPLUG_ALLOW_CLIENT_CODE = '1';
	const plugins = Object.fromEntries(reloadInstalledPlugins().map(plugin => [plugin.id, plugin])) as Record<string, InstalledPlugin>;
	const rows = new Map<string, Row>();
	const database = { broken: false };
	const states = new PluginStateService(repository(async ({ name }) => {
		if (database.broken) throw new Error('the database says no');
		return rows.get(name) ?? null;
	}) as never, {} as never);
	const logger = { getLogger: () => ({ error: () => {} }) };
	const app = Fastify();
	apps.push(app);
	app.register(new PluginAssetServerService(states, logger as never).createServer, { prefix: PLUGIN_ASSETS_PREFIX });
	await app.listen({ port: 0, host: '127.0.0.1' });
	const port = (app.server.address() as { port: number }).port;

	const manifestOf = (id: string) => {
		const manifest = plugins[id].manifest;
		assert.ok(manifest, plugins[id].error ?? id);
		return manifest;
	};
	const digestOf = (id: string) => approvalSubject(manifestOf(id)).digest;
	const set = (id: string, row: Partial<Row> = {}) => rows.set(id, { enabled: true, approvedDigest: digestOf(id), approvedDeclaration: approvalSubject(manifestOf(id)).declaration, config: {}, revocations: 0, ...row });
	/** The path goes out exactly as written here */
	const raw = (path: string, method = 'GET', headers: Record<string, string> = {}) => new Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
		const req = request({ host: '127.0.0.1', port, method, path, headers, agent: false }, res => {
			const pieces: Buffer[] = [];
			res.on('data', piece => pieces.push(piece)).on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(pieces) }));
		});
		req.on('error', reject);
		req.end();
	});
	const url = (id: string, name: string, digest = digestOf(id)) => `${PLUGIN_ASSETS_PREFIX}/${id}/${digest}/${name}`;
	const get = (id: string, name: string, digest?: string) => raw(url(id, name, digest));
	const status = async (id: string, name: string) => (await get(id, name)).status;
	const boot = async () => (await states.pluginClientsMeta()).pluginClients;
	return { plugins, rows, database, states, manifestOf, digestOf, set, raw, url, get, status, boot };
}

const WORDS: Files = {
	'locale.ja-JP.json': JSON.stringify({ _manifest: { title: '題' }, a: 'ja a', b: 'ja b', nest: { c: 'ja c', d: 'ja d' } }),
	'locale.en-US.json': JSON.stringify({ _manifest: { title: 'Title' }, b: 'en b', nest: { c: 'en c' } }),
};

/** One plugin `sample` with a file of every kind and its words */
async function sample(options: { closed?: boolean } = {}) {
	const root = newRoot();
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

/** The states of plugins as a repository that reads through the database written to, as the service asks */
const repository = (findOneBy: (where: { name: string }) => Promise<unknown>) => ({
	findOneBy,
	// The names with stored data: none but of what is installed
	query: async () => [],
	manager: { connection: { createQueryRunner: () => ({ manager: { findOneBy: (_: unknown, where: { name: string }) => findOneBy(where) }, release: async () => {} }) } },
});

describe('plugin assets: when a file is sent', () => {
	test('not approved: nothing', async () => {
		const server = await sample();
		assert.strictEqual(await server.status('sample', 'client/index.js'), 404);
		assert.strictEqual(await server.status('sample', 'locale/en-US.json'), 404);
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

	test('another digest in the URL: nothing', async () => {
		const server = await sample();
		server.set('sample');
		for (const name of ['client/index.js', 'locale/en-US.json']) {
			assert.strictEqual((await server.get('sample', name, sha256('other'))).status, 404, name);
		}
	});

	test('approved with another digest (changed since): nothing', async () => {
		const server = await sample();
		server.set('sample', { approvedDigest: sha256('what was there before') });
		for (const name of ['client/index.js', 'locale/en-US.json']) assert.strictEqual(await server.status('sample', name), 404, name);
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
		const root = newRoot();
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
		const root = newRoot();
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
	const refused = (names: string[]) => async () => {
		const server = await sample();
		server.set('sample');
		for (const name of names) {
			const res = await server.get('sample', name);
			assert.strictEqual(res.status, 404, name);
			assert.strictEqual(res.body.length, 0, name);
			assert.strictEqual(res.headers['cache-control'], 'no-store', name);
		}
	};

	test('another letter case is not the name', refused(['client/Index.js', 'client/INDEX.JS', 'CLIENT/index.js', 'Client/index.js', 'locale/en-us.json', 'locale/EN-US.json', 'Locale/en-US.json']));
	test('`//`, `.` and `..` are not followed', refused(['client//index.js', '/client/index.js', 'client/./index.js', './client/index.js', 'client/../client/index.js', 'x/../client/index.js', 'client/../secret.js', 'client/../../sample/client/index.js', 'locale/../locale/en-US.json']));
	test('percent-encoded forms are not decoded', refused(['client/%69ndex.js', 'client%2Findex.js', '%63lient/index.js', 'client/%2e%2e/client/index.js', 'client/index%2ejs', 'locale/en%2DUS.json', 'client/index.js%00', 'client/index.js%20']));
	test('a slash at the end is another name', refused(['client/index.js/', 'client/', 'client', 'locale/en-US.json/', 'locale/', '']));
	test('a query is not part of a name', refused(['client/index.js?x=1', 'client/index.js?', 'locale/en-US.json?x=1']));
	test('manifest, component, README and what is outside client/ are never sent', refused([
		'manifest.json', 'README.md', 'secret.js', 'locale.en-US.json', 'locale.ja-JP.json', 'client/README.md', 'client/manifest.json', 'plugin.component.wasm', 'client/../manifest.json', 'client/../README.md',
	]));

	test('other shapes of the URL: 404 without a reason', async () => {
		const server = await sample();
		server.set('sample');
		const digest = server.digestOf('sample');
		for (const path of [
			'/plugin-assets', '/plugin-assets/', '/plugin-assets/sample', `/plugin-assets/sample/${digest}`, `/plugin-assets/sample/${digest}/`,
			`/plugin-assets/Sample/${digest}/client/index.js`, `/plugin-assets/sample/${digest.toUpperCase()}/client/index.js`,
			`/plugin-assets//sample/${digest}/client/index.js`, `/plugin-assets/sample//${digest}/client/index.js`,
			`/plugin-assets/other/${digest}/client/index.js`, '/plugin-assets/sample/client/index.js', `/plugin%2Dassets/sample/${digest}/client/index.js`,
		]) {
			const res = await server.raw(path);
			assert.deepStrictEqual([res.status, res.body.length, res.headers['cache-control']], [404, 0, 'no-store'], path);
		}
	});

	test('unusual names that are listed are sent, each its own content', async () => {
		const root = newRoot();
		const long = `client/${'a'.repeat(190)}.js`;
		const names = ['client/.hidden.js', 'client/.js', 'client/.../a.js', 'client/A.js', 'client/a.js', long];
		put(root, 'odd', { ...Object.fromEntries(names.map(name => [name, `// ${name}`])), 'locale.en-US.json': '{"a":"upper"}', 'locale.en-us.json': '{"a":"lower"}' });
		const server = await host(root);
		server.set('odd');
		for (const name of names) assert.strictEqual((await server.get('odd', name)).body.toString(), `// ${name}`, name);
		assert.strictEqual((await server.get('odd', 'locale/en-US.json')).body.toString(), '{"a":"upper"}');
		assert.strictEqual(await server.status('odd', 'locale/en-us.json'), 404);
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

	test('the type by the extension, never guessed by the browser', async () => {
		const server = await sample();
		server.set('sample');
		for (const [name, type] of types) {
			const { headers } = await server.get('sample', name);
			assert.strictEqual(headers['content-type'], type, name);
			assert.strictEqual(headers['x-content-type-options'], 'nosniff', name);
		}
		assert.strictEqual((await server.get('sample', 'client/none.js')).headers['x-content-type-options'], 'nosniff');
	});

	test('everything but a module is sandboxed when opened by itself', async () => {
		const server = await sample();
		server.set('sample');
		for (const [name] of types) {
			const { headers } = await server.get('sample', name);
			assert.strictEqual(headers['content-security-policy'], name.endsWith('.js') ? undefined : 'default-src \'none\'; sandbox', name);
			assert.strictEqual(headers.vary, name.endsWith('.js') ? 'Service-Worker' : undefined, name);
		}
	});

	test('kept by the browser only, for as long as it likes', async () => {
		const server = await sample();
		server.set('sample');
		for (const [name] of types) assert.strictEqual((await server.get('sample', name)).headers['cache-control'], 'private, max-age=31536000, immutable', name);
	});

	test('a kept module cannot answer a service worker registration: HEAD says so too, a 404 and other files do not', async () => {
		const server = await sample();
		server.set('sample');
		for (const [name] of types) {
			const { headers } = await server.raw(server.url('sample', name), 'HEAD');
			assert.strictEqual(headers.vary, name.endsWith('.js') ? 'Service-Worker' : undefined, name);
		}
		const refused: [string, Record<string, string>][] = [['client/none.js', {}], ['client/index.js', { 'service-worker': 'script' }]];
		for (const [name, sent] of refused) {
			for (const method of ['GET', 'HEAD']) {
				const res = await server.raw(server.url('sample', name), method, sent);
				assert.deepStrictEqual([res.status, res.headers.vary], [404, undefined], `${method} ${name}`);
			}
		}
	});

	test('a 404 is not kept', async () => {
		const server = await sample();
		assert.strictEqual((await server.get('sample', 'client/index.js')).headers['cache-control'], 'no-store');
	});

	test('HEAD has the head of GET; Range and If-None-Match get the whole file', async () => {
		const server = await sample();
		server.set('sample');
		const whole = await server.get('sample', 'client/index.js');
		const head = await server.raw(server.url('sample', 'client/index.js'), 'HEAD');
		assert.deepStrictEqual([head.status, head.body.length, head.headers['content-length']], [200, 0, String(whole.body.length)]);
		assert.strictEqual(head.headers['content-type'], whole.headers['content-type']);
		const conditions: Record<string, string>[] = [{ range: 'bytes=0-3' }, { range: 'bytes=999999-' }, { 'if-none-match': '*' }, { 'if-modified-since': new Date(0).toUTCString() }];
		for (const headers of conditions) {
			const res = await server.raw(server.url('sample', 'client/index.js'), 'GET', headers);
			assert.deepStrictEqual([res.status, res.body.toString()], [200, whole.body.toString()], JSON.stringify(headers));
		}
		assert.strictEqual(whole.headers.etag, undefined);
		server.rows.clear();
		assert.strictEqual((await server.raw(server.url('sample', 'client/index.js'), 'HEAD')).status, 404);
	});

	test('other methods get nothing', async () => {
		const server = await sample();
		server.set('sample');
		for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
			const res = await server.raw(server.url('sample', 'client/index.js'), method, { 'content-type': 'application/x-anything' });
			assert.deepStrictEqual([res.status, res.body.length], [404, 0], method);
		}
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
		const root = newRoot();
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

	test('only the languages of core are answered', async () => {
		const server = await filled({ ...WORDS, 'locale.xx-XX.json': '{"a":"x"}', 'locale.aa.json': '{"a":"y"}' });
		for (const language of ['xx-XX', 'aa', 'en', 'ja', 'en-us', 'constructor', '__proto__']) {
			assert.strictEqual(await server.status('words', `locale/${language}.json`), 404, language);
		}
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
		const root = newRoot();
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
		const root = newRoot();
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
		assert.strictEqual(BUDGET.words.keptBytes, 8 * MIB);
		// About 250 KiB a file: the words of each of these languages are about 750 KiB, twelve of them over 8 MiB
		const large = (prefix: string) => JSON.stringify({ marker: prefix, ...Object.fromEntries(Array.from({ length: 4_000 }, (_, i) => [`${prefix}${String(i).padStart(5, '0')}`, 'x'.repeat(50)])) });
		const languages = ['ar-SA', 'ca-ES', 'cs-CZ', 'da-DK', 'de-DE', 'es-ES', 'fr-FR', 'id-ID', 'it-IT', 'ko-KR', 'nl-NL', 'pl-PL'];
		const server = await marked({ 'locale.ja-JP.json': large('ja'), 'locale.en-US.json': large('en'), ...Object.fromEntries(languages.map(language => [`locale.${language}.json`, large(language.slice(0, 2))])) });
		let bytes = 0;
		for (const language of languages) bytes += (await ask(server, language)).body.length;
		assert.ok(bytes > 8 * MIB && bytes < 10 * MIB, `${bytes}`);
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

describe('plugin boot list (pluginClients)', () => {
	test('one entry of an approved plugin, with no words and no list of files', async () => {
		const root = newRoot();
		put(root, 'full', WORDS, { icon: 'ti ti-star' }, { pages: [{ path: '/full', replace: true }], uses: ['page'], coreApi: ['i'] });
		put(root, 'bare');
		const server = await host(root);
		server.set('full');
		server.set('bare');
		assert.deepStrictEqual(await server.boot(), [
			{ id: 'bare', version: '1.0.0', digest: server.digestOf('bare'), state: 'on', icon: null, apiVersion: 1, entry: 'client/index.js', pages: [], uses: [], coreApi: [] },
			{ id: 'full', version: '1.0.0', digest: server.digestOf('full'), state: 'on', icon: 'ti ti-star', apiVersion: 1, entry: 'client/index.js', pages: [{ path: '/full', replace: true }], uses: ['page'], coreApi: ['i'] },
		]);
	});

	test('turned off, not configured or failed: off; starting: on', async () => {
		const root = newRoot();
		for (const id of ['disabled', 'failed', 'starting']) put(root, id);
		put(root, 'unset', { 'plugin.component.wasm': 'not run' }, { component: 'plugin.component.wasm', config: { type: 'object', properties: { key: { type: 'string' } } }, requires: ['key'] });
		const server = await host(root);
		for (const id of ['failed', 'starting', 'unset']) server.set(id);
		server.set('disabled', { enabled: false });
		server.states.setFailure('failed', 'no');
		server.states.setPreparing('starting', true);
		assert.deepStrictEqual((await server.boot())!.map(entry => [entry.id, entry.state]), [['disabled', 'off'], ['failed', 'off'], ['starting', 'on'], ['unset', 'off']]);
	});

	test('not approved, changed, broken or without a screen: not named', async () => {
		const root = newRoot();
		put(root, 'approved');
		put(root, 'never');
		put(root, 'changed');
		put(root, 'broken', { 'client/x.exe': '' });
		putServerOnly(root, 'server-only');
		const server = await host(root);
		server.set('approved');
		server.set('server-only');
		server.set('changed', { approvedDigest: sha256('before') });
		assert.deepStrictEqual((await server.boot())!.map(entry => entry.id), ['approved']);
	});

	test('nothing to list: no field at all', async () => {
		const root = newRoot();
		put(root, 'never');
		const server = await host(root);
		assert.deepStrictEqual(await server.states.pluginClientsMeta(), {});
		assert.deepStrictEqual(await (await host(newRoot())).states.pluginClientsMeta(), {});
	});

	test('a server that does not allow screen code lists none', async () => {
		const server = await sample({ closed: true });
		server.set('sample');
		assert.deepStrictEqual(await server.states.pluginClientsMeta(), {});
	});

	test('the admin list says that screen code is not sent', async () => {
		for (const closed of [true, false]) {
			const root = newRoot();
			put(root, 'screen');
			putServerOnly(root, 'server-only');
			put(root, 'broken', { 'client/x.exe': '' });
			const server = await host(root, { closed });
			const none = {} as never;
			const service = new (HoniPlugService as unknown as new (...args: never[]) => HoniPlugService)(
				none, none, none, none, none, server.states as never, none, none, none, none, none, none, { getLogger: () => ({}) } as never);
			assert.deepStrictEqual((await service.list()).map(plugin => [plugin.name, plugin.problems]), [
				['broken', []],
				['screen', closed ? [{ kind: 'clientCodeNotAllowed' }] : []],
				['server-only', []],
			], `closed: ${closed}`);
		}
	});

	test('only the environment opens the switch', async () => {
		const root = newRoot();
		put(root, 'screen');
		for (const [value, open] of [['1', true], ['true', true], ['0', false], ['', false], ['yes', false]] as const) {
			process.env.HONIPLUG_PLUGINS_DIR = root;
			process.env.HONIPLUG_ALLOW_CLIENT_CODE = value;
			const manifest = reloadInstalledPlugins()[0].manifest!;
			const states = new PluginStateService(repository(async () => ({ enabled: true, approvedDigest: approvalSubject(manifest).digest, config: {}, revocations: 0 })) as never, {} as never);
			assert.strictEqual((await states.pluginClientsMeta()).pluginClients?.length === 1, open, value);
		}
	});
});

describe('plugin totals: what all plugins of a server take together', () => {
	const loaded = (root: string) => {
		process.env.HONIPLUG_PLUGINS_DIR = root;
		return reloadInstalledPlugins().map(plugin => [plugin.id, plugin.error] as const);
	};
	/** `[id, whether it loaded]` */
	const which = (root: string) => loaded(root).map(([id, error]) => [id, error == null]);

	test('at a total it fits, one more does not and adds nothing', () => {
		for (const name of ['heldBytes', 'listBytes', 'bootBytes'] as const) {
			const used: Totals = { heldBytes: 0, listBytes: 0, bootBytes: 0 };
			const taken: Totals = { heldBytes: 1, listBytes: 1, bootBytes: 1 };
			taken[name] = BUDGET.all[name];
			assert.strictEqual(totalsProblem(used, taken), null, name);
			const before = { ...used };
			assert.match(totalsProblem(used, { heldBytes: 0, listBytes: 0, bootBytes: 0, [name]: 1 }) ?? '', new RegExp(`${BUDGET.all[name]} ${name}: this one needs 1 and 0 are left`));
			assert.deepStrictEqual(used, before);
		}
	});

	test('64 MiB of files and words are kept, one byte more leaves out the later plugin', () => {
		assert.strictEqual(BUDGET.all.heldBytes, 64 * MIB);
		const root = newRoot();
		const half = Buffer.alloc(8 * MIB, 0x20);
		for (const id of ['d', 'c', 'b', 'a']) put(root, id, { 'client/index.js': half, 'client/more.js': half });
		put(root, 'f-after', {}, {}, {});
		putServerOnly(root, 'g-no-files');
		assert.deepStrictEqual(which(root), [['a', true], ['b', true], ['c', true], ['d', true], ['f-after', false], ['g-no-files', true]]);
		assert.match(loaded(root)[4][1]!, /^not loaded: the plugins of this server together may take 67108864 heldBytes: this one needs \d+ and 0 are left$/);
		// A few bytes more in the first: now the last of the four does not fit, and what is small after it does
		write(join(root, 'a'), 'locale.en-US.json', '{}');
		assert.deepStrictEqual(which(root), [['a', true], ['b', true], ['c', true], ['d', false], ['f-after', true], ['g-no-files', true]]);
	});

	test('the words of locale files count as kept bytes', () => {
		const root = newRoot();
		const half = Buffer.alloc(8 * MIB, 0x20);
		for (const id of ['a', 'b', 'c']) put(root, id, { 'client/index.js': half, 'client/more.js': half });
		put(root, 'd', { 'client/index.js': half, 'client/more.js': half.subarray(100 * KIB) });
		put(root, 'e', { 'locale.en-US.json': JSON.stringify({ a: 'x'.repeat(100 * KIB) }) });
		assert.deepStrictEqual(which(root).slice(3), [['d', true], ['e', false]]);
	});

	test('the words listed for admins have a total', () => {
		const root = newRoot();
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
		const root = newRoot();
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

describe('plugin pages: two plugins with the same path', () => {
	/** `id` with these pages, all approved unless `approved` says otherwise */
	async function screens(pages: Record<string, string[]>, approved = Object.keys(pages), root = newRoot()) {
		for (const [id, paths] of Object.entries(pages)) put(root, id, {}, {}, { pages: paths.map(path => ({ path })) });
		const server = await host(root);
		for (const id of approved) server.set(id);
		return server;
	}

	const listedPages = async (server: Awaited<ReturnType<typeof host>>) =>
		Object.fromEntries((await server.boot() ?? []).map(entry => [entry.id, entry.pages.map(page => page.path)]));
	const problems = async (server: Awaited<ReturnType<typeof host>>) => {
		const none = {} as never;
		const service = new (HoniPlugService as unknown as new (...args: never[]) => HoniPlugService)(
			none, none, none, none, none, server.states as never, none, none, none, none, none, none, { getLogger: () => ({}) } as never);
		return Object.fromEntries((await service.list()).map(plugin => [plugin.name, plugin.problems]));
	};
	const taken = (path: string, by: string) => ({ kind: 'pagePathTaken', path, by });

	test('the earlier directory name keeps the path; the later one loses that page only', async () => {
		// Made in the other order: the names decide
		const server = await screens({ 'b-second': ['/b-only', '/shared'], 'a-first': ['/shared', '/a-only'] });
		assert.deepStrictEqual(await listedPages(server), { 'a-first': ['/shared', '/a-only'], 'b-second': ['/b-only'] });
		assert.deepStrictEqual(await problems(server), { 'a-first': [], 'b-second': [taken('/shared', 'a-first')] });
		const entry = (await server.boot())![1];
		assert.deepStrictEqual([entry.id, entry.entry, entry.state, entry.digest], ['b-second', 'client/index.js', 'on', server.digestOf('b-second')]);
		assert.strictEqual(await server.status('b-second', 'client/index.js'), 200);
	});

	test('a page that was taken holds nothing: the next plugin is held back by the first only', async () => {
		const server = await screens({ a: ['/x'], b: ['/x', '/y'], c: ['/x', '/y', '/z'] });
		assert.deepStrictEqual(await listedPages(server), { a: ['/x'], b: ['/y'], c: ['/z'] });
		assert.deepStrictEqual((await problems(server)).c, [taken('/x', 'a'), taken('/y', 'b')]);
	});

	test('only the same text is the same path', async () => {
		const server = await screens({ a: ['/p', '/:name'], b: ['/P', '/p?x', '/%70', '/other'] });
		assert.deepStrictEqual(await listedPages(server), { a: ['/p', '/:name'], b: ['/P', '/p?x', '/%70', '/other'] });
		assert.deepStrictEqual(await problems(server), { a: [], b: [] });
	});

	test('a plugin that is not approved takes nothing', async () => {
		const root = newRoot();
		const server = await screens({ a: ['/shared'], b: ['/shared'] }, ['b'], root);
		assert.deepStrictEqual(await listedPages(server), { b: ['/shared'] });
		assert.deepStrictEqual(await problems(server), { a: [], b: [] });
		// Changed since its approval: not listed, so it takes nothing either
		server.set('a', { approvedDigest: sha256('before') });
		assert.deepStrictEqual(await listedPages(server), { b: ['/shared'] });
	});

	test('revoking the earlier one gives the page back, approving it again takes it again', async () => {
		const server = await screens({ a: ['/shared'], b: ['/shared'] });
		const digests = [server.digestOf('a'), server.digestOf('b')];
		assert.deepStrictEqual(await listedPages(server), { a: ['/shared'], b: [] });
		server.rows.delete('a');
		assert.deepStrictEqual(await listedPages(server), { b: ['/shared'] });
		assert.deepStrictEqual((await problems(server)).b, []);
		server.set('a', { revocations: 1 });
		assert.deepStrictEqual(await listedPages(server), { a: ['/shared'], b: [] });
		assert.deepStrictEqual([server.digestOf('a'), server.digestOf('b')], digests);
	});

	test('a plugin that is turned off or failed keeps its pages: processes agree', async () => {
		const root = newRoot();
		const server = await screens({ a: ['/shared'], b: ['/shared'], c: ['/other'], d: ['/other'] }, undefined, root);
		server.set('a', { enabled: false });
		server.states.setFailure('c', 'could not start here');
		const expected = { a: ['/shared'], b: [], c: ['/other'], d: [] };
		assert.deepStrictEqual(await listedPages(server), expected);
		assert.deepStrictEqual((await problems(server)).b, [taken('/shared', 'a')]);
		// Another process over the same directory and rows, in which nothing failed
		const other = await host(root);
		for (const [id, row] of server.rows) other.rows.set(id, row);
		assert.deepStrictEqual(await listedPages(other), expected);
	});

	test('a server that does not allow screen code lists none and takes nothing', async () => {
		const root = newRoot();
		for (const id of ['a', 'b']) put(root, id, {}, {}, { pages: [{ path: '/shared' }] });
		const server = await host(root, { closed: true });
		for (const id of ['a', 'b']) server.set(id);
		assert.strictEqual(await server.boot(), undefined);
		assert.deepStrictEqual(await problems(server), { a: [{ kind: 'clientCodeNotAllowed' }], b: [{ kind: 'clientCodeNotAllowed' }] });
	});
});

describe('plugin admin list: one read of each state for one answer', () => {
	/** `ca` and `cb` with the same page, and a plugin without a screen, all approved */
	async function listing() {
		const root = newRoot();
		for (const id of ['ca', 'cb']) put(root, id, {}, {}, { pages: [{ path: '/shared' }] });
		putServerOnly(root, 'server-only');
		const server = await host(root);
		for (const id of ['ca', 'cb', 'server-only']) server.set(id);
		const none = {} as never;
		const service = new (HoniPlugService as unknown as new (...args: never[]) => HoniPlugService)(
			none, none, none, none, none, server.states as never, none, none, none, none, none, none, { getLogger: () => ({}) } as never);
		const read = server.rows.get.bind(server.rows);
		return { server, service, read };
	}

	test('each plugin is read once, with a screen or without', async () => {
		const { server, service, read } = await listing();
		const names: string[] = [];
		vi.spyOn(server.rows, 'get').mockImplementation(name => {
			names.push(name);
			return read(name);
		});
		await service.list();
		assert.deepStrictEqual(names.sort(), ['ca', 'cb', 'server-only']);
	});

	test('150 lists while the approval comes and goes: a plugin that is not approved takes nothing', async () => {
		const { server, service, read } = await listing();
		let reads = 0;
		// Another answer at every read of `ca`: approved, revoked, approved, ...
		vi.spyOn(server.rows, 'get').mockImplementation(name => name === 'ca' && reads++ % 2 === 1 ? undefined : read(name));
		const seen = new Set<string>();
		for (let i = 0; i < 150; i++) {
			const [ca, cb] = await service.list();
			const approval = ca.approval!.status;
			seen.add(approval);
			assert.deepStrictEqual(cb.problems, approval === 'approved' ? [{ kind: 'pagePathTaken', path: '/shared', by: 'ca' }] : [], `list ${i}: ca is ${approval}`);
		}
		assert.deepStrictEqual([...seen].sort(), ['approved', 'none']);
	});
});

describe('plugin pages: paths that are refused', () => {
	test.each([
		['another site', [{ path: '//example.com/x' }], /starts with "\/\/"/],
		['another site written with a backslash', [{ path: '/\\example.com/x' }], /has a backslash/],
		['a backslash further on', [{ path: '/a' }, { path: '/b\\c' }], /has a backslash/],
		['a control character', [{ path: '/a\u0001' }], /has a control character/],
		['a line break', [{ path: '/a\nb' }], /has a control character/],
		['a delete character', [{ path: '/a\u007f' }], /has a control character/],
		['a C1 control character', [{ path: '/a\u0085' }], /has a control character/],
		['the same path twice', [{ path: '/a' }, { path: '/b' }, { path: '/a', replace: true }], /"\/a" is listed twice/],
		['a slash at the end', [{ path: '/a/' }], /"\/a\/" ends with "\/"/],
		['two slashes inside', [{ path: '/a//b' }], /"\/a\/\/b" has "\/\/"/],
	])('%s is not loaded and says why', async (_, pages, reason) => {
		const root = newRoot();
		put(root, 'bad', {}, {}, { pages });
		put(root, 'fine', {}, {}, { pages: [{ path: '/a' }, { path: '/A' }] });
		const server = await host(root);
		assert.match(server.plugins.bad.error ?? 'loaded', reason);
		assert.strictEqual(server.plugins.fine.error, null);
	});

	test('a slash alone, and one between two parts, is loaded', async () => {
		const root = newRoot();
		put(root, 'fine', {}, {}, { pages: [{ path: '/' }, { path: '/a' }, { path: '/a/b' }] });
		const server = await host(root);
		assert.strictEqual(server.plugins.fine.error, null);
	});
});
