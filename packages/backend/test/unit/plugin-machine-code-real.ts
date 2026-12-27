/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The cache of machine code with the real executor. Runs when the environment names it:
//   PLUGIN_SIDECAR_REAL        the binary built from `plugin-sidecar/`
//   PLUGIN_SIDECAR_COMPONENTS  a directory with `plain.wasm`, `loopstart.wasm` and `table200k.wasm`
//   PLUGIN_SIDECAR_BIG         a component that takes seconds to compile (about 45 MiB of code each time)

import * as assert from 'node:assert';
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import { afterAll, beforeAll, beforeEach, describe, test } from 'vitest';
import { sidecarLimitArguments } from '@/core/plugin-host/plugin-budget.js';
import { createMachineCodeCache, type CachePlaces, type ComponentToPrepare, type Preparation, type PreparationPhase } from '@/core/plugin-host/sidecar/machine-code.js';
import { bundle } from '../resources/sidecar-bundle.js';
import { PREPARING_PROCESS } from '../resources/sidecar-process.js';

const REAL = process.env.PLUGIN_SIDECAR_REAL;
const COMPONENTS = process.env.PLUGIN_SIDECAR_COMPONENTS;
const BIG = process.env.PLUGIN_SIDECAR_BIG;

const roots: string[] = [];
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));

function newRoot(): string {
	const root = fs.mkdtempSync(join(tmpdir(), 'plugin-code-real-'));
	roots.push(root);
	return root;
}

const componentAt = (path: string): ComponentToPrepare => ({ path, sha256: createHash('sha256').update(fs.readFileSync(path)).digest('hex') });
const small = (name: string) => componentAt(join(COMPONENTS!, `${name}.wasm`));
const placesIn = (root: string, more: Partial<CachePlaces> = {}): CachePlaces => ({ rootDir: '/nonexistent', cacheRoot: join(root, 'cache'), pluginsDir: join(root, 'plugins'), ...more });

/** The one version directory of a cache */
const versionOf = (places: CachePlaces) => join(places.cacheRoot, fs.readdirSync(places.cacheRoot).find(name => name.startsWith('wasmtime-'))!);
const placedIn = (places: CachePlaces): string[] => {
	if (!fs.existsSync(places.cacheRoot) || !fs.readdirSync(places.cacheRoot).some(name => name.startsWith('wasmtime-'))) return [];
	const version = versionOf(places);
	return ['code', 'record', 'tmp'].flatMap(kind => fs.existsSync(join(version, kind)) ? fs.readdirSync(join(version, kind)) : []);
};

/** The processes of the binary that compile, by their first two arguments */
function compiling(parent?: number): number[] {
	return fs.readdirSync('/proc').filter(name => /^\d+$/.test(name)).map(Number).filter(pid => {
		try {
			if (!fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').startsWith(`${REAL}\0compile\0`)) return false;
			return parent === undefined || new RegExp(`^PPid:\\s+${parent}$`, 'm').test(fs.readFileSync(`/proc/${pid}/status`, 'utf8'));
		} catch {
			return false;
		}
	});
}

/** A `compile` of its own on the same queue: resolves with how long it took to have it, then `close` lets it go */
async function takeQueue(places: CachePlaces): Promise<{ took: number; close: () => Promise<number | null> }> {
	fs.mkdirSync(places.cacheRoot, { recursive: true });
	const root = newRoot();
	fs.writeFileSync(join(root, 'empty'), '');
	const files = [fs.openSync(join(root, 'empty'), 'r'), fs.openSync(join(root, 'out'), 'w'), fs.openSync(join(places.cacheRoot, 'compile.lock'), 'a')];
	const began = performance.now();
	const child = spawn(REAL!, ['compile', '--component-fd', '3', '--output-fd', '4', '--lock-fd', '5', '--fd', '6', '--compile-threads', '1', '--load-limit-mib', '1024'],
		{ stdio: ['ignore', 'ignore', 'inherit', files[0], files[1], files[2], 'pipe'], env: {} });
	for (const file of files) fs.closeSync(file);
	const channel = (child.stdio as unknown as Duplex[])[6];
	const ended = new Promise<number | null>(done => child.once('close', code => done(code)));
	const locked = await Promise.race([
		new Promise<boolean>(done => channel.once('data', (piece: Buffer) => done(String(piece) === 'locked\n'))),
		sleep(10_000).then(() => false),
	]);
	const took = performance.now() - began;
	if (!locked) child.kill('SIGKILL');
	assert.ok(locked, 'the queue was not given');
	return { took, close: async () => { channel.end(); return await ended; } };
}

async function queueIsFree(places: CachePlaces, after: string): Promise<void> {
	const { took, close } = await takeQueue(places);
	assert.strictEqual(await close(), 3);
	assert.ok(took < 1000, `${after}: ${Math.round(took)}ms`);
}

async function prepare(cache: ReturnType<typeof createMachineCodeCache>, component: ComponentToPrepare, signal?: AbortSignal): Promise<{ result: Preparation; phases: PreparationPhase[] }> {
	const phases: PreparationPhase[] = [];
	const result = await cache.prepare(component, { signal, onProgress: phase => phases.push(phase) });
	if (result.ok) await result.code.file.close();
	return { result, phases };
}

const compilesIn = (phases: PreparationPhase[]) => phases.filter(phase => phase === 'compiling').length;

beforeEach(() => {
	if (REAL !== undefined) process.env.MISSKEY_PLUGIN_SIDECAR = REAL;
});

afterAll(() => {
	delete process.env.MISSKEY_PLUGIN_SIDECAR;
	for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

describe.runIf(REAL !== undefined && COMPONENTS !== undefined)('machine code with the real executor (skipped without PLUGIN_SIDECAR_REAL, the binary of plugin-sidecar/, and PLUGIN_SIDECAR_COMPONENTS)', () => {
	test('it is made once, with a record that fits, and `serve` said `ready` with it', async () => {
		const places = placesIn(newRoot());
		const cache = createMachineCodeCache(places);
		const component = small('plain');
		const first = await prepare(cache, component);
		assert.ok(first.result.ok, JSON.stringify(first.result));
		assert.deepStrictEqual([first.result.code.how, first.phases], ['compiled', ['queued', 'compiling', 'checking']]);
		const version = versionOf(places);
		assert.match(version, /wasmtime-52\.0\.1-[0-9a-f]{64}$/);
		const code = fs.readFileSync(join(version, 'code', `${component.sha256}.cwasm`));
		assert.strictEqual(first.result.code.sha256, createHash('sha256').update(code).digest('hex'));
		assert.strictEqual(first.result.code.bytes, code.length);
		const second = await prepare(cache, component);
		assert.ok(second.result.ok);
		assert.deepStrictEqual([second.result.code.how, second.phases], ['present', []]);
		assert.deepStrictEqual(compiling(), []);
		console.log(`real: plain ${code.length} bytes of code`);
	}, 120_000);

	test('`serve` with instances of 32 MiB and of 128 MiB read the same file of code', async () => {
		const places = placesIn(newRoot());
		const cache = createMachineCodeCache(places);
		const component = small('plain');
		const made = await cache.prepare(component);
		assert.ok(made.ok, JSON.stringify(made));
		for (const instanceMiB of [32, 128]) {
			const limits = sidecarLimitArguments(instanceMiB);
			assert.ok(limits.ok);
			const code = fs.openSync(join(versionOf(places), 'code', `${component.sha256}.cwasm`), 'r');
			const child = spawn(REAL!, ['serve', '--fd', '3', '--code-fd', '4', '--code-sha256', made.code.sha256, ...limits.args],
				{ stdio: ['ignore', 'ignore', 'inherit', 'pipe', code], env: {} });
			fs.closeSync(code);
			const channel = (child.stdio as unknown as Duplex[])[3];
			const first = await new Promise<string>(done => {
				let buffered = Buffer.alloc(0);
				channel.on('data', (piece: Buffer) => {
					buffered = Buffer.concat([buffered, piece]);
					if (buffered.length >= 4 && buffered.length >= 4 + buffered.readUInt32LE(0)) done(buffered.subarray(4, 4 + buffered.readUInt32LE(0)).toString());
				});
				child.once('close', () => done('ended'));
			});
			child.kill('SIGKILL');
			assert.strictEqual((JSON.parse(first) as { t: string }).t, 'ready', `${instanceMiB} MiB: ${first}`);
		}
		await made.code.file.close();
		// What was made for one is what the other is given
		const other = await prepare(cache, { ...component, instanceMiB: 32 });
		assert.ok(other.result.ok);
		assert.deepStrictEqual([other.result.code.how, other.result.code.sha256], ['present', made.code.sha256]);
	}, 120_000);

	test('two server processes that ask for the same component at once compile once, ten times', async () => {
		const module = await bundle('core/plugin-host/sidecar/machine-code.ts', join(newRoot(), 'machine-code.mjs'));
		const component = small('plain');
		const rounds: string[] = [];
		for (let round = 0; round < 10; round++) {
			const places = placesIn(newRoot(), {});
			const request = JSON.stringify({ places, component });
			const processes = [0, 1].map(() => spawn(process.execPath, ['--input-type=module', '-e', PREPARING_PROCESS],
				{ env: { ...process.env, C3B_BUNDLE: module, C3B_REQUEST: request }, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] }));
			const told: { phases: string[]; result: unknown }[] = processes.map(() => ({ phases: [], result: null }));
			const ready = processes.map((child, i) => new Promise<void>(done => child.on('message', (message: { ready?: boolean; phase?: string; result?: unknown }) => {
				if (message.ready) done();
				if (message.phase) told[i].phases.push(message.phase);
				if (message.result) told[i].result = message.result;
			})));
			const ended = processes.map(child => new Promise(done => child.once('exit', done)));
			await Promise.all(ready);
			for (const child of processes) child.send('go');
			await Promise.all(ended);
			const results = told.map(t => t.result as { ok: boolean; how: string; sha256: string });
			assert.ok(results.every(result => result?.ok), JSON.stringify(results));
			assert.strictEqual(results[0].sha256, results[1].sha256);
			const compiles = told.map(t => t.phases.filter(phase => phase === 'compiling').length);
			assert.strictEqual(compiles[0] + compiles[1], 1, `round ${round}: ${JSON.stringify(told)}`);
			rounds.push(told.map(t => t.phases.includes('queued') ? 'queued' : 'found').join('+'));
		}
		console.log(`real: two processes, rounds ${JSON.stringify(rounds)}`);
		// Without both asking the queue the rounds say nothing about it
		assert.ok(rounds.filter(round => round === 'queued+queued').length >= 5, JSON.stringify(rounds));
	}, 240_000);

	test('the queue is free within a second after a success, a failure, a cancellation, the deadline and a refusal', async () => {
		const root = newRoot();
		const places = placesIn(root);
		const garbage = join(root, 'garbage.wasm');
		fs.writeFileSync(garbage, 'not a component');
		await prepare(createMachineCodeCache(places), small('plain'));
		await queueIsFree(places, 'success');
		const failed = await prepare(createMachineCodeCache(places), componentAt(garbage));
		assert.ok(!failed.result.ok, 'garbage was compiled');
		await queueIsFree(places, 'failure');
		const controller = new AbortController();
		const given = await createMachineCodeCache(places).prepare(small('loopstart'), {
			signal: controller.signal, onProgress: phase => { if (phase === 'compiling') controller.abort(); },
		});
		assert.ok(!given.ok);
		assert.strictEqual(given.why, 'cancelled');
		await queueIsFree(places, 'cancellation');
		const late = await prepare(createMachineCodeCache({ ...places, times: { deadlineMs: 1 } }), small('loopstart'));
		assert.ok(!late.result.ok);
		assert.strictEqual(late.result.reason, 'compile did not end within 1ms of having the queue');
		await queueIsFree(places, 'deadline');
		await prepare(createMachineCodeCache(places), small('table200k'));
		await queueIsFree(places, 'refusal');
	}, 180_000);

	test('a component that `serve` refuses stays unusable after at most two compiles', async () => {
		const cache = createMachineCodeCache(placesIn(newRoot()));
		const component = small('table200k');
		const first = await prepare(cache, component);
		assert.ok(!first.result.ok);
		assert.strictEqual(first.result.why, 'unusable');
		assert.match(first.result.reason, /^serve ended with status 1 before `ready`: .*table/);
		assert.strictEqual(compilesIn(first.phases), 2);
		const second = await prepare(cache, component);
		assert.deepStrictEqual([second.result, second.phases], [first.result, []]);
		console.log(`real: table200k: ${first.result.reason}`);
	}, 120_000);

	test('a record or code that was damaged is never passed to `serve`: it is made again', async () => {
		const places = placesIn(newRoot());
		const component = small('plain');
		await prepare(createMachineCodeCache(places), component);
		const other = placesIn(newRoot());
		await prepare(createMachineCodeCache(other), small('loopstart'));
		const version = versionOf(places);
		const code = join(version, 'code', `${component.sha256}.cwasm`);
		const record = join(version, 'record', `${component.sha256}.json`);
		const otherCode = join(versionOf(other), 'code', `${small('loopstart').sha256}.cwasm`);
		const damages: [string, () => void][] = [
			['record removed', () => fs.rmSync(record)],
			['one bit of the code', () => { const bytes = fs.readFileSync(code); bytes[bytes.length >> 1] ^= 1; fs.writeFileSync(code, bytes); }],
			['code of another component', () => { fs.writeFileSync(`${code}.copy`, fs.readFileSync(otherCode)); fs.renameSync(`${code}.copy`, code); }],
			['record broken', () => fs.writeFileSync(record, 'null')],
		];
		const cache = createMachineCodeCache(places);
		for (const [name, damage] of damages) {
			await sleep(20);
			damage();
			const { result, phases } = await prepare(cache, component);
			assert.ok(result.ok, `${name}: ${JSON.stringify(result)}`);
			assert.deepStrictEqual([result.code.how, compilesIn(phases)], ['compiled', 1], name);
			assert.strictEqual(createHash('sha256').update(fs.readFileSync(code)).digest('hex'), result.code.sha256, name);
		}
	}, 120_000);

	test('the sweep does not begin while another process compiles, and leaves the queue file', async () => {
		const places = placesIn(newRoot(), { installed: () => [] });
		const cache = createMachineCodeCache(places);
		await prepare(cache, small('plain'));
		const temporary = join(versionOf(places), 'tmp', 'being-written.cwasm');
		fs.writeFileSync(temporary, 'x');
		const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
		fs.utimesSync(temporary, old, old);
		const inode = fs.statSync(join(places.cacheRoot, 'compile.lock')).ino;
		const other = await takeQueue(places);
		let done = false;
		const swept = cache.sweep().then(result => { done = true; return result; });
		await sleep(1500);
		assert.deepStrictEqual([done, fs.existsSync(temporary)], [false, true]);
		await other.close();
		assert.deepStrictEqual(await swept, { swept: true, reason: null });
		assert.strictEqual(fs.existsSync(temporary), false);
		assert.strictEqual(fs.statSync(join(places.cacheRoot, 'compile.lock')).ino, inode);
	}, 120_000);
});

describe.runIf(REAL !== undefined && BIG !== undefined && COMPONENTS !== undefined)('machine code with the real executor and a component that takes seconds (skipped without PLUGIN_SIDECAR_REAL, PLUGIN_SIDECAR_COMPONENTS and PLUGIN_SIDECAR_BIG)', () => {
	test('giving up while it compiles ends `compile`, places nothing and is no failure; asking again once works; nine times', async () => {
		const component = componentAt(BIG!);
		const times: { canceledMs: number; againMs: number }[] = [];
		for (let round = 0; round < 9; round++) {
			const root = newRoot();
			const places = placesIn(root);
			const cache = createMachineCodeCache(places);
			const controller = new AbortController();
			let aborted = 0;
			const result = await cache.prepare(component, {
				signal: controller.signal,
				onProgress: phase => {
					if (phase === 'compiling') setTimeout(() => { assert.strictEqual(compiling(process.pid).length, 1); aborted = performance.now(); controller.abort(); }, 100 + round * 600);
				},
			});
			assert.ok(!result.ok);
			assert.strictEqual(result.why, 'cancelled');
			const took = performance.now() - aborted;
			assert.ok(took < 2000, `${took}`);
			assert.deepStrictEqual([compiling(process.pid), placedIn(places)], [[], []]);
			const began = performance.now();
			const again = await prepare(cache, component);
			assert.ok(again.result.ok, JSON.stringify(again.result));
			assert.strictEqual(compilesIn(again.phases), 1);
			times.push({ canceledMs: Math.round(took), againMs: Math.round(performance.now() - began) });
			fs.rmSync(root, { recursive: true, force: true });
		}
		console.log(`real: cancellation nine times ${JSON.stringify(times)}`);
	}, 600_000);

	test('a server process that is killed while it compiles leaves no `compile`, and the queue is free', async () => {
		const module = await bundle('core/plugin-host/sidecar/machine-code.ts', join(newRoot(), 'machine-code.mjs'));
		const places = placesIn(newRoot());
		const server = spawn(process.execPath, ['--input-type=module', '-e', PREPARING_PROCESS],
			{ env: { ...process.env, C3B_BUNDLE: module, C3B_REQUEST: JSON.stringify({ places, component: componentAt(BIG!) }) }, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
		const compilingNow = new Promise<void>(done => server.on('message', (message: { ready?: boolean; phase?: string }) => {
			if (message.ready) server.send('go');
			if (message.phase === 'compiling') done();
		}));
		await compilingNow;
		await sleep(1000);
		assert.strictEqual(compiling(server.pid).length, 1);
		server.kill('SIGKILL');
		await sleep(2000);
		assert.deepStrictEqual(compiling(), []);
		await queueIsFree(places, 'a killed server');
		const next = await prepare(createMachineCodeCache(places), small('plain'));
		assert.ok(next.result.ok);
	}, 120_000);

	test('every thread that compiles has the lower priority, from the start', async () => {
		const places = placesIn(newRoot());
		const controller = new AbortController();
		let seen: { name: string; nice: number }[] = [];
		const result = await createMachineCodeCache(places).prepare(componentAt(BIG!), {
			signal: controller.signal,
			onProgress: phase => {
				if (phase !== 'compiling') return;
				setTimeout(() => {
					const [pid] = compiling(process.pid);
					seen = fs.readdirSync(`/proc/${pid}/task`).map(task => ({
						name: fs.readFileSync(`/proc/${pid}/task/${task}/comm`, 'utf8').trim(),
						// The 19th field of `stat`; the name before it may hold spaces
						nice: Number(fs.readFileSync(`/proc/${pid}/task/${task}/stat`, 'utf8').replace(/^.*\) /s, '').split(' ')[16]),
					}));
					controller.abort();
				}, 2000);
			},
		});
		assert.ok(!result.ok);
		const working = seen.filter(thread => thread.name !== 'parent-watch');
		console.log(`real: threads of compile ${JSON.stringify(seen)}`);
		assert.ok(working.length >= 2 && working.every(thread => thread.nice === 10), JSON.stringify(seen));
	}, 120_000);
});
