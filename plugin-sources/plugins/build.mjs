// The server side of plugins. Run `../build.mjs`, which installs what this needs and also builds the screen side.
// usage: node build.mjs [--adapter <plugin name>=<dir>]... <new output dir> <plugin name...>
// Writes <out>/<name>/{manifest.json,plugin.component.wasm}: that directory is all a server needs for that side.
// `--adapter` builds a plugin with parts of someone else's: a module in <dir> takes the place of the module of the
// same name in the plugin's `guest/`, and <dir>/manifest.patch.json (a JSON Merge Patch, RFC 7386) says what differs
// in the manifest.
import { build } from 'esbuild';
import { componentize } from '@bytecodealliance/componentize-js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const root = path.dirname(fileURLToPath(import.meta.url));

const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);

/** JSON Merge Patch (RFC 7386): objects are merged, null removes, anything else replaces */
function mergePatch(target, patch) {
	if (!isObject(patch)) return patch;

	const merged = isObject(target) ? { ...target } : {};
	for (const [key, value] of Object.entries(patch)) {
		if (value === null) delete merged[key];
		else merged[key] = mergePatch(merged[key], value);
	}

	return merged;
}

/** An esbuild plugin: a module of `guestDir` that `adapterDir` has too is read from there. Adds its name to `taken` */
const replacing = (guestDir, adapterDir, taken) => ({
	name: 'adapter',
	setup(esbuild) {
		esbuild.onResolve({ filter: /^\.\.?\// }, ({ path: imported, resolveDir }) => {
			const wanted = path.resolve(resolveDir, imported);
			const other = path.join(adapterDir, path.basename(wanted));
			if (path.dirname(wanted) !== guestDir || !existsSync(other)) return undefined;
			taken.push(path.basename(wanted));

			return { path: other };
		});
	},
});

/**
 * The component of the guest module `guest`, for the world `backend-plugin` of `witPath`. The JavaScript that goes into
 * it is written to `bundle`. `imports` are the module names the component takes from its host.
 */
export async function component(guest, { bundle, witPath = path.join(root, '../wit'), imports = ['honiplug:*'], plugins = [] }) {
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
		// A module from outside this directory gets the same libraries
		nodePaths: [path.join(root, 'node_modules')],
		plugins,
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
	const { values, positionals: [out, ...names] } = parseArgs({
		options: { adapter: { type: 'string', multiple: true, default: [] } },
		allowPositionals: true,
	});
	if (!out || existsSync(out) || names.length === 0) throw new Error('give a new output directory and plugin names');

	const adapters = new Map(values.adapter.map(given => {
		const [, name, dir] = /^([^=]+)=(.+)$/.exec(given) ?? [];
		if (!names.includes(name) || !existsSync(dir)) throw new Error(`--adapter takes <name of a built plugin>=<existing directory>: ${given}`);
		return [name, path.resolve(dir)];
	}));

	for (const name of names) {
		const dir = path.resolve(out, name);
		await mkdir(dir, { recursive: true });
		const guest = path.join(root, name, 'guest');
		const adapter = adapters.get(name);
		const taken = [];

		const made = await component(path.join(guest, 'plugin.ts'), {
			bundle: path.resolve(out, `${name}.bundle.js`),
			plugins: adapter === undefined ? [] : [replacing(guest, adapter, taken)],
		});

		await writeFile(path.join(dir, 'plugin.component.wasm'), made);
		const manifest = await readFile(path.join(root, name, 'manifest.json'), 'utf8');
		const patch = adapter === undefined ? null : path.join(adapter, 'manifest.patch.json');
		const patched = patch !== null && existsSync(patch);
		if (adapter !== undefined && taken.length === 0 && !patched) throw new Error(`nothing in ${adapter} is used by ${name}`);

		const written = patched
			? `${JSON.stringify(mergePatch(JSON.parse(manifest), JSON.parse(await readFile(patch, 'utf8'))), null, 2)}\n`
			: manifest;
		await writeFile(path.join(dir, 'manifest.json'), written);
		console.log(name, made.length, createHash('sha256').update(made).digest('hex'), ...taken);
	}
}
