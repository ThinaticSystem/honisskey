/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Builds plugins, whole: the manifest, the server half (`guest/`), the screen (`screen/`) and the words.
// Needs what `pnpm install` at the top of the repository installs. The rest is installed here.
//
// usage: node honiplug/build.ts [--out <dir>] [--adapter <plugin>=<dir>]... [<plugin>...]
// Without names: every plugin here. Without --out: `honiplug-plugins/` of the repository, where a server looks for them.
// `--adapter`: a module in <dir> takes the place of the module of the same name in the plugin's `guest/`, and
// <dir>/manifest.patch.json (a JSON Merge Patch, RFC 7386) says what differs in the manifest.
// What is under <out>/<plugin> is made again.

import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildScreen } from '../packages/honiplug-kit/build.ts';
import { allPlugins, install, pluginDir } from './install.ts';

type JsonObject = { [key: string]: unknown };

export type BuildOptions = {
	/** The directory of an adapter */
	adapter?: string;
	/** A JSON Merge Patch for the manifest, after that of the adapter */
	manifestPatch?: JsonObject;
};

const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

function mergePatch(target: unknown, patch: JsonObject): JsonObject {
	const merged = isObject(target) ? { ...target } : {};
	for (const [key, value] of Object.entries(patch)) {
		if (value === null) delete merged[key];
		else merged[key] = isObject(value) ? mergePatch(merged[key], value) : value;
	}
	return merged;
}

const readJson = (path: string): JsonObject => JSON.parse(readFileSync(path, 'utf8'));

/**
 * @param source The directory of the plugin, with `manifest.json`
 * @param target Where to write what a server reads. Its last part is the id of the plugin
 */
export async function buildPlugin(source: string, target: string, { adapter, manifestPatch = {} }: BuildOptions = {}): Promise<void> {
	install(source);
	const { buildServer } = await import('./build-server.ts');

	const adapterPatch = adapter == null ? null : join(adapter, 'manifest.patch.json');
	const manifest = [adapterPatch != null && existsSync(adapterPatch) ? readJson(adapterPatch) : {}, manifestPatch]
		.reduce(mergePatch, readJson(join(source, 'manifest.json')));
	const server = manifest.server as { component: string } | undefined;
	const component = server == null ? null : await buildServer(source, adapter);

	rmSync(target, { recursive: true, force: true });
	mkdirSync(target, { recursive: true });
	if (component != null) writeFileSync(join(target, server!.component), component);
	if (manifest.client != null) {
		await buildScreen(source, join(target, 'client'));
		const assets = join(source, 'assets');
		if (existsSync(assets)) cpSync(assets, join(target, 'client/assets'), { recursive: true });
	}
	for (const file of readdirSync(source).filter(name => /^locale\..+\.json$/.test(name))) cpSync(join(source, file), join(target, file));
	writeFileSync(join(target, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

	console.log(`${target}${component == null ? '' : ` (component: ${createHash('sha256').update(component).digest('hex')})`}`);
}

if (import.meta.main) {
	const { values, positionals } = parseArgs({
		options: {
			out: { type: 'string', default: join(import.meta.dirname, '../honiplug-plugins') },
			adapter: { type: 'string', multiple: true, default: [] },
		},
		allowPositionals: true,
	});

	const known = allPlugins();
	const names = positionals.length > 0 ? positionals : known;
	for (const name of names) if (!known.includes(name)) throw new Error(`No such plugin: ${name}`);

	const adapters = new Map(values.adapter.map((given): [string, string] => {
		const [, name, dir] = /^([^=]+)=(.+)$/.exec(given) ?? [];
		if (!names.includes(name) || !existsSync(dir)) throw new Error(`--adapter takes <plugin to build>=<existing directory>: ${given}`);
		return [name, resolve(dir)];
	}));

	for (const name of names) await buildPlugin(pluginDir(name), resolve(values.out, name), { adapter: adapters.get(name) });
}
