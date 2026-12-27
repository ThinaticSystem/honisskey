/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The package of a plugin (manifest, component, client/, locale files): what loads, its limits and its digest

import * as assert from 'node:assert';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, test, vi } from 'vitest';
import { approvalSubject, changedFiles, changedParts, clientSummaryOf, pluginFiles, reloadInstalledPlugins, type InstalledPlugin, type PluginManifest } from '@/core/plugin-host/plugin-registry.js';
import { PluginHostService } from '@/core/plugin-host/PluginHostService.js';
import { PluginRuntime } from '@/core/plugin-host/plugin-runtime.js';
import { canonicalJson } from '@/core/plugin-host/plugin-schema.js';
import { BROKEN, install, jsonOfBytes, KIB, MIB, withComponent, write, type Change } from '../resources/plugin-package.js';

const roots: string[] = [];
const before = process.env.MISSKEY_PLUGINS_DIR;

afterAll(() => {
	process.env.MISSKEY_PLUGINS_DIR = before;
	for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

function newRoot(): string {
	const base = fs.mkdtempSync(join(tmpdir(), 'plugin-package-'));
	roots.push(base);
	const root = join(base, 'plugins');
	fs.mkdirSync(root);
	return root;
}

function load(root: string): Record<string, InstalledPlugin> {
	process.env.MISSKEY_PLUGINS_DIR = root;
	return Object.fromEntries(reloadInstalledPlugins().map(plugin => [plugin.id, plugin]));
}

/** The manifest of the plugin `p` made with `change`, which has to load */
function loaded(change?: Change): { root: string; manifest: PluginManifest } {
	const root = newRoot();
	install(root, 'p', change);
	const plugin = load(root).p;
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

	test('all nineteen words of `uses` are accepted', () => {
		const uses = [
			'page', 'navigation', 'widget', 'persistent', 'noteMenu', 'place:avatar', 'place:user.header', 'place:user.popup', 'place:admin.user',
			'api', 'stream', 'policies', 'deviceStore', 'userSettings', 'onLeave', 'notifications', 'microphone', 'webrtc', 'audioPlayback',
		];
		assert.strictEqual(uses.length, 19);
		loaded((_, manifest) => manifest.client.uses = uses);
	});
});

describe('plugin package: broken shapes', () => {
	test.each(BROKEN)('%s is not loaded, says why, and the others load', (shape, change, reason) => {
		const root = newRoot();
		install(root, shape, change);
		install(root, 'fine');
		const plugins = load(root);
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
		const half = 8 * MIB;
		write(dir, 'client/a.js', Buffer.alloc(half));
		write(dir, 'client/b.js', Buffer.alloc(bytes - half - fs.statSync(join(dir, 'client/index.js')).size));
	};
	const locale = (bytes: number): Change => dir => write(dir, 'locale.en-US.json', jsonOfBytes(bytes));

	test.each<[string, Change, Change, RegExp]>([
		['256 files', files(256), files(257), /more than 256 files/],
		['a file of 8 MiB', oneFile(8 * MIB), oneFile(8 * MIB + 1), /larger than 8388608 bytes$/],
		['16 MiB of files together', together(16 * MIB), together(16 * MIB + 1), /larger than 16777216 bytes together/],
		['a locale of 256 KiB', locale(256 * KIB), locale(256 * KIB + 1), /larger than 262144 bytes/],
	])('%s loads, one more does not', (_, atLimit, over, reason) => {
		loaded(atLimit);
		const root = newRoot();
		install(root, 'p', over);
		assert.match(load(root).p.error ?? 'loaded', reason);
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
		const now = approvalSubject(load(root).p.manifest!);
		assert.notStrictEqual(now.digest, approved.digest);
		// What is stored of an approval is this declaration, as JSON
		const stored = JSON.parse(JSON.stringify(approved.declaration));
		assert.deepStrictEqual(changedFiles(stored, now.declaration), [name]);
		assert.deepStrictEqual(changedParts(stored, now.declaration), ['files']);
	});
});

describe('plugin package: what runs', () => {
	test('a plugin without a component gets no instance', async () => {
		const root = newRoot();
		install(root, 'screen-only');
		install(root, 'with-component', withComponent);
		process.env.MISSKEY_PLUGINS_DIR = root;
		const started: PluginRuntime<unknown>[] = [];
		const start = vi.spyOn(PluginRuntime.prototype, 'start').mockImplementation(async function(this: PluginRuntime<unknown>) { started.push(this); });
		const logger = { error: () => {}, warn: () => {}, info: () => {}, write: () => {} };
		const approved = { approved: true, active: true, enabled: true, config: { ok: true, missing: [] } };
		const state = { status: async () => approved, setFailure: () => {}, setPreparing: () => {}, clearHalt: async () => false, dropHeldHalt: () => {} };
		// In the order of the constructor: only what these calls use is there
		const none = {} as never;
		const service = new (PluginHostService as unknown as new (...args: never[]) => PluginHostService)(
			none, none, none, none, none, state as never, none, none, { publishInternalEvent: () => {} } as never, none, none, none, { getLogger: () => logger } as never);
		try {
			await service.onModuleInit();
			const plugins = (service as unknown as { plugins: Map<string, { runtime: unknown }> }).plugins;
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
