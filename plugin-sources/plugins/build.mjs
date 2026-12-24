// usage: node build.mjs <new output dir> <plugin name...>   (needs ../lib = ThinaticSystem/mogomogo dae0011 for mogomogo)
// Writes <out>/<name>/{manifest.json,plugin.component.wasm}: that directory is all a server needs.
import { build } from 'esbuild';
import { componentize } from '@bytecodealliance/componentize-js';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const [out, ...names] = process.argv.slice(2);
if (!out || existsSync(out) || names.length === 0) throw new Error('give a new output directory and plugin names');

for (const name of names) {
	const dir = path.resolve(out, name);
	await mkdir(dir, { recursive: true });
	const bundle = path.resolve(out, `${name}.bundle.js`);
	await build({
		entryPoints: [path.join(root, name, 'guest/plugin.ts')],
		outfile: bundle,
		bundle: true,
		format: 'esm',
		platform: 'neutral',
		mainFields: ['module', 'main'],
		conditions: ['import'],
		target: 'es2022',
		external: ['honi:*'],
		logLevel: 'warning',
	});
	const { component } = await componentize({
		sourcePath: bundle,
		witPath: path.join(root, '../wit'),
		worldName: 'backend-plugin',
		// The component gets no HTTP of its own: outbound requests go through `http-out`
		disableFeatures: ['http'],
	});
	await writeFile(path.join(dir, 'plugin.component.wasm'), component);
	await copyFile(path.join(root, name, 'manifest.json'), path.join(dir, 'manifest.json'));
	console.log(name, component.length, createHash('sha256').update(component).digest('hex'));
}
