// The server side of plugins. Run `../build.mjs`, which installs what this needs and also builds the screen side.
// usage: node build.mjs <new output dir> <plugin name...>
// Writes <out>/<name>/{manifest.json,plugin.component.wasm}: that directory is all a server needs for that side.
import { build } from 'esbuild';
import { componentize } from '@bytecodealliance/componentize-js';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));

/**
 * The component of the guest module `guest`, for the world `backend-plugin` of `witPath`. The JavaScript that goes into
 * it is written to `bundle`. `imports` are the module names the component takes from its host.
 */
export async function component(guest, { bundle, witPath = path.join(root, '../wit'), imports = ['honiplug:*'] }) {
	await build({
		entryPoints: [guest],
		outfile: bundle,
		bundle: true,
		format: 'esm',
		platform: 'neutral',
		mainFields: ['module', 'main'],
		conditions: ['import'],
		target: 'es2022',
		external: imports,
		logLevel: 'warning',
	});
	const made = await componentize({
		sourcePath: bundle,
		witPath,
		worldName: 'backend-plugin',
		// The component gets no HTTP of its own: outbound requests go through `http-out`
		disableFeatures: ['http'],
	});
	return made.component;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
	const [out, ...names] = process.argv.slice(2);
	if (!out || existsSync(out) || names.length === 0) throw new Error('give a new output directory and plugin names');

	for (const name of names) {
		const dir = path.resolve(out, name);
		await mkdir(dir, { recursive: true });
		const made = await component(path.join(root, name, 'guest/plugin.ts'), { bundle: path.resolve(out, `${name}.bundle.js`) });
		await writeFile(path.join(dir, 'plugin.component.wasm'), made);
		await copyFile(path.join(root, name, 'manifest.json'), path.join(dir, 'manifest.json'));
		console.log(name, made.length, createHash('sha256').update(made).digest('hex'));
	}
}
