/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The server half of a plugin: a WebAssembly component. `build.ts` calls this once what it imports is installed

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { componentize } from '@bytecodealliance/componentize-js';
import { build, type Plugin } from 'esbuild';

/** A module of the adapter takes the place of the module of the same name in `guest` */
const replacing = (guest: string, adapter: string): Plugin => ({
	name: 'adapter',
	setup(esbuild) {
		esbuild.onResolve({ filter: /^\.\.?\// }, ({ path, resolveDir }) => {
			const wanted = resolve(resolveDir, path);
			const other = join(adapter, basename(wanted));
			return dirname(wanted) === guest && existsSync(other) ? { path: other } : undefined;
		});
	},
});

/** @param source The directory of the plugin, with `guest/plugin.ts` */
export async function buildServer(source: string, adapter?: string): Promise<Uint8Array> {
	const guest = join(source, 'guest');
	const stage = mkdtempSync(join(tmpdir(), 'honiplug-server-'));

	try {
		const bundle = join(stage, 'bundle.js');
		await build({
			entryPoints: [join(guest, 'plugin.ts')],
			outfile: bundle,
			bundle: true,
			format: 'esm',
			platform: 'neutral',
			mainFields: ['module', 'main'],
			conditions: ['import'],
			target: 'es2022',
			external: ['honiplug:*'],
			// An adapter from outside the plugin gets the same libraries
			nodePaths: [join(source, 'node_modules')],
			plugins: adapter == null ? [] : [replacing(guest, adapter)],
			logLevel: 'warning',
		});

		const { component } = await componentize({
			sourcePath: bundle,
			witPath: join(import.meta.dirname, 'wit'),
			worldName: 'backend-plugin',
			// The component gets no HTTP of its own: outbound requests go through `http-out`
			disableFeatures: ['http'],
		});
		return component;
	} finally {
		rmSync(stage, { recursive: true, force: true });
	}
}
