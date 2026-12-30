/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The package of a plugin (manifest, component, client/, locale files): what loads, its limits and its digest

import * as assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { describe, test, vi } from 'vitest';
import { BUDGET } from '@/core/honiplug/misc/budget.js';
import type { PluginManifest } from '@/core/honiplug/manifest/manifest.js';
import { approvalSubject, changedFiles, changedParts } from '@/core/honiplug/manifest/approval.js';
import { pluginFiles } from '@/core/honiplug/manifest/files.js';
import { clientSummaryOf } from '@/core/honiplug/manifest/screen.js';
import { canonicalJson } from '@/core/honiplug/misc/json.js';
import { RunStates } from '@/core/honiplug/runtime/run-state.js';
import { PluginRuntime } from '@/core/honiplug/runtime/runtime.js';
import { install, withComponent, write, type Change } from '../../resources/honiplug/package.js';
import { makeHost, pluginDirectories, runtimesOf } from '../../resources/honiplug/host.js';

const directories = pluginDirectories();

const { client, locale } = BUDGET;

/** A JSON object of exactly `bytes` bytes */
const jsonOfBytes = (bytes: number): string => JSON.stringify({ pad: 'x'.repeat(bytes - JSON.stringify({ pad: '' }).length) });

const nested = (depth: number): unknown => depth === 1 ? { end: 'x' } : { in: nested(depth - 1) };
const numbered = (count: number, name: (i: number) => string): string[] => Array.from({ length: count }, (_, i) => name(i));

/** `[shape, how to make it from the sample, what the list says]` */
const BROKEN: [string, Change, RegExp][] = [
	['link-file', (dir, _, outside) => {
		write(outside, 'x.js', 'x');
		fs.symlinkSync(join(outside, 'x.js'), join(dir, 'client/x.js'));
	}, /client\/x\.js is a symbolic link/],
	['link-directory', (dir, _, outside) => {
		write(outside, 'sub/x.js', 'x');
		fs.symlinkSync(join(outside, 'sub'), join(dir, 'client/sub'));
	}, /client\/sub is a symbolic link/],
	['link-on-the-way', (dir, _, outside) => {
		write(outside, 'b/x.js', 'x');
		fs.mkdirSync(join(dir, 'client/a'));
		fs.symlinkSync(join(outside, 'b'), join(dir, 'client/a/b'));
	}, /client\/a\/b is a symbolic link/],
	['link-client', (dir, _, outside) => {
		fs.renameSync(join(dir, 'client'), join(outside, 'client'));
		fs.symlinkSync(join(outside, 'client'), join(dir, 'client'));
	}, /client must be a directory, not a link/],
	['link-locale', (dir, _, outside) => {
		write(outside, 'words.json', '{}');
		fs.symlinkSync(join(outside, 'words.json'), join(dir, 'locale.fr-FR.json'));
	}, /locale\.fr-FR\.json is a symbolic link/],
	['unreadable', dir => fs.chmodSync(join(dir, 'client/index.js'), 0), /EACCES.*client\/index\.js/],
	['many-directories', dir => numbered(client.directories + 1, i => `client/d${i}`).forEach(name => fs.mkdirSync(join(dir, name))), /more than \d+ directories/],
	['long-path', dir => write(dir, `client/${'d'.repeat(client.pathChars / 2)}/${'f'.repeat(client.pathChars / 2)}.js`, ''), /at most \d+ characters/],
	['unknown-extension', dir => write(dir, 'client/index.ts', ''), /client\/index\.ts: only .* files are loaded/],
	['html', dir => write(dir, 'client/page.html', ''), /client\/page\.html: only .* files are loaded/],
	['bad-file-name', dir => write(dir, 'client/a b.js', ''), /a name may only have/],
	['bad-directory-name', dir => fs.mkdirSync(join(dir, 'client/é')), /a name may only have/],
	['fifo', dir => { execFileSync('mkfifo', [join(dir, 'client/pipe.js')]); }, /client\/pipe\.js is not a regular file/],
	['no-entry', (_, manifest) => { manifest.client.entry = 'client/main.js'; }, /client\.entry "client\/main\.js" is not a \.js file under client\//],
	['entry-not-a-module', (dir, manifest) => {
		write(dir, 'client/data.json', '{}');
		manifest.client.entry = 'client/data.json';
	}, /client\.entry "client\/data\.json" is not a \.js file/],
	['undeclared-client', (dir, manifest, outside) => {
		withComponent(dir, manifest, outside);
		delete manifest.client;
	}, /client directory but the manifest has no "client"/],
	['neither', (dir, manifest) => {
		fs.renameSync(join(dir, 'client'), join(dir, 'source'));
		delete manifest.client;
	}, /needs a "component", a "client" or both/],
	['endpoints-without-component', (_, manifest) => { manifest.endpoints = { [`${manifest.id}/run`]: { params: { type: 'object' } } }; }, /"endpoints" needs a "component"/],
	['channels-without-component', (_, manifest) => { manifest.channels = {}; }, /"channels" needs a "component"/],
	['user-events-without-component', (_, manifest) => { manifest.userEvents = {}; }, /"userEvents" needs a "component"/],
	['timers-without-component', (_, manifest) => { manifest.timers = {}; }, /"timers" needs a "component"/],
	['subscribes-without-component', (_, manifest) => { manifest.subscribes = []; }, /"subscribes" needs a "component"/],
	['upstreams-without-component', (_, manifest) => { manifest.upstreams = []; }, /"upstreams" needs a "component"/],
	['config-without-component', (_, manifest) => { manifest.config = { type: 'object' }; }, /"config" needs a "component"/],
	['requires-without-component', (_, manifest) => { manifest.requires = []; }, /"requires" needs a "component"/],
	['log-types-without-component', (_, manifest) => { manifest.moderationLogTypes = []; }, /"moderationLogTypes" needs a "component"/],
	['broken-locale', dir => write(dir, 'locale.en-US.json', '{'), /locale\.en-US\.json is not JSON/],
	['leaf-not-a-string', dir => write(dir, 'locale.en-US.json', '{"a":{"b":1}}'), /locale\.en-US\.json: the value of "b" is not a string/],
	['deep-locale', dir => write(dir, 'locale.en-US.json', JSON.stringify(nested(locale.value.depth + 1))), /locale\.en-US\.json: nested deeper than \d+/],
	['many-words', dir => write(dir, 'locale.en-US.json', JSON.stringify(Object.fromEntries(numbered(locale.value.values, i => `k${i}`).map(key => [key, 'x'])))), /locale\.en-US\.json: more than \d+ values/],
	['big-manifest-texts', dir => write(dir, 'locale.en-US.json', JSON.stringify({ _manifest: { title: 'x'.repeat(locale.manifestTexts.chars) } })), /_manifest: more than \d+ characters/],
	['forbidden-key', dir => write(dir, 'locale.en-US.json', '{"__proto__":"x"}'), /the key "__proto__" is not allowed/],
	['bad-locale-name', dir => write(dir, 'locale.ja_JP.json', '{}'), /"locale\.ja_JP\.json" is not locale\.<language>\.json/],
	['many-locales', dir => numbered(locale.files - 1, i => `locale.aa-${String(i).padStart(2, '0')}.json`).forEach(name => write(dir, name, '{}')), /more than \d+ locale files/],
	['description-twice', (_, manifest) => { manifest.description = 'also here'; }, /description is in both manifest\.json and locale\./],
	['unknown-use', (_, manifest) => { manifest.client.uses = ['camera']; }, /\/client\/uses\/0 must be equal to one of the allowed values/],
	['unknown-client-field', (_, manifest) => { manifest.client.extra = true; }, /\/client must NOT have additional properties/],
	['unknown-client-version', (_, manifest) => { manifest.client.apiVersion = 2; }, /\/client\/apiVersion must be equal to constant/],
];

/** The manifest of the plugin `p` made with `change`, which has to load */
function loaded(change?: Change): { root: string; manifest: PluginManifest } {
	const root = directories.make();
	install(root, 'p', change);
	const plugin = directories.load(root).p;
	assert.strictEqual(plugin.error, null);
	return { root, manifest: plugin.manifest! };
}

const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

describe('plugin package: what loads', () => {
	test('a plugin with only a screen loads, and the host lists its files', () => {
		const { manifest } = loaded(dir => write(dir, 'client/assets/a.svg', '<svg/>'));
		const summary = clientSummaryOf(manifest)!;
		assert.deepStrictEqual(summary.files.map(file => file.name), ['client/assets/a.svg', 'client/index.js']);
		assert.deepStrictEqual(summary.files[0], { name: 'client/assets/a.svg', size: 6, sha256: sha256('<svg/>') });
		assert.strictEqual(summary.fileCount, 2);
		assert.strictEqual(summary.totalBytes, summary.files[0].size + summary.files[1].size);
		assert.deepStrictEqual(Object.keys(pluginFiles(manifest).texts), ['en-US', 'ja-JP']);
	});

	test('a plugin with a component and a screen loads', () => {
		const { manifest } = loaded(withComponent);
		assert.strictEqual(approvalSubject(manifest).declaration.componentSha256, sha256('not run by these tests'));
	});
});

describe('plugin package: broken shapes', () => {
	test.each(BROKEN)('%s is not loaded, says why, and the others load', (shape, change, reason) => {
		const root = directories.make();
		install(root, shape, change);
		install(root, 'fine');
		const plugins = directories.load(root);
		assert.strictEqual(plugins[shape].manifest, null, 'it was loaded');
		assert.match(plugins[shape].error!, reason);
		assert.ok(!plugins[shape].error!.includes(root), 'the reason names a path of the server');
		assert.strictEqual(plugins.fine.error, null);
	});
});

describe('plugin package: limits', () => {
	const files = (count: number): Change => dir => {
		for (let i = 1; i < count; i++) write(dir, `client/f${i}.js`, '');
	};
	const oneFile = (bytes: number): Change => dir => write(dir, 'client/big.js', Buffer.alloc(bytes));
	const together = (bytes: number): Change => dir => {
		write(dir, 'client/a.js', Buffer.alloc(client.fileBytes));
		write(dir, 'client/b.js', Buffer.alloc(bytes - client.fileBytes - fs.statSync(join(dir, 'client/index.js')).size));
	};
	const words = (bytes: number): Change => dir => write(dir, 'locale.en-US.json', jsonOfBytes(bytes));

	test.each<[string, number, (count: number) => Change, RegExp]>([
		['files', client.files, files, /more than \d+ files/],
		['bytes of one file', client.fileBytes, oneFile, /client\/big\.js is larger than \d+ bytes$/],
		['bytes of all files', client.totalBytes, together, /larger than \d+ bytes together/],
		['bytes of a locale file', locale.bytes, words, /locale\.en-US\.json is larger than \d+ bytes/],
	])('%s: %i load, one more does not', (_, most, holding, reason) => {
		loaded(holding(most));
		const root = directories.make();
		install(root, 'p', holding(most + 1));
		assert.match(directories.load(root).p.error ?? 'loaded', reason);
	});
});

describe('plugin package: what an admin approves', () => {
	const digestOf = (value: unknown) => sha256(canonicalJson(value));

	test('a plugin without screen and words keeps the digest it had', () => {
		const { manifest } = loaded((dir, declared, outside) => {
			withComponent(dir, declared, outside);
			delete declared.client;
			declared.description = 'not part of the digest';
			for (const name of ['client', 'locale.ja-JP.json', 'locale.en-US.json']) fs.renameSync(join(dir, name), join(outside, name));
		});
		const { declaration, digest } = approvalSubject(manifest);
		assert.ok(!('files' in declaration));
		const { description: _, ...approved } = manifest;
		// As the digest was made before there were files
		assert.strictEqual(digest, digestOf({ manifest: approved, componentSha256: sha256('not run by these tests') }));
	});

	test('a plugin without a component has no hash of one, and its files are in the digest', () => {
		const { root, manifest } = loaded();
		const { declaration, digest } = approvalSubject(manifest);
		assert.ok(!('componentSha256' in declaration));
		const names = ['client/index.js', 'locale.en-US.json', 'locale.ja-JP.json'];
		const files = Object.fromEntries(names.map(name => [name, sha256(fs.readFileSync(join(root, 'p', name)))]));
		assert.deepStrictEqual(declaration.files, files);
		assert.strictEqual(digest, digestOf({ manifest, files }));
	});

	test.each<[string, (dir: string) => void, string]>([
		['one character of client/index.js', dir => write(dir, 'client/index.js', fs.readFileSync(join(dir, 'client/index.js'), 'utf8').replace('launch', 'lounch')), 'client/index.js'],
		['one character of a locale file', dir => write(dir, 'locale.en-US.json', fs.readFileSync(join(dir, 'locale.en-US.json'), 'utf8').replace('Hello', 'Hallo')), 'locale.en-US.json'],
		['an added file', dir => write(dir, 'client/new.js', ''), 'client/new.js'],
		['a removed file', dir => fs.renameSync(join(dir, 'client/old.js'), join(dir, 'old.js')), 'client/old.js'],
	])('%s changes the digest and is named', (_, change, name) => {
		const { root, manifest } = loaded(dir => write(dir, 'client/old.js', ''));
		const approved = approvalSubject(manifest);

		change(join(root, 'p'));
		const now = approvalSubject(directories.load(root).p.manifest!);
		assert.notStrictEqual(now.digest, approved.digest);

		// What is stored of an approval is this declaration, as JSON
		const stored = JSON.parse(JSON.stringify(approved.declaration));
		assert.deepStrictEqual(changedFiles(stored, now.declaration), [name]);
		assert.deepStrictEqual(changedParts(stored, now.declaration), ['files']);
	});
});

describe('plugin package: what runs', () => {
	test('a plugin without a component gets no instance', async () => {
		const root = directories.make();
		install(root, 'screen-only');
		install(root, 'with-component', withComponent);
		directories.load(root);

		const started: PluginRuntime<unknown>[] = [];
		const start = vi.spyOn(PluginRuntime.prototype, 'start').mockImplementation(async function(this: PluginRuntime<unknown>) { started.push(this); });
		const approved = { approved: true, active: true, enabled: true, config: { ok: true, missing: [] } };
		const state = { status: async () => approved, runStates: new RunStates(), clearHalt: async () => {}, dropHeldHalt: () => {} };
		const service = makeHost({ honiPlugStateService: state, globalEventService: { publishInternalEvent: () => {} } });

		try {
			await service.onModuleInit();
			const plugins = runtimesOf(service);
			assert.strictEqual(plugins.get('screen-only')!.runtime, null);
			assert.ok(plugins.get('with-component')!.runtime instanceof PluginRuntime);
			assert.ok(service.manifest('screen-only'), 'it can be approved');

			await service.warmUp();
			await service.applyChanges('screen-only');
			await service.applyChanges('with-component');
			assert.deepStrictEqual([...new Set(started)], [plugins.get('with-component')!.runtime]);
		} finally {
			await service.onApplicationShutdown();
			start.mockRestore();
		}
	});
});
