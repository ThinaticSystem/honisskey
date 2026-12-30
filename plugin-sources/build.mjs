/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Builds plugins, whole: installs what the build needs (pinned by plugins/pnpm-lock.yaml, the call library of
// mogomogo included), makes the server side of each plugin (a WebAssembly component) and, for a plugin that has
// one, the screen side. Needs only Node and pnpm, and a fresh checkout.
//
// usage: node plugin-sources/build.mjs [--out <dir>] [--adapter <plugin name>=<dir>]... [<plugin name>...]
// Without names: mogomogo. Without --out: `plugins/` of the repository, where a server looks for plugins.
// `--adapter`: with modules and manifest changes of your own (plugins/build.mjs, plugins/mogomogo/README.md).
// What is under <out>/<name> is made again.

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const here = dirname(fileURLToPath(import.meta.url));
const plugins = join(here, 'plugins');

/** The screen side of a plugin that has one */
const SCREENS = { mogomogo: join(here, 'client/app/mogomogo/package/build.mjs') };

const { values, positionals } = parseArgs({
	options: {
		out: { type: 'string' },
		adapter: { type: 'string', multiple: true, default: [] },
	},
	allowPositionals: true,
});
const out = resolve(values.out ?? join(here, '../plugins'));
const names = positionals.length > 0 ? positionals : ['mogomogo'];
for (const name of names) if (!existsSync(join(plugins, name, 'manifest.json'))) throw new Error(`no such plugin: ${name}`);
// The directories are given as seen from where this is run
const adapters = values.adapter.flatMap(given => ['--adapter', given.replace(/=(.+)$/, (_, dir) => `=${resolve(dir)}`)]);

execFileSync('pnpm', ['install', '--frozen-lockfile'], { cwd: plugins, stdio: 'inherit' });

const stage = mkdtempSync(join(tmpdir(), 'plugin-build-'));
try {
	const server = join(stage, 'server');
	execFileSync(process.execPath, ['build.mjs', ...adapters, server, ...names], { cwd: plugins, stdio: 'inherit' });
	mkdirSync(out, { recursive: true });

	for (const name of names) {
		const target = join(out, name);
		rmSync(target, { recursive: true, force: true });

		if (Object.hasOwn(SCREENS, name)) {
			const { buildPackage } = await import(pathToFileURL(SCREENS[name]).href);
			const { bundle, digest } = await buildPackage(join(here, 'client'), join(server, name), target);
			console.log(`${name}: screen ${bundle.bytes} bytes (${bundle.gzipBytes} gzipped), digest ${digest}`);
		} else {
			cpSync(join(server, name), target, { recursive: true });
			// A screen and words that need no build are taken as they are
			for (const part of readdirSync(join(plugins, name)).filter(file => file === 'client' || /^locale\..+\.json$/.test(file))) {
				cpSync(join(plugins, name, part), join(target, part), { recursive: true });
			}
		}

		console.log(`${name}: ${target}`);
	}
} finally {
	rmSync(stage, { recursive: true, force: true });
}
