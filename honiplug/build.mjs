/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Builds plugins, whole: the server side (`guest/`, a WebAssembly component), the screen (`screen/`), and the words.
// Needs what `pnpm install` at the top of the repository installs. What plugins/pnpm-lock.yaml pins is installed here.
//
// usage: node honiplug/build.mjs [--out <dir>] [--adapter <plugin name>=<dir>]... [<plugin name>...]
// Without names: mogomogo. Without --out: `honiplug-plugins/` of the repository, where a server looks for plugins.
// `--adapter`: with modules and manifest changes of your own (plugins/build.mjs, plugins/mogomogo/README.md).
// What is under <out>/<name> is made again.

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildScreen } from '../packages/honiplug-kit/build.mjs';

const plugins = join(import.meta.dirname, 'plugins');

const { values, positionals } = parseArgs({
	options: {
		out: { type: 'string', default: join(import.meta.dirname, '../honiplug-plugins') },
		adapter: { type: 'string', multiple: true, default: [] },
	},
	allowPositionals: true,
});
const names = positionals.length > 0 ? positionals : ['mogomogo'];
for (const name of names) if (!existsSync(join(plugins, name, 'manifest.json'))) throw new Error(`no such plugin: ${name}`);
// The directories are given as seen from where this is run
const adapters = values.adapter.flatMap(given => ['--adapter', given.replace(/=(.+)$/, (_, dir) => `=${resolve(dir)}`)]);

execFileSync('pnpm', ['install', '--frozen-lockfile'], { cwd: plugins, stdio: 'inherit' });

const stage = mkdtempSync(join(tmpdir(), 'plugin-build-'));
try {
	execFileSync(process.execPath, ['build.mjs', ...adapters, join(stage, 'server'), ...names], { cwd: plugins, stdio: 'inherit' });

	for (const name of names) {
		const source = join(plugins, name);
		const target = resolve(values.out, name);
		rmSync(target, { recursive: true, force: true });
		cpSync(join(stage, 'server', name), target, { recursive: true });

		for (const file of readdirSync(source).filter(entry => /^locale\..+\.json$/.test(entry))) cpSync(join(source, file), join(target, file));
		if (existsSync(join(source, 'screen'))) await buildScreen(source, join(target, 'client'));

		console.log(`${name}: ${target}`);
	}
} finally {
	rmSync(stage, { recursive: true, force: true });
}
