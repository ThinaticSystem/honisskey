/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Builds the plugins that the e2e tests of HoniPlug need, and runs those tests on a server with them.
// usage: node scripts/test_plugins.mjs [host] [mogomogo] [rooms]

import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from '@bytecodealliance/jco-transpile/wasm-tools';

const backend = join(import.meta.dirname, '..');
const sources = join(backend, '../../plugin-sources/plugins');
const root = mkdtempSync(join(tmpdir(), 'honiplug-e2e-'));

const build = (out, ...args) => execFileSync(process.execPath, ['build.mjs', ...args.slice(0, -1), out, args.at(-1)], { cwd: sources, stdio: 'inherit' });

/** The server half of mogomogo, with a keep-alive interval that a test can set, and a clean-up every second */
function buildMogomogo(out, ...args) {
	build(out, ...args, 'mogomogo');
	const file = join(out, 'mogomogo/manifest.json');
	const manifest = JSON.parse(readFileSync(file, 'utf8'));
	delete manifest.client;
	manifest.config.properties.keepAliveIntervalSec = { type: 'number' };
	manifest.timers.cleanup.intervalSec = 1;
	writeFileSync(file, JSON.stringify(manifest));
}

const suites = {
	host: {
		prepare: async out => {
			build(out, 'probe');
			cpSync(join(backend, 'test/resources/honiplug/plugins'), out, { recursive: true });
			cpSync(join(out, 'probe/plugin.component.wasm'), join(out, 'initfail/plugin.component.wasm'));
			writeFileSync(join(out, 'sockets/plugin.component.wasm'), await parse(readFileSync(join(out, 'sockets/plugin.wat'), 'utf8')));
		},
		files: ['test/honiplug/host'],
	},
	mogomogo: {
		prepare: out => buildMogomogo(out),
		files: ['test/honiplug/mogomogo'],
	},
	// With the example of an adapter for another call server
	rooms: {
		prepare: out => buildMogomogo(out, '--adapter', `mogomogo=${join(sources, 'mogomogo/examples/call-server-rooms')}`),
		files: ['test/honiplug/mogomogo/mogomogo.ts'],
		env: { MOGOMOGO_E2E_CALL_SERVER: 'rooms' },
	},
};

const names = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(suites);
let failed = false;

try {
	execFileSync('pnpm', ['install', '--frozen-lockfile'], { cwd: sources, stdio: 'inherit' });

	for (const name of names) {
		const { prepare, files, env } = suites[name];
		const plugins = join(root, name);
		await prepare(plugins);

		const { status } = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', '--run', '--config', 'vitest.config.plugin.ts', ...files], {
			cwd: backend,
			stdio: 'inherit',
			env: {
				...process.env,
				HONIPLUG_PLUGINS_DIR: plugins,
				HONIPLUG_PLUGIN_PROBE__TOKEN: 'secret-of-probe',
				HONIPLUG_PLUGIN_MOGOMOGO__APP_TOKEN: 'secret-of-sfu',
				HONIPLUG_PLUGIN_MOGOMOGO__API_KEY: 'secret-of-rooms',
				HONIPLUG_PLUGIN_MOGOMOGO__TURN_PASSWORD: 'secret-of-turn',
				...env,
			},
		});
		failed ||= status !== 0;
	}
} finally {
	rmSync(root, { recursive: true, force: true });
}

if (failed) process.exit(1);
