/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Makes the machine code of plugins ahead of time, so that a server that is started next does not have to. No
// server, database or Valkey is needed.
//
//   pnpm --filter backend plugin:prepare [--cache <directory>] <plugin directory>...
//
// The cache is `--cache`, else the one the server would use (`MISSKEY_PLUGIN_CACHE_DIR`, else beside the plugins
// directory). One line per plugin: `made`, `already there`, `skipped: …` or `unusable: …`. The exit status is 0
// when nothing is unusable, 1 when something is, 2 for a wrong call and 130 when it was interrupted.

import { basename, isAbsolute, relative, resolve } from 'node:path';
import { componentHash, loadPluginDirectory, pluginsDir, repositoryDir } from '@/core/plugin-host/plugin-registry.js';
import { createMachineCodeCache, pluginCacheRoot, type MachineCodeCache } from '@/core/plugin-host/sidecar/machine-code.js';
import { shownText } from '@/core/plugin-host/sidecar/binary.js';

const USAGE = 'usage: plugin:prepare [--cache <directory>] <plugin directory>...';

type Call = { cache: string | null; directories: string[] };

function parse(argv: readonly string[]): Call | null {
	const call: Call = { cache: null, directories: [] };
	for (let i = 0; i < argv.length; i++) {
		const argument = argv[i];
		if (argument === '--') continue;
		if (argument === '--cache') call.cache = argv[++i] ?? null;
		else if (argument.startsWith('--cache=')) call.cache = argument.slice('--cache='.length);
		else if (argument.startsWith('-')) return null;
		else {
			call.directories.push(argument);
			continue;
		}
		if (call.cache === null || call.cache === '') return null;
	}
	return call.directories.length === 0 ? null : call;
}

const within = (path: string, directory: string): boolean => {
	const from = relative(directory, path);
	return from === '' || (!from.startsWith('..') && !isAbsolute(from));
};

async function prepareOne(cache: MachineCodeCache, directory: string, signal: AbortSignal): Promise<{ line: string; unusable: boolean }> {
	const name = shownText(basename(directory));
	const plugin = loadPluginDirectory(directory);
	if (plugin.manifest === null) return { line: `${name}: skipped: ${shownText(plugin.error ?? '')}`, unusable: false };
	const { component } = plugin.manifest;
	if (component === undefined) return { line: `${name}: skipped: it has no component`, unusable: false };
	const started = performance.now();
	const result = await cache.prepare({ path: resolve(plugin.dir, component), sha256: componentHash(plugin.manifest) }, { signal });
	if (!result.ok) return { line: `${name}: unusable: ${result.reason}`, unusable: true };
	await result.code.file.close();
	const how = result.code.how === 'present' ? 'already there'
		: `made (${result.code.bytes} bytes in ${((performance.now() - started) / 1000).toFixed(1)}s)`;
	return { line: `${name}: ${how}`, unusable: false };
}

async function main(argv: readonly string[]): Promise<number> {
	const call = parse(argv);
	if (call === null) {
		process.stderr.write(`${USAGE}\n`);
		return 2;
	}
	// NOTE: pnpm runs a script in the directory of the package and says where it was called from
	const from = process.env.INIT_CWD ?? process.cwd();
	const directories = call.directories.map(directory => resolve(from, directory));
	const plugins = pluginsDir();
	const cacheRoot = call.cache === null ? pluginCacheRoot(plugins) : resolve(from, call.cache);
	// Whoever puts files into a plugin must not be able to write there
	if ([plugins, ...directories].some(directory => within(cacheRoot, directory))) {
		process.stderr.write('the cache directory must be outside the plugins\n');
		return 2;
	}
	const cache = createMachineCodeCache({
		rootDir: repositoryDir(), cacheRoot, pluginsDir: plugins,
		warn: message => process.stderr.write(`${shownText(message)}\n`),
	});
	const interrupted = new AbortController();
	for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(signal, () => interrupted.abort());
	let unusable = false;
	for (const directory of directories) {
		if (interrupted.signal.aborted) break;
		const done = await prepareOne(cache, directory, interrupted.signal);
		// A Ctrl-C reaches `compile` too: it may have ended before this process heard of the signal
		await new Promise(next => setTimeout(next, 10));
		if (interrupted.signal.aborted) break;
		process.stdout.write(`${done.line}\n`);
		unusable ||= done.unusable;
	}
	if (interrupted.signal.aborted) {
		process.stderr.write('interrupted: nothing half-made is kept\n');
		return 130;
	}
	return unusable ? 1 : 0;
}

process.exitCode = await main(process.argv.slice(2));
