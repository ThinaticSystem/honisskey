// The component of the test plugin `netraw`, which also imports WASI sockets: the world of plugins has none.
// usage: node build-netraw.mjs <new output dir>   (after `pnpm install` in ../../plugins)
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { component } from '../../plugins/build.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const plugins = path.join(here, '../../plugins');

const out = path.resolve(process.argv[2]);
if (existsSync(out)) throw new Error('exists');
const wit = path.join(out, 'wit');
const builtin = path.join(plugins, 'node_modules/@bytecodealliance/jco/lib/wit/builtin/0.2.10');
await mkdir(out, { recursive: true });
for (const name of ['wasi-io', 'wasi-clocks', 'wasi-sockets']) await cp(path.join(builtin, name), path.join(wit, 'deps', name), { recursive: true });
const world = await readFile(path.join(here, '../../wit/world.wit'), 'utf8');
await writeFile(path.join(wit, 'world.wit'), world.replace('world backend-plugin {', 'world backend-plugin {\n  import wasi:sockets/instance-network@0.2.10;\n  import wasi:sockets/tcp-create-socket@0.2.10;'));
const made = await component(path.join(here, 'netraw/guest.ts'), { bundle: path.join(out, 'bundle.js'), witPath: wit, imports: ['honiplug:*', 'wasi:*'] });
await writeFile(path.join(out, 'plugin.component.wasm'), made);
console.log('netraw', made.length);
