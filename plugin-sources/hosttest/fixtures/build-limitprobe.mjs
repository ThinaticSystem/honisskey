// usage: node build-limitprobe.mjs <guest.ts> <new output dir>   (run inside the directory that holds plugins' node_modules, next to ../wit)
// The guest imports some WASI interfaces by itself, so that the check can see what the host hands to a component.
import { build } from 'esbuild';
import { componentize } from '@bytecodealliance/componentize-js';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

const [guest, outArg] = process.argv.slice(2);
const out = path.resolve(outArg);
if (existsSync(out)) throw new Error('exists');
const wit = path.join(out, 'wit');
const builtin = 'node_modules/@bytecodealliance/jco/lib/wit/builtin/0.2.12';
for (const name of readdirSync(builtin)) await cp(path.join(builtin, name), path.join(wit, 'deps', name), { recursive: true });
const world = await readFile('../wit/world.wit', 'utf8');
await writeFile(path.join(wit, 'world.wit'), world);
await build({ entryPoints: [guest], outfile: path.join(out, 'bundle.js'), bundle: true, format: 'esm', platform: 'neutral', target: 'es2022', external: ['honiplug:*', 'wasi:*'], logLevel: 'warning' });
const imports = ['wasi:cli/environment', 'wasi:cli/stderr', 'wasi:cli/stdout', 'wasi:filesystem/preopens', 'wasi:random/random'].map(name => `  import ${name}@0.2.12;`).join('\n');
await writeFile(path.join(wit, 'world.wit'), world.replace('world backend-plugin {', `world backend-plugin {\n${imports}`));
const { component } = await componentize({ sourcePath: path.join(out, 'bundle.js'), witPath: wit, worldName: 'backend-plugin', disableFeatures: ['http'] });
await writeFile(path.join(out, 'plugin.component.wasm'), component);
console.log('limitprobe', component.length);
