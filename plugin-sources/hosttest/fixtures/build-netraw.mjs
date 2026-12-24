// usage: node build-netraw.mjs <new output dir>   (run inside plugin-src/plugins)
import { build } from 'esbuild';
import { componentize } from '@bytecodealliance/componentize-js';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const out = path.resolve(process.argv[2]);
if (existsSync(out)) throw new Error('exists');
const wit = path.join(out, 'wit');
const builtin = 'node_modules/@bytecodealliance/jco/lib/wit/builtin/0.2.10';
for (const name of ['wasi-io', 'wasi-clocks', 'wasi-sockets']) await cp(path.join(builtin, name), path.join(wit, 'deps', name), { recursive: true });
const world = await readFile('../wit/world.wit', 'utf8');
await writeFile(path.join(wit, 'world.wit'), world.replace('world backend-plugin {', 'world backend-plugin {\n  import wasi:sockets/instance-network@0.2.10;\n  import wasi:sockets/tcp-create-socket@0.2.10;'));
await build({ entryPoints: ['../netraw/guest.ts'], outfile: path.join(out, 'bundle.js'), bundle: true, format: 'esm', platform: 'neutral', target: 'es2022', external: ['honi:*', 'wasi:*'], logLevel: 'warning' });
const { component } = await componentize({ sourcePath: path.join(out, 'bundle.js'), witPath: wit, worldName: 'backend-plugin', disableFeatures: ['http'] });
await writeFile(path.join(out, 'plugin.component.wasm'), component);
console.log('netraw', component.length);
