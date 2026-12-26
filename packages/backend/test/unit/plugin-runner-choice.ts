/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Which runner `MISSKEY_PLUGIN_RUNNER` picks, and what the one of its own process is given. In a file of its own:
// the cache of machine code is replaced here.

import * as assert from 'node:assert';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, test, vi } from 'vitest';
import { PluginHostService } from '@/core/plugin-host/PluginHostService.js';
import { PluginRuntime } from '@/core/plugin-host/plugin-runtime.js';
import { createMachineCodeCache, type CachePlaces } from '@/core/plugin-host/sidecar/machine-code.js';
import { SidecarRunner } from '@/core/plugin-host/sidecar/supervisor.js';
import { install, withComponent } from '../resources/plugin-package.js';

const prepare = vi.hoisted(() => vi.fn());
vi.mock('@/core/plugin-host/sidecar/machine-code.js', async original => ({
	...await original<typeof import('@/core/plugin-host/sidecar/machine-code.js')>(),
	createMachineCodeCache: vi.fn(() => ({ prepare, serveFailed: vi.fn(), sweep: vi.fn() })),
}));

const roots: string[] = [];
const before = { plugins: process.env.MISSKEY_PLUGINS_DIR, runner: process.env.MISSKEY_PLUGIN_RUNNER };
const hosts: PluginHostService[] = [];

beforeEach(() => {
	vi.mocked(createMachineCodeCache).mockClear();
	prepare.mockClear();
});

afterEach(async () => {
	await Promise.all(hosts.splice(0).map(service => service.onApplicationShutdown()));
});

afterAll(() => {
	process.env.MISSKEY_PLUGINS_DIR = before.plugins;
	if (before.runner === undefined) delete process.env.MISSKEY_PLUGIN_RUNNER;
	else process.env.MISSKEY_PLUGIN_RUNNER = before.runner;
	for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

/** A host that has read a plugin `p` with a component, and with `broken` also one that cannot be read */
async function host(runner: string | undefined, broken = false) {
	const root = fs.mkdtempSync(join(tmpdir(), 'plugin-runner-choice-'));
	roots.push(root);
	install(join(root, 'plugins'), 'p', withComponent, join(root, 'outside'));
	if (broken) {
		fs.mkdirSync(join(root, 'plugins', 'q'));
		fs.writeFileSync(join(root, 'plugins', 'q', 'manifest.json'), '{');
	}
	process.env.MISSKEY_PLUGINS_DIR = join(root, 'plugins');
	if (runner === undefined) delete process.env.MISSKEY_PLUGIN_RUNNER;
	else process.env.MISSKEY_PLUGIN_RUNNER = runner;

	const log = () => {};
	const logger = { error: log, warn: log, info: log, write: log };
	const none = {} as never;
	// In the order of the constructor: only what `onModuleInit` uses is there
	const service = new (PluginHostService as unknown as new (...args: never[]) => PluginHostService)(
		none, none, none, none, none, none, none, none, none, none, none, none, { getLogger: () => logger } as never);
	hosts.push(service);
	await service.onModuleInit();
	const runtime = (service as unknown as { plugins: Map<string, { runtime: unknown }> }).plugins.get('p')!.runtime;
	const component = join(root, 'plugins', 'p', (JSON.parse(fs.readFileSync(join(root, 'plugins', 'p', 'manifest.json'), 'utf8')) as { component: string }).component);
	return { runtime, sha256: createHash('sha256').update(fs.readFileSync(component)).digest('hex') };
}

const places = (): CachePlaces => vi.mocked(createMachineCodeCache).mock.calls[0][0];

describe('plugin runner: which one runs', () => {
	test.each([undefined, ''])('not set (%j): the threads of this process, and no cache of the other', async value => {
		const { runtime } = await host(value);
		assert.ok(runtime instanceof PluginRuntime);
		assert.deepStrictEqual(vi.mocked(createMachineCodeCache).mock.calls, []);
	});

	test('`sidecar`: a process of its own; nothing is converted before a plugin is started', async () => {
		const { runtime, sha256 } = await host('sidecar');
		assert.ok(runtime instanceof SidecarRunner);
		assert.deepStrictEqual([...places().installed!()], [sha256]);
		assert.deepStrictEqual(prepare.mock.calls, []);
	});

	test('with a plugin that cannot be read the cache is not told what is installed, so it removes no code', async () => {
		await host('sidecar', true);
		assert.strictEqual(places().installed, undefined);
	});

	test.each(['wasm', 'Sidecar', 'worker'])('`%s` stops the server rather than running plugins otherwise', async value => {
		await assert.rejects(host(value), new RegExp(`MISSKEY_PLUGIN_RUNNER is "${value}"`));
	});
});
