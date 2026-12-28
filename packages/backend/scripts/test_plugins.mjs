/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The e2e tests of HoniPlug and of mogomogo, each with the plugins and the environment it needs: builds the
// plugins from plugin-sources into a temporary directory and runs the test files. No variable has to be set by hand;
// the rest is as for the other e2e tests (`pnpm build`, `.config/test.yml`, PostgreSQL, Redis). Run as a user that is
// not root (some tests check that a write is refused).
//
// usage: node scripts/test_plugins.mjs [--except <file>]... [<file>...]
// <file> is the name of a file of test/e2e without `.ts`; with none, all of them run. `pnpm test:plugins` also builds
// the test server.

import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const backend = join(dirname(fileURLToPath(import.meta.url)), '..');
const sources = join(backend, '../../plugin-sources');
const fixtures = join(sources, 'hosttest/fixtures');

/** Built plugins that are put together in one directory, for the files that only enable some of them */
const SHARED = ['probe', 'herald', 'relay', 'crier', 'ixprobe'];

const token = () => randomBytes(24).toString('hex');

/** Variables of a server that runs the built mogomogo; the password is told apart from anything else in a log */
const mogomogo = () => ({ HONIPLUG_ALLOW_CLIENT_CODE: '1', HONIPLUG_PLUGIN_MOGOMOGO__APP_TOKEN: token(), HONIPLUG_PLUGIN_MOGOMOGO__TURN_PASSWORD: `turn-password-${token()}` });
/** Of mogomogo built with the adapter of another call server (hosttest/fixtures/call-server-rooms) */
const rooms = () => ({ ...mogomogo(), MOGOMOGO_E2E_CALL_SERVER: 'rooms', HONIPLUG_PLUGIN_MOGOMOGO__API_KEY: token() });

/** What one server needs: the files that run on it, its plugin directory (below the temporary one) and its variables */
const servers = (root) => {
	const probe = join(root, 'shared/probe');
	return [
		{ dir: 'shared', files: ['zz-honiplug', 'zz-plugin-budget', 'zz-plugin-settings', 'zz-plugin-index', 'zz-plugin-events', 'zz-plugin-revoke'] },
		{ dir: 'mogomogo', files: ['mogomogo'], env: mogomogo() },
		{ dir: 'load', files: ['zz-plugin-mogomogo-load'], env: { ...mogomogo(), HONIPLUG_TEST_TIMERS: '1' } },
		{ dir: 'rooms', files: ['mogomogo'], env: rooms() },
		{ dir: 'rooms-load', files: ['zz-plugin-mogomogo-load'], env: { ...rooms(), HONIPLUG_TEST_TIMERS: '1' } },
		{ dir: 'fixes', files: ['zz-plugin-fixes'], env: { HONIPLUG_PLUGIN_RPROBE__TOKEN: token() } },
		{ dir: 'halt', files: ['zz-plugin-halt'], env: { HONIPLUG_PLUGIN_RPROBE__TOKEN: token() } },
		{ dir: 'processes', files: ['zz-plugin-processes'] },
		// These fill their directory themselves
		{ dir: 'admin', files: ['zz-plugin-admin'], env: { PROBE_PLUGIN_DIR: probe, HONIPLUG_PLUGIN_PROBE__PRESENT: token() } },
		{ dir: 'client', files: ['zz-plugin-client'], env: { PROBE_PLUGIN_DIR: probe, HONIPLUG_ALLOW_CLIENT_CODE: '1' } },
		{ dir: 'package', files: ['zz-plugin-package'], env: { PROBE_PLUGIN_DIR: probe } },
		{ dir: 'achievements', files: ['zz-plugin-achievements'], env: { HONIPLUG_ALLOW_CLIENT_CODE: '1' } },
		{ dir: 'twins', files: ['zz-plugin-twins'], env: { HONIPLUG_ALLOW_CLIENT_CODE: '1' } },
		{ dir: 'permissions', files: ['zz-plugin-permissions'], env: { HONIPLUG_PLUGIN_MOGOMOGO__APP_TOKEN: token() } },
	];
};

const { values, positionals } = parseArgs({ options: { except: { type: 'string', multiple: true, default: [] } }, allowPositionals: true });

const node = (cwd, ...args) => execFileSync(process.execPath, args, { cwd, stdio: 'inherit' });

async function makePlugins(root) {
	// Also installs what the fixtures below are built with
	const built = join(root, 'built');
	node(sources, 'build.mjs', '--out', built, 'mogomogo', ...SHARED);
	cpSync(join(built, 'mogomogo'), join(root, 'mogomogo/mogomogo'), { recursive: true });
	for (const name of SHARED) cpSync(join(built, name), join(root, 'shared', name), { recursive: true });

	const otherServer = join(root, 'built-rooms');
	node(sources, 'build.mjs', '--out', otherServer, '--adapter', `mogomogo=${join(fixtures, 'call-server-rooms')}`, 'mogomogo');
	cpSync(join(otherServer, 'mogomogo'), join(root, 'rooms/mogomogo'), { recursive: true });

	// zz-plugin-mogomogo-load: mogomogo with a keep-alive interval that the test can set, and a clean-up every second
	for (const [from, dir] of [[built, 'load'], [otherServer, 'rooms-load']]) {
		cpSync(join(from, 'mogomogo'), join(root, dir, 'mogomogo'), { recursive: true });
		const loadManifest = join(root, dir, 'mogomogo/manifest.json');
		const manifest = JSON.parse(readFileSync(loadManifest, 'utf8'));
		manifest.config.properties.keepAliveIntervalSec = { type: 'number' };
		manifest.timers.cleanup.intervalSec = 1;
		writeFileSync(loadManifest, JSON.stringify(manifest));
	}

	// zz-plugin-permissions: mogomogo, and `probe` with words that try to pass for something else
	for (const name of ['mogomogo', 'probe']) cpSync(join(built, name), join(root, 'permissions', name), { recursive: true });
	for (const [language, description] of [['en-US', `Read\u202E your\naccount ${'a'.repeat(300)}`], ['ja-JP', '一行目\r\n\u2066二行目']]) {
		writeFileSync(join(root, 'permissions/probe', `locale.${language}.json`), JSON.stringify({ _manifest: { title: 'Misskey\n<b>core</b> $[x2 big]', permissions: { 'write:plugin:probe': description } } }));
	}

	// Two plugins that the host has to refuse to run
	for (const [name, manifest] of [
		['broken', '{"apiVersion":1,"id":"other"'],
		['badadmin', JSON.stringify({ apiVersion: 1, id: 'badadmin', version: '0', component: 'plugin.component.wasm', endpoints: { 'admin/badadmin/wipe': { params: { type: 'object' } } } })],
	]) {
		mkdirSync(join(root, 'shared', name));
		writeFileSync(join(root, 'shared', name, 'manifest.json'), manifest);
	}

	const { component } = await import(pathToFileURL(join(sources, 'plugins/build.mjs')).href);
	writeFileSync(join(root, 'rprobe.wasm'), await component(join(fixtures, 'fixprobe/guest/plugin.ts'), { bundle: join(root, 'rprobe.js') }));
	node(sources, join(fixtures, 'build-netraw.mjs'), join(root, 'netraw'));
	node(sources, join(sources, 'hosttest/make-fix-plugins.mjs'), join(root, 'rprobe.wasm'), join(root, 'netraw/plugin.component.wasm'), join(root, 'fixes'));

	// zz-plugin-halt: two of those, and `probe`
	for (const name of ['initfail', 'rprobe']) cpSync(join(root, 'fixes', name), join(root, 'halt', name), { recursive: true });
	cpSync(join(built, 'probe'), join(root, 'halt/probe'), { recursive: true });

	// zz-plugin-processes: one that fails to start, and `probe`
	cpSync(join(root, 'fixes/initfail'), join(root, 'processes/initfail'), { recursive: true });
	cpSync(join(built, 'probe'), join(root, 'processes/probe'), { recursive: true });

	// zz-plugin-twins: two plugins with only a screen, which need no build
	for (const name of ['twin-a', 'twin-b']) cpSync(join(fixtures, name), join(root, 'twins', name), { recursive: true });
}

const wanted = (file) => (positionals.length === 0 || positionals.includes(file)) && !values.except.includes(file);
const known = servers('').flatMap(server => server.files);
for (const file of [...positionals, ...values.except]) if (!known.includes(file)) throw new Error(`no such test file: ${file} (one of ${known.join(', ')})`);

const root = mkdtempSync(join(tmpdir(), 'plugin-e2e-'));
const failed = [];
try {
	await makePlugins(root);
	const base = { ...process.env, HONIPLUG_CACHE_DIR: join(root, 'cache') };
	for (const { dir, files, env } of servers(root)) {
		const run = files.filter(wanted);
		if (run.length === 0) continue;
		mkdirSync(join(root, dir), { recursive: true });
		console.log(`\n== ${run.join(' ')}`);
		const { status } = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', '--run', '--config', 'vitest.config.plugin.ts', ...run.map(file => `test/e2e/${file}.ts`)],
			{ cwd: backend, stdio: 'inherit', env: { ...base, ...env, HONIPLUG_PLUGINS_DIR: join(root, dir) } });
		if (status !== 0) failed.push(...run);
	}
} finally {
	rmSync(root, { recursive: true, force: true });
}

if (failed.length > 0) {
	console.error(`\nfailed: a run that held ${failed.join(', ')}`);
	process.exit(1);
}
