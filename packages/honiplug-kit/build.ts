/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Builds the screen of a plugin: one ES module, that takes from the client what shared.ts has

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { build, type Plugin } from 'vite';

const LIBRARIES = ['msie', 'msie/schema/zod.js', 'zod'];

/** The names that a shared module exports */
async function exportsOf(id: string): Promise<string[]> {
	// Node adds names like `module.exports`
	if (id !== 'honiplug-kit') return Object.keys(await import(id)).filter(name => /^[\w$]+$/.test(name));

	// It cannot be imported here, as it imports what only Vite can resolve
	const source = readFileSync(join(import.meta.dirname, 'index.ts'), 'utf8');
	return [...source.matchAll(/^export \{ ([\w, ]+) \}/gm)].flatMap(([, names]) => names.split(', '));
}

const sharedWithClient = (): Plugin => ({
	name: 'honiplug:shared',
	enforce: 'pre',
	resolveId: id => id === 'honiplug-kit' || LIBRARIES.includes(id) ? `\0shared:${id}` : null,
	async load(id) {
		if (!id.startsWith('\0shared:')) return null;
		const shared = id.slice('\0shared:'.length);
		const names = await exportsOf(shared);
		return [
			`const shared = globalThis.honiplugKit[${JSON.stringify(shared)}];`,
			...names.map((name, i) => `const _${i} = shared.${name};`),
			`export { ${names.map((name, i) => `_${i} as ${name}`).join(', ')} };`,
		].join('\n');
	},
});

/** The kit draws what a plugin declares with MSIE. A plugin that draws by itself would look and be read in its own way */
const noDrawing = (): Plugin => ({
	name: 'honiplug:no-drawing',
	enforce: 'pre',
	resolveId(id, importer) {
		if (/^(vue|@vue\/.*)$|\.(vue|css|scss)$/.test(id)) this.error(`A plugin cannot import "${id}" (${importer}): say what there is with MSIE, and the kit draws it`);
		return null;
	},
});

/**
 * @param dir The directory of the plugin, with `screen/index.ts`
 * @param outDir Where to write `index.js`
 */
export async function buildScreen(dir: string, outDir: string): Promise<void> {
	await build({
		root: dir,
		configFile: false,
		logLevel: 'warn',
		publicDir: false,
		plugins: [noDrawing(), sharedWithClient()],
		define: { 'process.env.NODE_ENV': '"production"' },
		build: {
			outDir,
			emptyOutDir: true,
			target: ['chrome130', 'firefox132', 'safari18.2'],
			lib: { entry: join(dir, 'screen/index.ts'), formats: ['es'], fileName: () => 'index.js' },
			rolldownOptions: { output: { codeSplitting: false }, treeshake: { propertyReadSideEffects: false } },
		},
	});
}
