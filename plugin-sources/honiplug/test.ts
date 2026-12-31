/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Runs the tests of plugins that need a server, in each way that a plugin wants to be set up (`test/setups.ts`).
// usage: node plugin-sources/honiplug/test.ts <server|browser> [<plugin>...]
// Without names: every plugin here that has such tests.
//
// `server`: `test/server/*.test.ts`, with the API of the test server (after `pnpm --filter backend build:e2e`).
// `browser`: `test/browser/*.spec.ts`, with Playwright and the built server (after `pnpm build`).

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildPlugin, type BuildOptions } from './build.ts';
import { allPlugins, pluginDir } from './install.ts';

export type Setup = Pick<BuildOptions, 'manifestPatch'> & {
	/** The directory of an adapter, from that of the plugin */
	adapter?: string;
	/** For the server and the tests, such as the secrets that the plugin takes from the environment */
	env?: Record<string, string>;
	/** Names of the test files. All, if there are none */
	files?: string[];
};

/** What `test/setups.ts` exports. A plugin without it is tested once, as it is */
export type Setups = { server?: Setup[]; browser?: Setup[]; };

const packages = join(import.meta.dirname, '../../packages');
/** As it was given: Vite sets NODE_ENV when it builds a screen */
const givenEnv = { ...process.env };

const runners: Record<keyof Setups, (files: string[], env: NodeJS.ProcessEnv) => number | null> = {
	server: (files, env) => spawnSync(process.execPath,
		['node_modules/vitest/vitest.mjs', '--run', '--config', 'vitest.config.honiplug.ts', ...files],
		{ cwd: join(packages, 'backend'), env, stdio: 'inherit' }).status,

	browser: (files, env) => spawnSync('pnpm',
		['start-server-and-test', 'start:test', 'http://localhost:61812', `pnpm --filter frontend exec playwright test --config playwright.config.honiplug.ts ${files.join(' ')}`],
		{ cwd: join(packages, '..'), env, stdio: 'inherit' }).status,
};

const [kind, ...given] = process.argv.slice(2);
if (kind !== 'server' && kind !== 'browser') throw new Error('Say which tests: server or browser');

const plugins = (given.length > 0 ? given : allPlugins()).filter(name => existsSync(join(pluginDir(name), 'test', kind)));
let failed = false;

for (const name of plugins) {
	const source = pluginDir(name);
	const setupsPath = join(source, 'test/setups.ts');
	const setups: Setups = existsSync(setupsPath) ? (await import(setupsPath)).default : {};

	for (const { adapter, manifestPatch, env, files } of setups[kind] ?? [{}]) {
		const out = mkdtempSync(join(tmpdir(), 'honiplug-test-'));
		const tests = join(source, 'test', kind);

		try {
			await buildPlugin(source, join(out, name), { adapter: adapter == null ? undefined : resolve(source, adapter), manifestPatch });
			const status = runners[kind](files?.map(file => join(tests, file)) ?? [`${tests}/`], { ...givenEnv, ...env, HONIPLUG_PLUGINS_DIR: out });
			failed ||= status !== 0;
		} finally {
			rmSync(out, { recursive: true, force: true });
		}
	}
}

if (failed) process.exit(1);
