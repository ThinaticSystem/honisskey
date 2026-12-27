/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, describe, test, vi } from 'vitest';
import { PluginHostService } from '@/core/plugin-host/PluginHostService.js';
import { PluginStateService } from '@/core/plugin-host/PluginStateService.js';
import { checkSidecar, NOT_CHECKED, type SidecarStatus } from '@/core/plugin-host/sidecar/binary.js';
import { meta as executorMeta } from '@/server/api/endpoints/admin/plugins/executor.js';
import { meta as listMeta } from '@/server/api/endpoints/admin/plugins/list.js';
import { install, withComponent } from '../resources/plugin-package.js';

const roots: string[] = [];
const environment = { ...process.env };
// The fakes are started with no environment, so their shell has no PATH to find it by
const SLEEP = execFileSync('sh', ['-c', 'command -v sleep'], { encoding: 'utf8' }).trim();

afterEach(() => {
	delete process.env.MISSKEY_PLUGIN_SIDECAR;
	delete process.env.C1_NOT_FOR_THE_BINARY;
	process.env.PATH = environment.PATH;
});

afterAll(() => {
	for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

function newRoot(): string {
	const root = fs.mkdtempSync(join(tmpdir(), 'plugin-sidecar-'));
	roots.push(root);
	return root;
}

/** An executable shell script, which `marker(path)` says was run */
function script(path: string, body: string, mode = 0o755): string {
	fs.mkdirSync(join(path, '..'), { recursive: true });
	fs.writeFileSync(path, `#!/bin/sh\necho $$ > '${path}.ran'\n${body}\n`, { mode });
	return path;
}

const ran = (path: string): boolean => fs.existsSync(`${path}.ran`);

const own = { world: 'honi:plugin-host/backend-plugin', version: '0.2.0', witSha256: _PLUGIN_WIT_SHA256_, protocol: 1, compatibility: 'c'.repeat(64) };
const answerWith = (interfaces: unknown[]) => ({ interfaces, wasmtime: '52.0.1', target: 'x86_64-unknown-linux-gnu' });
const GOOD = JSON.stringify(answerWith([own]));
const says = (output: string): string => `printf '%s' '${output}'`;

/** What the check finds when the named file is `body` */
async function found(body: string, mode?: number) {
	const path = script(join(newRoot(), 'fake'), body, mode);
	process.env.MISSKEY_PLUGIN_SIDECAR = path;
	return { path, status: await checkSidecar('/nonexistent') };
}

describe('plugin executor: the interface definition of the build', () => {
	test('the sha256 put into the build is that of world.wit', () => {
		const wit = fs.readFileSync(fileURLToPath(new URL('../../../../plugin-sources/wit/world.wit', import.meta.url)));
		assert.strictEqual(_PLUGIN_WIT_SHA256_, createHash('sha256').update(wit).digest('hex'));
	});
});

describe('plugin executor: what `describe` says', () => {
	test('present, with the argument `describe` alone and no environment', async () => {
		process.env.C1_NOT_FOR_THE_BINARY = 'set';
		const { path, status } = await found(`[ "$#" = 1 ] && [ "$1" = describe ] && [ -z "$C1_NOT_FOR_THE_BINARY$HOME" ] && ${says(GOOD)}`);
		assert.deepStrictEqual(status, { state: 'present', path, reason: null, wasmtime: '52.0.1', target: 'x86_64-unknown-linux-gnu' });
	});

	test('entries and fields it does not know are not read', async () => {
		const other = { world: 'honi:plugin-host/backend-plugin-async', protocol: 9, witSha256: 'other' };
		const { status } = await found(says(JSON.stringify({ ...answerWith([null, 7, other, { ...own, extra: [1] }]), more: true })));
		assert.strictEqual(status.state, 'present', status.reason!);
	});

	test('`wasmtime` and `target` are only shown as texts, and not at any length', async () => {
		const { status } = await found(says(JSON.stringify({ interfaces: [own], wasmtime: 52, target: 't'.repeat(5000) })));
		assert.deepStrictEqual([status.state, status.wasmtime, status.target], ['present', null, 't'.repeat(128)]);
	});

	test.each<[string, string, RegExp]>([
		['another protocol', says(JSON.stringify(answerWith([{ ...own, protocol: 2 }]))), /^protocol is 2, this server speaks 1$/],
		['the protocol as text', says(JSON.stringify(answerWith([{ ...own, protocol: '1' }]))), /^protocol is "1"/],
		['another interface definition', says(JSON.stringify(answerWith([{ ...own, witSha256: 'a'.repeat(64) }]))), /^witSha256 is "a{64}", this server was built with "[0-9a-f]{64}"$/],
		['not the interface this server needs', says(JSON.stringify(answerWith([{ ...own, world: 'honi:other/world' }]))), /^it does not run the interface "honi:plugin-host\/backend-plugin"$/],
		['no interface at all', says(JSON.stringify(answerWith([]))), /^it does not run the interface/],
		['no list of interfaces', says('{}'), /has no list of interfaces$/],
		['an array', says('[]'), /has no list of interfaces$/],
		['not JSON', says('plugin-sidecar 1.0'), /is not JSON$/],
		['nothing', ':', /is empty$/],
	])('version mismatch: %s', async (_, body, reason) => {
		const { path, status } = await found(body);
		assert.strictEqual(status.state, 'versionMismatch', status.reason!);
		assert.strictEqual(status.path, path);
		assert.match(status.reason!, reason);
	});

	// JSON.parse reads any depth, what writes a value back does not: the server must not fall over it
	test('a value too deep to write out is not written into the reason', async () => {
		const deep = `${'['.repeat(30_000)}${']'.repeat(30_000)}`;
		const answer = JSON.stringify(answerWith([{ ...own, protocol: 'DEEP' }])).replace('"DEEP"', deep);
		const { status } = await found(says(answer));
		assert.deepStrictEqual([status.state, status.reason], ['versionMismatch', 'protocol is a list or an object, this server speaks 1']);
	});

	test('what the binary says is cut short in the reason', async () => {
		const { status } = await found(says(JSON.stringify(answerWith([{ ...own, witSha256: 'a'.repeat(5000) }]))));
		assert.ok(status.reason!.length < 200, `${status.reason!.length}`);
	});

	// The answer is `GOOD` behind `pad` spaces, which a reader of JSON allows
	const padded = (bytes: number): string => `printf '%${bytes - Buffer.byteLength(GOOD)}s' ''; ${says(GOOD)}`;

	test('65536 bytes of output are read, one more is not', async () => {
		assert.strictEqual((await found(padded(64 * 1024))).status.state, 'present');
		const { status } = await found(padded(64 * 1024 + 1));
		assert.deepStrictEqual([status.state, status.reason], ['versionMismatch', 'describe wrote more than 65536 bytes']);
	});

	test.each<[string, string, number | undefined, RegExp]>([
		['no permission to run it', says(GOOD), 0o644, /^the OS did not start it: .*EACCES/],
		['it ends with a failure', 'echo "missing required arguments" >&2; exit 3', undefined, /^describe ended with status 3: missing required arguments$/],
		['a signal ends it', 'kill -SEGV $$', undefined, /^describe was ended by SIGSEGV$/],
	])('cannot start: %s', async (_, body, mode, reason) => {
		const { status } = await found(body, mode);
		assert.strictEqual(status.state, 'cannotStart', status.reason!);
		assert.match(status.reason!, reason);
	});

	test('cannot start, not missing: the interpreter the file names is not there', async () => {
		const path = join(newRoot(), 'fake');
		fs.writeFileSync(path, '#!/nonexistent/interpreter\n', { mode: 0o755 });
		process.env.MISSKEY_PLUGIN_SIDECAR = path;
		const status = await checkSidecar('/nonexistent');
		assert.strictEqual(status.state, 'cannotStart', status.reason!);
		assert.match(status.reason!, /ENOENT/);
	});

	test('cannot start: it does not end within 5 seconds, and is killed even when it ignores SIGTERM', async () => {
		const began = performance.now();
		const { path, status } = await found(`trap "" TERM; exec ${SLEEP} 20`);
		const took = performance.now() - began;
		assert.deepStrictEqual([status.state, status.reason], ['cannotStart', 'describe did not end within 5000ms']);
		assert.ok(took >= 4900 && took < 10_000, `${took}`);
		const pid = Number(fs.readFileSync(`${path}.ran`, 'utf8'));
		assert.ok(pid > 1);
		await new Promise(done => setTimeout(done, 200));
		assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
	}, 30_000);

	test('not on another OS than Linux: nothing is started', async () => {
		const path = script(join(newRoot(), 'fake'), says(GOOD));
		process.env.MISSKEY_PLUGIN_SIDECAR = path;
		const status = await checkSidecar('/nonexistent', 'darwin');
		assert.deepStrictEqual([status.state, status.reason], ['cannotStart', 'it does not run on this OS (darwin), only on Linux']);
		assert.strictEqual(ran(path), false);
	});
});

describe('plugin executor: where the binary is looked for', () => {
	const below = (root: string): string => join(root, 'plugin-sidecar/bin/plugin-sidecar');

	test('below the repository when nothing is named', async () => {
		const root = newRoot();
		const path = script(below(root), says(GOOD));
		for (const named of [undefined, '']) {
			if (named === undefined) delete process.env.MISSKEY_PLUGIN_SIDECAR;
			else process.env.MISSKEY_PLUGIN_SIDECAR = named;
			assert.deepStrictEqual([(await checkSidecar(root)).state, (await checkSidecar(root)).path], ['present', path]);
		}
	});

	test('only the named file when one is named, also when it is missing', async () => {
		const root = newRoot();
		const there = script(below(root), says(GOOD));
		process.env.MISSKEY_PLUGIN_SIDECAR = join(root, 'elsewhere');
		assert.deepStrictEqual(await checkSidecar(root), { state: 'missing', path: join(root, 'elsewhere'), reason: 'there is no file there', wasmtime: null, target: null });
		assert.strictEqual(ran(there), false);
	});

	test('never on PATH, also when the name has no directory', async () => {
		const root = newRoot();
		const onPath = script(join(root, 'bin/plugin-sidecar'), says(GOOD));
		process.env.PATH = `${join(root, 'bin')}:${environment.PATH}`;
		assert.deepStrictEqual([(await checkSidecar(root)).state, (await checkSidecar(root)).path], ['missing', below(root)]);
		process.env.MISSKEY_PLUGIN_SIDECAR = 'plugin-sidecar';
		assert.strictEqual((await checkSidecar(root)).state, 'missing');
		assert.strictEqual(ran(onPath), false);
		// With no environment the OS would still search its own directories for a bare name
		process.env.MISSKEY_PLUGIN_SIDECAR = 'sh';
		assert.strictEqual((await checkSidecar(root)).state, 'missing');
	});

	// The binary built from `plugin-sidecar/` of this tree, when the runner of the tests has one
	test.runIf(process.env.PLUGIN_SIDECAR_REAL !== undefined)('the real binary is present (skipped without PLUGIN_SIDECAR_REAL, the binary of plugin-sidecar/)', async () => {
		process.env.MISSKEY_PLUGIN_SIDECAR = process.env.PLUGIN_SIDECAR_REAL;
		const status = await checkSidecar('/nonexistent');
		assert.deepStrictEqual([status.state, status.wasmtime, status.target], ['present', '52.0.1', 'x86_64-unknown-linux-gnu'], status.reason!);
	});
});

describe('plugin executor: the admin endpoint', () => {
	const pluginsBefore = process.env.MISSKEY_PLUGINS_DIR;

	afterAll(() => {
		process.env.MISSKEY_PLUGINS_DIR = pluginsBefore;
	});

	/**
	 * A server with a plugin that is only a screen and, with `component`, one with a component; with `plugins`
	 * false, with none. Nothing is approved
	 */
	async function server(component: boolean, body: string | null, plugins = true) {
		const root = newRoot();
		fs.mkdirSync(join(root, 'plugins'));
		if (plugins) {
			install(join(root, 'plugins'), 'screen', undefined, join(root, 'outside'));
			if (component) install(join(root, 'plugins'), 'code', withComponent, join(root, 'outside'));
			install(join(root, 'plugins'), 'broken', (_, manifest) => { manifest.apiVersion = 9; }, join(root, 'outside'));
		}
		process.env.MISSKEY_PLUGINS_DIR = join(root, 'plugins');
		const binary = join(root, 'fake');
		if (body !== null) script(binary, body);
		process.env.MISSKEY_PLUGIN_SIDECAR = binary;
		const logger = { error: () => {}, warn: () => {}, info: () => {}, write: () => {} };
		const states = new PluginStateService({ findOneBy: async () => null, manager: { connection: { createQueryRunner: () => ({ manager: { findOneBy: async () => null }, release: async () => {} }) } } } as never, {} as never);
		const none = {} as never;
		// In the order of the constructor: only what these calls use is there
		const service = new (PluginHostService as unknown as new (...args: never[]) => PluginHostService)(
			{ rootDir: root } as never, none, none, none, none, states as never, none, none, none, none, none, none, { getLogger: () => logger } as never);
		await service.onModuleInit();
		const executor = async () => service.executor();
		return { service, executor, binary };
	}

	const settled = async (executor: () => Promise<SidecarStatus>) => {
		await vi.waitFor(async () => assert.notStrictEqual((await executor()).state, 'notChecked'), { timeout: 10_000 });
		return await executor();
	};

	/** The list says nothing of the executor any more */
	const listHasNoStatus = async (service: PluginHostService) => {
		const entries = await service.list();
		assert.ok(entries.length >= 2);
		assert.ok(entries.every(entry => !('sidecar' in entry)), JSON.stringify(entries));
	};

	test('a server with no component plugin does not look, and starts nothing', async () => {
		for (const plugins of [true, false]) {
			const { service, executor, binary } = await server(false, says(GOOD), plugins);
			await service.warmUp();
			await new Promise(done => setTimeout(done, 500));
			assert.strictEqual(ran(binary), false);
			assert.deepStrictEqual(await executor(), NOT_CHECKED);
			if (plugins) await listHasNoStatus(service);
			else assert.deepStrictEqual(await service.list(), []);
			await service.onApplicationShutdown();
		}
	});

	test('with a component plugin it says `present`, after startup only', async () => {
		const { service, executor, binary } = await server(true, says(GOOD));
		assert.deepStrictEqual(await executor(), NOT_CHECKED);
		assert.strictEqual(ran(binary), false);
		await service.warmUp();
		assert.deepStrictEqual(await settled(executor), { state: 'present', path: binary, reason: null, wasmtime: '52.0.1', target: 'x86_64-unknown-linux-gnu' });
		await listHasNoStatus(service);
		await service.onApplicationShutdown();
	});

	test('with no binary it says `missing` and where it looked', async () => {
		const { service, executor, binary } = await server(true, null);
		await service.warmUp();
		assert.deepStrictEqual(await settled(executor), { state: 'missing', path: binary, reason: 'there is no file there', wasmtime: null, target: null });
		await service.onApplicationShutdown();
	});

	test('startup does not wait for the binary', async () => {
		const { service, executor } = await server(true, `exec ${SLEEP} 20`);
		const began = performance.now();
		await service.warmUp();
		assert.ok(performance.now() - began < 2000, `${performance.now() - began}`);
		assert.deepStrictEqual(await executor(), NOT_CHECKED);
		assert.strictEqual((await settled(executor)).state, 'cannotStart');
		await service.onApplicationShutdown();
	}, 30_000);

	test('the response schema of the endpoint names these fields and states, and only an admin may ask', () => {
		const schema = executorMeta.res;
		assert.deepStrictEqual(Object.keys(schema.properties), Object.keys(NOT_CHECKED));
		assert.deepStrictEqual(schema.properties.state.enum, ['notChecked', 'present', 'missing', 'versionMismatch', 'cannotStart']);
		assert.deepStrictEqual([executorMeta.requireCredential, executorMeta.requireAdmin, executorMeta.kind], [listMeta.requireCredential, listMeta.requireAdmin, listMeta.kind]);
		assert.ok(executorMeta.requireAdmin);
	});
});
