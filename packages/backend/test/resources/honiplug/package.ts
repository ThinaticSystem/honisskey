/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Test plugins: made from the sample `screen-only`, or put together from what a test gives

import * as fs from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SAMPLE = fileURLToPath(new URL('./screen-only', import.meta.url));

type Manifest = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type Change = (dir: string, manifest: Manifest, outside: string) => void;

export const write = (dir: string, name: string, content: string | Buffer): void => {
	fs.mkdirSync(join(dir, name, '..'), { recursive: true });
	fs.writeFileSync(join(dir, name), content);
};

/** Copies the sample into `root` as the plugin `id` and lets `change` alter the copy. `outside` is for link targets */
export function install(root: string, id: string, change?: Change, outside = `${root}.outside`): string {
	const dir = join(root, id);
	fs.cpSync(SAMPLE, dir, { recursive: true });
	const manifest = JSON.parse(fs.readFileSync(join(dir, 'manifest.json'), 'utf8')) as Manifest;
	manifest.id = id;
	const own = join(outside, id);
	fs.mkdirSync(own, { recursive: true });
	change?.(dir, manifest, own);
	fs.writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, '\t'));
	return dir;
}

/** Makes a plugin one with a component. Loading only hashes it: these bytes are not a component */
export const withComponent: Change = (dir, manifest) => {
	manifest.component = 'plugin.component.wasm';
	write(dir, 'plugin.component.wasm', 'not run by these tests');
};

/** The built `probe` that PROBE_PLUGIN_DIR names, with a screen added: a plugin with both sides */
export function installProbeWithScreen(root: string): void {
	const dir = join(root, 'probe');
	fs.cpSync(process.env.PROBE_PLUGIN_DIR!, dir, { recursive: true });
	write(dir, 'client/index.js', 'export function launch() {}\n');
	const manifest = JSON.parse(fs.readFileSync(join(dir, 'manifest.json'), 'utf8')) as Manifest;
	write(dir, 'manifest.json', JSON.stringify({ ...manifest, client: { apiVersion: 1, entry: 'client/index.js' } }));
}

export type Files = Record<string, string | Buffer>;

/** Puts a plugin with a screen into `root`. `manifest` adds to or replaces fields; `client` adds to the screen's declaration */
export function put(
	root: string,
	id: string,
	files: Files = {},
	manifest: Record<string, unknown> = {},
	client: Record<string, unknown> = {},
): string {
	const dir = join(root, id);
	const all: Files = { 'client/index.js': `export const id = ${JSON.stringify(id)};\n`, ...files };
	for (const [name, content] of Object.entries(all)) write(dir, name, content);
	write(dir, 'manifest.json', JSON.stringify({ apiVersion: 1, id, version: '1.0.0', client: { apiVersion: 1, entry: 'client/index.js', ...client }, ...manifest }));
	return dir;
}

/** Puts a plugin without a screen into `root`: a component that these tests never run */
export function putServerOnly(root: string, id: string, files: Files = {}, manifest: Record<string, unknown> = {}): void {
	const dir = join(root, id);
	for (const [name, content] of Object.entries({ 'plugin.component.wasm': 'not run', ...files })) write(dir, name, content);
	write(dir, 'manifest.json', JSON.stringify({ apiVersion: 1, id, version: '1.0.0', component: 'plugin.component.wasm', ...manifest }));
}
