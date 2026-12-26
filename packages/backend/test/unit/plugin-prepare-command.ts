/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The command that makes machine code ahead of time (boot/plugin-prepare.ts), as a process of its own: what it
// says, how it ends, and that an interrupted one leaves nothing. The last tests need the real executor:
//   PLUGIN_SIDECAR_REAL, PLUGIN_SIDECAR_BIG   as in plugin-machine-code-real.ts

import * as assert from 'node:assert';
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, test, vi } from 'vitest';
import { bundle } from '../resources/sidecar-bundle.js';
import { fakeExecutor, type Fake } from '../resources/sidecar-fake.js';
import { install } from '../resources/plugin-package.js';

const roots: string[] = [];
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));
const REAL = process.env.PLUGIN_SIDECAR_REAL;
const BIG = process.env.PLUGIN_SIDECAR_BIG;
/** A terminal of its own for the command (util-linux) */
const SCRIPT = ['/run/current-system/sw/bin/script', '/usr/bin/script'].find(path => fs.existsSync(path));
let command: string;

function newRoot(): string {
	const root = fs.mkdtempSync(join(tmpdir(), 'plugin-prepare-'));
	roots.push(root);
	return root;
}

beforeAll(async () => {
	command = await bundle('boot/plugin-prepare.ts', join(newRoot(), 'plugin-prepare.mjs'));
});

afterAll(() => {
	for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

type World = { root: string; plugins: string; fake: Fake; env: NodeJS.ProcessEnv };

/** A plugins directory with a plugin with a component, one that is only a screen, and one that cannot be read */
function world(component: string | null = null): World {
	const root = newRoot();
	const plugins = join(root, 'plugins');
	install(plugins, 'code', (dir, manifest) => {
		manifest.component = 'plugin.component.wasm';
		if (component === null) fs.writeFileSync(join(dir, 'plugin.component.wasm'), 'a component');
		else fs.copyFileSync(component, join(dir, 'plugin.component.wasm'));
	}, join(root, 'outside'));
	install(plugins, 'screen', undefined, join(root, 'outside'));
	install(plugins, 'broken', (_, manifest) => { manifest.apiVersion = 9; }, join(root, 'outside'));
	const fake = fakeExecutor(root);
	const env: NodeJS.ProcessEnv = { ...process.env, MISSKEY_PLUGINS_DIR: plugins, MISSKEY_PLUGIN_SIDECAR: fake.path };
	delete env.MISSKEY_PLUGIN_CACHE_DIR;
	delete env.INIT_CWD;
	return { root, plugins, fake, env };
}

type Ran = { status: number | null; out: string; err: string };

function start(args: string[], env: NodeJS.ProcessEnv, cwd = tmpdir()) {
	const child = spawn(process.execPath, [command, ...args], { env, cwd, stdio: ['ignore', 'pipe', 'pipe'] });
	let out = '';
	let err = '';
	child.stdout.on('data', piece => { out += piece; });
	child.stderr.on('data', piece => { err += piece; });
	const ended = new Promise<Ran>(done => child.once('close', status => done({ status, out, err })));
	return { child, ended };
}

const run = (args: string[], env: NodeJS.ProcessEnv, cwd?: string) => start(args, env, cwd).ended;
const dirs = (w: World, ...names: string[]) => names.map(name => join(w.plugins, name));
const codeIn = (cache: string) => fs.existsSync(cache) ? fs.readdirSync(cache).filter(name => name.startsWith('wasmtime-')) : [];

describe('plugin:prepare', () => {
	test('one line a plugin: made, then already there; what has no component or cannot be read is skipped', async () => {
		const w = world();
		const args = ['--cache', join(w.root, 'cache'), ...dirs(w, 'code', 'screen', 'broken', 'none')];
		const first = await run(args, w.env);
		assert.strictEqual(first.status, 0, first.err);
		assert.match(first.out, /^code: made \(4 bytes in [0-9.]+s\)\nscreen: skipped: it has no component\nbroken: skipped: invalid manifest: .*\nnone: skipped: invalid manifest: .*\n$/);
		const second = await run(args, w.env);
		assert.match(second.out, /^code: already there\n/);
		assert.strictEqual(second.status, 0);
		assert.strictEqual(w.fake.starts().filter(use => use === 'compile').length, 1);
	}, 60_000);

	test('anything unusable ends it with 1, after the others are done', async () => {
		const w = world();
		w.fake.serve('refused');
		const found = await run(['--cache', join(w.root, 'cache'), ...dirs(w, 'code', 'screen')], w.env);
		assert.strictEqual(found.status, 1);
		assert.match(found.out, /^code: unusable: serve ended with status 1 before `ready`: the table .*\nscreen: skipped: /);
	}, 60_000);

	test('the cache: `--cache`, else the environment, else beside the plugins; relative to where it was called', async () => {
		const w = world();
		const named = await run([`--cache=named`, ...dirs(w, 'code')], { ...w.env, INIT_CWD: w.root, MISSKEY_PLUGIN_CACHE_DIR: join(w.root, 'unused') });
		assert.strictEqual(named.status, 0, named.err);
		assert.strictEqual(codeIn(join(w.root, 'named')).length, 1);
		assert.strictEqual((await run([relative(w.root, dirs(w, 'code')[0])], { ...w.env, MISSKEY_PLUGIN_CACHE_DIR: join(w.root, 'environment') }, w.root)).status, 0);
		assert.strictEqual(codeIn(join(w.root, 'environment')).length, 1);
		assert.strictEqual((await run(dirs(w, 'code'), w.env)).status, 0);
		assert.strictEqual(codeIn(join(w.root, '.plugin-cache')).length, 1);
		assert.strictEqual(codeIn(join(w.root, 'unused')).length, 0);
	}, 60_000);

	test('a wrong call and a cache inside the plugins end it with 2, and nothing is started', async () => {
		const w = world();
		for (const args of [[], ['--cache'], ['--cache', join(w.root, 'c')], ['--what', ...dirs(w, 'code')], ['--cache=', ...dirs(w, 'code')]]) {
			const found = await run(args, w.env);
			assert.deepStrictEqual([found.status, found.out], [2, ''], JSON.stringify(args));
			assert.match(found.err, /^usage: /);
		}
		for (const cache of [join(w.plugins, 'cache'), join(dirs(w, 'code')[0], 'cache')]) {
			const found = await run(['--cache', cache, ...dirs(w, 'code')], w.env);
			assert.strictEqual(found.status, 2, found.out);
		}
		assert.deepStrictEqual(w.fake.starts(), []);
	}, 60_000);

	test.each<NodeJS.Signals>(['SIGINT', 'SIGTERM', 'SIGHUP'])('interrupted with %s it ends `compile`, keeps nothing and ends with 130', async signal => {
		const w = world();
		w.fake.compile('silent');
		const cache = join(w.root, 'cache');
		const { child, ended } = start(['--cache', cache, ...dirs(w, 'code', 'screen')], w.env);
		await vi.waitFor(() => assert.strictEqual(w.fake.read('compile-go'), 'go\n'), { timeout: 10_000 });
		const children = fs.readFileSync(`/proc/${child.pid}/task/${child.pid}/children`, 'utf8').trim().split(' ').map(Number);
		assert.strictEqual(children.length, 1);
		// Its standard streams are its own, not the ones of the command: what the executor sets on them would stay
		// on a terminal (Node puts back only what it knows of, and not when it is killed)
		const streamsOf = (pid: number) => [1, 2].map(fd => fs.readlinkSync(`/proc/${pid}/fd/${fd}`));
		const own = streamsOf(child.pid!);
		for (const stream of streamsOf(children[0])) assert.ok(!own.includes(stream), `${stream} is the command's`);
		child.kill(signal);
		const found = await ended;
		assert.deepStrictEqual([found.status, found.out], [130, ''], found.err);
		await sleep(500);
		assert.throws(() => process.kill(children[0], 0), { code: 'ESRCH' });
		assert.deepStrictEqual(codeIn(cache).flatMap(version => ['code', 'record', 'tmp'].flatMap(kind => fs.readdirSync(join(cache, version, kind)))), []);
	}, 60_000);

	test.runIf(SCRIPT !== undefined)('in a terminal, what runs after it can still read the terminal', async () => {
		const w = world();
		const shell = `'${process.execPath}' '${command}' --cache '${join(w.root, 'cache')}' '${dirs(w, 'code')[0]}'; echo "first=$?"; cat; echo "cat=$?"`;
		const terminal = spawn(SCRIPT!, ['-qec', shell, '/dev/null'], { env: w.env, stdio: ['pipe', 'pipe', 'pipe'] });
		let out = '';
		terminal.stdout.on('data', piece => { out += piece; });
		const ended = new Promise(done => terminal.once('close', done));
		await vi.waitFor(() => assert.match(out, /first=0/), { timeout: 20_000 });
		terminal.stdin.write('typed-line\n');
		await sleep(500);
		terminal.stdin.write('\u0004');
		await ended;
		// Once as what was typed is shown, once as `cat` writes it out
		assert.strictEqual(out.split('typed-line').length - 1, 2, out);
		assert.match(out, /cat=0/);
		assert.match(out, /code: made/);
	}, 60_000);
});

describe.runIf(REAL !== undefined && BIG !== undefined && SCRIPT !== undefined)('plugin:prepare with the real executor', () => {
	const compiling = () => fs.readdirSync('/proc').filter(name => /^\d+$/.test(name)).filter(pid => {
		try {
			return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').startsWith(`${REAL}\0compile\0`);
		} catch {
			return false;
		}
	});

	test('Ctrl-C in a terminal while it compiles leaves no `compile` and no half-made code, and the terminal reads', async () => {
		const w = world(BIG!);
		const cache = join(w.root, 'cache');
		const env = { ...w.env, MISSKEY_PLUGIN_SIDECAR: REAL };
		const shell = `trap : INT; '${process.execPath}' '${command}' --cache '${cache}' '${dirs(w, 'code')[0]}'; echo "first=$?"; cat; echo "cat=$?"`;
		const terminal = spawn(SCRIPT!, ['-qec', shell, '/dev/null'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
		let out = '';
		terminal.stdout.on('data', piece => { out += piece; });
		const ended = new Promise(done => terminal.once('close', done));
		await vi.waitFor(() => assert.strictEqual(compiling().length, 1), { timeout: 20_000 });
		await sleep(4000);
		assert.strictEqual(compiling().length, 1);
		terminal.stdin.write('\u0003');
		await vi.waitFor(() => assert.match(out, /first=130/), { timeout: 10_000 });
		assert.deepStrictEqual(compiling(), []);
		terminal.stdin.write('typed-line\n');
		await sleep(500);
		terminal.stdin.write('\u0004');
		await ended;
		assert.strictEqual(out.split('typed-line').length - 1, 2, out);
		assert.match(out, /cat=0/);
		assert.deepStrictEqual(codeIn(cache).flatMap(version => ['code', 'record', 'tmp'].flatMap(kind => fs.readdirSync(join(cache, version, kind)))), []);
	}, 120_000);
});
