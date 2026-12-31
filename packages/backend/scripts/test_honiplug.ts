/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Runs the e2e tests of the host of HoniPlug, on a server with the plugins in `test/resources/honiplug/plugins`

import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from '@bytecodealliance/jco-transpile/wasm-tools';
import { buildPlugin } from '../../../plugin-sources/honiplug/build.ts';

const backend = join(import.meta.dirname, '..');
const sources = join(backend, 'test/resources/honiplug/plugins');
const out = mkdtempSync(join(tmpdir(), 'honiplug-e2e-'));

try {
	cpSync(sources, out, { recursive: true });
	await buildPlugin(join(sources, 'probe'), join(out, 'probe'));
	cpSync(join(out, 'probe/plugin.component.wasm'), join(out, 'initfail/plugin.component.wasm'));
	writeFileSync(join(out, 'sockets/plugin.component.wasm'), await parse(readFileSync(join(out, 'sockets/plugin.wat'), 'utf8')));

	const { status } = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', '--run', '--config', 'vitest.config.honiplug.ts', 'test/honiplug/'], {
		cwd: backend,
		stdio: 'inherit',
		env: { ...process.env, HONIPLUG_PLUGINS_DIR: out, HONIPLUG_PLUGIN_PROBE__TOKEN: 'secret-of-probe' },
	});
	if (status !== 0) process.exitCode = 1;
} finally {
	rmSync(out, { recursive: true, force: true });
}
