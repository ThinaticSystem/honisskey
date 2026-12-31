/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Builds the screen of a plugin: one ES module with its CSS inside, that takes from the client what shared.ts has

import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import vue from '@vitejs/plugin-vue';
import { build, type Plugin } from 'vite';

const LIBRARIES = ['vue', 'msie', 'msie/schema/zod.js', 'zod'];

/** The names that a shared module exports */
async function exportsOf(id: string): Promise<string[]> {
	// Node adds names like `module.exports`
	if (id !== 'honiplug-kit') return Object.keys(await import(id)).filter(name => /^[\w$]+$/.test(name));

	// It cannot be imported here, as it has components
	const source = readFileSync(join(import.meta.dirname, 'index.ts'), 'utf8');
	return [...source.matchAll(/^export \{ (?:default as )?(\w+) \}/gm)].map(([, name]) => name);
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

const cssInJs = (): Plugin => ({
	name: 'honiplug:css',
	enforce: 'post',
	generateBundle(_, bundle) {
		const files = Object.values(bundle);
		const styles = files.filter(file => file.type === 'asset').filter(file => file.fileName.endsWith('.css'));
		const entry = files.filter(file => file.type === 'chunk').find(file => file.isEntry)!;
		for (const { fileName, source } of styles) {
			entry.code = `{const e=document.createElement('style');e.textContent=${JSON.stringify(String(source))};document.head.append(e)}\n${entry.code}`;
			delete bundle[fileName];
		}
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
		plugins: [sharedWithClient(), vue(), cssInJs()],
		define: { 'process.env.NODE_ENV': '"production"' },
		css: { modules: { generateScopedName: `${basename(dir)}-[local]-[hash:base64:5]` } },
		build: {
			outDir,
			emptyOutDir: true,
			target: ['chrome130', 'firefox132', 'safari18.2'],
			cssCodeSplit: false,
			lib: { entry: join(dir, 'screen/index.ts'), formats: ['es'], fileName: () => 'index.js' },
			rolldownOptions: { output: { codeSplitting: false }, treeshake: { propertyReadSideEffects: false } },
		},
	});
}
