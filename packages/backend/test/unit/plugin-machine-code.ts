/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The cache of machine code with a stand-in for the executor: what counts as written, what is placed and given
// out, and what is thrown away. What the real executor does with it is in plugin-machine-code-real.ts.

import * as assert from 'node:assert';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, test } from 'vitest';
import { sidecarCompileArguments, sidecarLimitArguments } from '@/core/plugin-host/plugin-budget.js';
import { createMachineCodeCache, pluginCacheRoot, type CachePlaces, type ComponentToPrepare, type MachineCode, type Preparation, type PreparationPhase } from '@/core/plugin-host/sidecar/machine-code.js';
import { availableParallelism } from 'node:os';
import { COMPATIBILITY, fakeExecutor, type CompileMode, type Fake } from '../resources/sidecar-fake.js';

const roots: string[] = [];
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));
const DAY = 24 * 60 * 60 * 1000;
const VERSION = `wasmtime-52.0.1-${COMPATIBILITY}`;

function newRoot(): string {
	const root = fs.mkdtempSync(join(tmpdir(), 'plugin-code-'));
	roots.push(root);
	return root;
}

type World = { root: string; cacheRoot: string; fake: Fake; component: ComponentToPrepare; places: CachePlaces; version: string };

function component(root: string, content = 'a component'): ComponentToPrepare {
	const path = join(root, `${createHash('sha256').update(content).digest('hex').slice(0, 8)}.wasm`);
	fs.writeFileSync(path, content);
	return { path, sha256: createHash('sha256').update(content).digest('hex') };
}

function world(more: Partial<CachePlaces> = {}, compatibilities?: string[]): World {
	const root = newRoot();
	const fake = fakeExecutor(root, compatibilities);
	process.env.MISSKEY_PLUGIN_SIDECAR = fake.path;
	const cacheRoot = join(root, 'cache');
	const places: CachePlaces = { rootDir: '/nonexistent', cacheRoot, pluginsDir: join(root, 'plugins'), availableMiB: () => 4000, ...more };
	return { root, cacheRoot, fake, component: component(root), places, version: join(cacheRoot, VERSION) };
}

function ok(result: Preparation): MachineCode {
	assert.ok(result.ok, result.ok ? '' : `${result.why}: ${result.reason}`);
	return result.code;
}

async function closed(result: Preparation): Promise<MachineCode> {
	const code = ok(result);
	await code.file.close();
	return code;
}

const compiles = (fake: Fake) => fake.starts().filter(use => use === 'compile').length;
const temporaries = (w: World) => fs.existsSync(join(w.version, 'tmp')) ? fs.readdirSync(join(w.version, 'tmp')) : [];
const placed = (w: World) => ['code', 'record'].flatMap(kind => fs.existsSync(join(w.version, kind)) ? fs.readdirSync(join(w.version, kind)) : []).sort();

function nothingPlaced(w: World): void {
	assert.deepStrictEqual([placed(w), temporaries(w)], [[], []]);
}

const phases = () => {
	const seen: PreparationPhase[] = [];
	return { seen, onProgress: (phase: PreparationPhase) => { seen.push(phase); } };
};

afterEach(() => {
	delete process.env.MISSKEY_PLUGIN_SIDECAR;
});

afterAll(() => {
	for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

describe('machine code: made and kept', () => {
	test('it is made, checked, placed with a record, and given again without compiling', async () => {
		const w = world();
		const cache = createMachineCodeCache(w.places);
		const first = phases();
		const made = ok(await cache.prepare(w.component, { onProgress: first.onProgress }));
		assert.deepStrictEqual([made.how, made.compatibility, made.bytes, made.sha256], ['compiled', COMPATIBILITY, 4, createHash('sha256').update('code').digest('hex')]);
		assert.strictEqual((await made.file.readFile('utf8')), 'code');
		await made.file.close();
		assert.deepStrictEqual(first.seen, ['queued', 'compiling', 'checking']);
		const record = JSON.parse(fs.readFileSync(join(w.version, 'record', `${w.component.sha256}.json`), 'utf8'));
		assert.deepStrictEqual([record.sha256, record.bytes], [made.sha256, 4]);
		assert.ok(!Number.isNaN(Date.parse(record.createdAt)));
		const limits = sidecarLimitArguments();
		assert.ok(limits.ok);
		assert.deepStrictEqual(record.checked, limits.args);
		assert.strictEqual(fs.statSync(w.cacheRoot).mode & 0o777, 0o700);
		for (const path of [`code/${w.component.sha256}.cwasm`, `record/${w.component.sha256}.json`]) {
			assert.strictEqual(fs.statSync(join(w.version, path)).mode & 0o777, 0o600);
		}
		assert.strictEqual(fs.statSync(join(w.cacheRoot, 'compile.lock')).mode & 0o777, 0o600);
		assert.deepStrictEqual(temporaries(w), []);
		const second = phases();
		const again = await closed(await cache.prepare(w.component, { onProgress: second.onProgress }));
		assert.deepStrictEqual([again.how, again.sha256, second.seen], ['present', made.sha256, []]);
		assert.strictEqual(compiles(w.fake), 1);
	});

	test('the children get no environment, `compile` the arguments of the table, `serve` the limits of production and no frame', async () => {
		const w = world();
		process.env.C3B_NOT_FOR_THE_BINARY = 'set';
		try {
			await closed(await createMachineCodeCache(w.places).prepare({ ...w.component, instanceMiB: 64 }));
		} finally {
			delete process.env.C3B_NOT_FOR_THE_BINARY;
		}
		for (const use of ['compile', 'serve']) {
			const environment = w.fake.read(`${use}-environment`)!;
			assert.ok(!/C3B_NOT_FOR_THE_BINARY|HOME=|MISSKEY/.test(environment), environment);
		}
		assert.strictEqual(w.fake.read('compile-arguments')!.trim(),
			`compile --component-fd 3 --output-fd 4 --lock-fd 5 --fd 6 ${sidecarCompileArguments(availableParallelism()).join(' ')}`);
		const limits = sidecarLimitArguments(64);
		assert.ok(limits.ok);
		const sha256 = createHash('sha256').update('code').digest('hex');
		assert.strictEqual(w.fake.read('serve-arguments')!.trim(), `serve --fd 3 --code-fd 4 --code-sha256 ${sha256} ${limits.args.join(' ')}`);
		assert.strictEqual(w.fake.read('compile-go'), 'go\n');
		assert.strictEqual(w.fake.read('serve-received'), null);
	});

	test.each<[CompileMode, RegExp]>([
		['exit1', /^compile ended with status 1: no such export$/],
		['exit101', /^compile ended with status 101/],
		['signal', /^compile ended by SIGTERM/],
		['exit3', /^compile ended with status 3/],
		['exit0-early', /^compile ended with status 0/],
		['empty', /^compile ended with status 0 and wrote nothing$/],
		['not-locked', /^compile did not say that it has the queue$/],
	])('nothing is written when `compile` is `%s`', async (mode, reason) => {
		const w = world();
		w.fake.compile(mode);
		const cache = createMachineCodeCache(w.places);
		const result = await cache.prepare(w.component);
		assert.ok(!result.ok);
		assert.strictEqual(result.why, 'unusable');
		assert.match(result.reason, reason);
		nothingPlaced(w);
		assert.ok(!w.fake.starts().includes('serve'));
		// Nothing of the failure is kept: the next request starts again
		w.fake.compile('ok');
		assert.strictEqual((await closed(await cache.prepare(w.component))).how, 'compiled');
	});

	test('a `compile` that says nothing after `locked` is ended at the deadline', async () => {
		const w = world({ times: { deadlineMs: 500 } });
		w.fake.compile('silent');
		const began = performance.now();
		const result = await createMachineCodeCache(w.places).prepare(w.component);
		const took = performance.now() - began;
		assert.ok(!result.ok);
		assert.deepStrictEqual([result.why, result.reason], ['unusable', 'compile did not end within 500ms of having the queue']);
		assert.ok(took >= 450 && took < 5000, `${took}`);
		nothingPlaced(w);
	}, 30_000);

	test.each<[string, string, RegExp]>([
		['does not say `ready` in time', 'silent', /^serve did not say `ready` within 500ms$/],
		['says `ready` with another compatibility', 'other-compatibility', /another compatibility/],
		['says something else first', 'not-ready', /^the first frame of serve is not `ready`$/],
	])('nothing is placed when the checking `serve` %s', async (_, mode, reason) => {
		const w = world({ times: { checkDeadlineMs: 500 } });
		w.fake.serve(mode as never);
		const cache = createMachineCodeCache(w.places);
		const result = await cache.prepare(w.component);
		assert.ok(!result.ok);
		assert.match(result.reason, reason);
		nothingPlaced(w);
		w.fake.serve('ready');
		await closed(await cache.prepare(w.component));
	}, 30_000);

	test('a `serve` that ends before `ready` is compiled for once more, and then the component stays unusable with the reason', async () => {
		const w = world();
		w.fake.serve('refused');
		const cache = createMachineCodeCache(w.places);
		const first = await cache.prepare(w.component);
		assert.ok(!first.ok);
		assert.deepStrictEqual([first.why, first.reason], ['unusable', 'serve ended with status 1 before `ready`: the table has 200000 elements, the limit is 100000']);
		assert.strictEqual(compiles(w.fake), 2);
		nothingPlaced(w);
		w.fake.serve('ready');
		assert.deepStrictEqual(await cache.prepare(w.component), first);
		assert.strictEqual(compiles(w.fake), 2);
		// Another limit is another verdict
		await closed(await cache.prepare({ ...w.component, instanceMiB: 64 }));
	});

	test('with less memory than the table says, `go` is not written; it is worth trying later', async () => {
		let free = 599;
		const w = world({ availableMiB: () => free });
		const cache = createMachineCodeCache(w.places);
		const result = await cache.prepare(w.component);
		assert.ok(!result.ok);
		assert.deepStrictEqual([result.why, result.reason], ['waitingForMemory', 'less than 600 MiB of memory is available']);
		assert.strictEqual(w.fake.read('compile-go'), null);
		nothingPlaced(w);
		free = 600;
		await closed(await cache.prepare(w.component));
	});

	test('a component that changed since it was approved is not compiled', async () => {
		const w = world();
		fs.writeFileSync(w.component.path, 'another component');
		const result = await createMachineCodeCache(w.places).prepare(w.component);
		assert.ok(!result.ok);
		assert.match(result.reason, /changed on disk since it was approved/);
		assert.strictEqual(compiles(w.fake), 0);
		nothingPlaced(w);
	});

	test('a cache inside the plugins directory, a sha256 that is none, and a missing executor are refused', async () => {
		const w = world();
		const inside = await createMachineCodeCache({ ...w.places, pluginsDir: w.root }).prepare(w.component);
		assert.ok(!inside.ok);
		assert.strictEqual(inside.reason, 'the plugin cache directory must be outside the plugins directory');
		const unnamed = await createMachineCodeCache(w.places).prepare({ ...w.component, sha256: '../../x' });
		assert.ok(!unnamed.ok);
		process.env.MISSKEY_PLUGIN_SIDECAR = '/nonexistent/executor';
		const missing = await createMachineCodeCache(w.places).prepare(w.component);
		assert.ok(!missing.ok);
		assert.strictEqual(missing.reason, 'the executor is missing: there is no file there');
		assert.deepStrictEqual(w.fake.starts(), []);
	});
});

describe('machine code: things that go wrong around the children', () => {
	test('code that never fits its record is a reason after two compiles, not a compile without end', async () => {
		// The same for a disk that gives a file another number after it was renamed
		const w = world({ times: { recordBytes: 10 } });
		const result = await createMachineCodeCache(w.places).prepare(w.component, { signal: AbortSignal.timeout(10_000) });
		assert.ok(!result.ok);
		assert.deepStrictEqual([result.why, result.reason], ['unusable', 'the machine code that was placed does not fit its record']);
		assert.strictEqual(w.fake.starts().filter(use => use === 'compile').length, 2);
	}, 30_000);

	test('a binary that cannot be started for `compile` is a reason, and leaves no listener', async () => {
		const w = world();
		w.fake.vanishAfterTwoDescribes();
		const before = process.listenerCount('exit');
		const result = await createMachineCodeCache(w.places).prepare(w.component);
		assert.ok(!result.ok);
		assert.match(result.reason, /^compile was not started: .*ENOENT/);
		nothingPlaced(w);
		await sleep(200);
		assert.strictEqual(process.listenerCount('exit'), before);
	}, 30_000);

	test('a listener of progress that throws does not change the preparation', async () => {
		const warned: string[] = [];
		const w = world({ warn: message => warned.push(message) });
		const cache = createMachineCodeCache(w.places);
		const [first, second] = await Promise.all([
			cache.prepare(w.component, { onProgress: () => { throw new Error('a listener fails'); } }),
			cache.prepare(w.component),
		]);
		await closed(first);
		await closed(second);
		assert.strictEqual(warned.length, 3);
	});
});

describe('machine code: what does not fit its record is made again', () => {
	const flip = (path: string) => {
		const bytes = fs.readFileSync(path);
		bytes[0] ^= 1;
		fs.writeFileSync(path, bytes);
	};

	test.each<[string, (w: World) => void]>([
		['the record is removed', w => fs.rmSync(join(w.version, 'record', `${w.component.sha256}.json`))],
		['one bit of the code is changed', w => flip(join(w.version, 'code', `${w.component.sha256}.cwasm`))],
		['the code is that of another component', w => {
			const path = join(w.version, 'code', `${w.component.sha256}.cwasm`);
			fs.writeFileSync(`${path}.other`, 'edoc');
			fs.renameSync(`${path}.other`, path);
		}],
		['the code is cut', w => fs.truncateSync(join(w.version, 'code', `${w.component.sha256}.cwasm`), 3)],
		['the record is not JSON', w => fs.writeFileSync(join(w.version, 'record', `${w.component.sha256}.json`), '{')],
		['the record has no sha256', w => fs.writeFileSync(join(w.version, 'record', `${w.component.sha256}.json`), '{"bytes":4}')],
		['the code is a link', w => {
			const path = join(w.version, 'code', `${w.component.sha256}.cwasm`);
			fs.renameSync(path, `${path}.moved`);
			fs.symlinkSync(`${path}.moved`, path);
		}],
	])('%s', async (_, damage) => {
		const w = world();
		const cache = createMachineCodeCache(w.places);
		await closed(await cache.prepare(w.component));
		// The time of a file has a grain: what is written later has a later one
		await sleep(20);
		damage(w);
		const again = await closed(await cache.prepare(w.component));
		assert.deepStrictEqual([again.how, compiles(w.fake)], ['compiled', 2]);
		assert.strictEqual((await closed(await cache.prepare(w.component))).how, 'present');
	});
});

describe('machine code: several requests, and giving up', () => {
	test('requests for the same component at once compile once, and each has a file of its own', async () => {
		const w = world();
		w.fake.compile('slow');
		const cache = createMachineCodeCache(w.places);
		const watched = [phases(), phases(), phases()];
		const results = await Promise.all(watched.map(p => cache.prepare(w.component, { onProgress: p.onProgress })));
		const codes = results.map(ok);
		assert.strictEqual(compiles(w.fake), 1);
		assert.strictEqual(new Set(codes.map(code => code.file.fd)).size, 3);
		for (const p of watched) assert.deepStrictEqual(p.seen, ['queued', 'compiling', 'checking']);
		for (const code of codes) await code.file.close();
	});

	test('one that gives up does not end what another waits for', async () => {
		const w = world();
		w.fake.compile('slow');
		const cache = createMachineCodeCache(w.places);
		const controller = new AbortController();
		const given = cache.prepare(w.component, { signal: controller.signal });
		const kept = cache.prepare(w.component);
		setTimeout(() => controller.abort(), 100);
		const first = await given;
		assert.ok(!first.ok);
		assert.strictEqual(first.why, 'cancelled');
		await closed(await kept);
		assert.strictEqual(compiles(w.fake), 1);
	});

	test('when the last one gives up `compile` ends, nothing is placed, and it is not a failure', async () => {
		const w = world();
		w.fake.compile('silent');
		const cache = createMachineCodeCache(w.places);
		const controllers = [new AbortController(), new AbortController()];
		const requests = controllers.map(c => cache.prepare(w.component, { signal: c.signal }));
		await sleep(300);
		const began = performance.now();
		controllers[0].abort();
		controllers[1].abort();
		for (const result of await Promise.all(requests)) {
			assert.ok(!result.ok);
			assert.strictEqual(result.why, 'cancelled');
		}
		assert.ok(performance.now() - began < 2000);
		nothingPlaced(w);
		w.fake.compile('ok');
		assert.strictEqual((await closed(await cache.prepare(w.component))).how, 'compiled');
	}, 30_000);

	test('a request given up before it starts starts nothing', async () => {
		const w = world();
		const result = await createMachineCodeCache(w.places).prepare(w.component, { signal: AbortSignal.abort() });
		assert.ok(!result.ok);
		assert.strictEqual(result.why, 'cancelled');
		assert.deepStrictEqual(w.fake.starts(), []);
	});

	test('giving up while the `serve` checks ends it and places nothing', async () => {
		const w = world();
		w.fake.serve('silent');
		const controller = new AbortController();
		const request = createMachineCodeCache(w.places).prepare(w.component, {
			signal: controller.signal,
			onProgress: phase => { if (phase === 'checking') setTimeout(() => controller.abort(), 200); },
		});
		const result = await request;
		assert.ok(!result.ok);
		assert.strictEqual(result.why, 'cancelled');
		nothingPlaced(w);
	}, 30_000);
});

describe('machine code: `serve` failed with what was given out', () => {
	test('the first time it is put aside and made again, the second time it stays unusable', async () => {
		const w = world();
		const cache = createMachineCodeCache(w.places);
		const first = await closed(await cache.prepare(w.component));
		const again = await closed(await cache.serveFailed(w.component, first, 'SIGSEGV'));
		assert.deepStrictEqual([again.how, compiles(w.fake)], ['compiled', 2]);
		assert.deepStrictEqual(placed(w), [`${w.component.sha256}.cwasm`, `${w.component.sha256}.cwasm.aside`, `${w.component.sha256}.json`, `${w.component.sha256}.json.aside`]);
		const second = await cache.serveFailed(w.component, again, 'SIGSEGV again');
		assert.ok(!second.ok);
		assert.deepStrictEqual([second.why, second.reason], ['unusable', 'SIGSEGV again']);
		assert.deepStrictEqual(await cache.prepare(w.component), second);
		assert.strictEqual(compiles(w.fake), 2);
		// Still one aside: nothing piles up
		assert.strictEqual(placed(w).length, 4);
	});

	test('several reports of one code at once are one failure', async () => {
		const w = world();
		const cache = createMachineCodeCache(w.places);
		const first = await closed(await cache.prepare(w.component));
		const results = await Promise.all([1, 2, 3].map(() => cache.serveFailed(w.component, first, 'SIGSEGV')));
		for (const result of results) await closed(result);
		assert.strictEqual(compiles(w.fake), 2);
	});

	test('a report of code that was made again meanwhile moves nothing', async () => {
		const w = world();
		const cache = createMachineCodeCache(w.places);
		await closed(await cache.prepare(w.component));
		const again = await closed(await cache.serveFailed(w.component, { sha256: 'e'.repeat(64) }, 'an older one'));
		assert.deepStrictEqual([again.how, compiles(w.fake), placed(w).length], ['present', 1, 2]);
	});
});

describe('machine code: the sweep', () => {
	const old = (path: string, days: number) => {
		const at = new Date(Date.now() - days * DAY);
		fs.utimesSync(path, at, at);
	};
	const file = (path: string, days: number) => {
		fs.mkdirSync(join(path, '..'), { recursive: true });
		fs.writeFileSync(path, 'x');
		old(path, days);
	};
	const directory = (path: string, days: number) => {
		fs.mkdirSync(path, { recursive: true });
		old(path, days);
	};

	test('keeps every current version, the queue, what is not ours, fresh temporaries and installed code', async () => {
		const second = 'd'.repeat(64);
		const installed = component(newRoot(), 'installed').sha256;
		const w = world({ installed: () => [installed] }, [COMPATIBILITY, second]);
		const at = (name: string) => join(w.cacheRoot, name);
		const gone = `wasmtime-51.0.0-${'a'.repeat(64)}`;
		const recent = `wasmtime-51.0.0-${'b'.repeat(64)}`;
		for (const name of [VERSION, `wasmtime-52.0.1-${second}`]) directory(at(name), 30);
		directory(at(gone), 8);
		directory(at(recent), 6);
		directory(at('jco-transpile-0.25.0'), 30);
		directory(join(w.root, 'elsewhere'), 30);
		fs.symlinkSync(join(w.root, 'elsewhere'), at(`wasmtime-50.0.0-${'e'.repeat(64)}`));
		file(at(`${VERSION}/tmp/old.cwasm`), 2);
		file(at(`${VERSION}/tmp/fresh.cwasm`), 0);
		file(at(`${recent}/tmp/old.json`), 2);
		const unused = 'f'.repeat(64);
		const lately = '1'.repeat(64);
		file(at(`${VERSION}/code/${installed}.cwasm`), 30);
		file(at(`${VERSION}/record/${installed}.json`), 30);
		file(at(`${VERSION}/code/${unused}.cwasm`), 30);
		file(at(`${VERSION}/record/${unused}.json`), 8);
		file(at(`${VERSION}/code/${unused}.cwasm.aside`), 30);
		file(at(`${VERSION}/code/${lately}.cwasm`), 30);
		file(at(`${VERSION}/record/${lately}.json`), 6);
		file(at('compile.lock'), 60);
		old(at(VERSION), 30);
		const before = fs.statSync(at('compile.lock')).ino;
		const cache = createMachineCodeCache(w.places);
		assert.deepStrictEqual(await cache.sweep(), { swept: true, reason: null });
		assert.strictEqual(compiles(w.fake), 1);
		assert.strictEqual(w.fake.read('compile-go'), null);
		assert.deepStrictEqual(fs.readdirSync(w.cacheRoot).sort(), [
			'compile.lock', 'jco-transpile-0.25.0', VERSION, `wasmtime-52.0.1-${second}`, recent, `wasmtime-50.0.0-${'e'.repeat(64)}`,
		].sort());
		assert.strictEqual(fs.statSync(at('compile.lock')).ino, before);
		assert.ok(fs.existsSync(join(w.root, 'elsewhere')));
		assert.deepStrictEqual(temporaries(w), ['fresh.cwasm']);
		assert.deepStrictEqual(fs.readdirSync(at(`${recent}/tmp`)), []);
		assert.deepStrictEqual(placed(w), [`${installed}.cwasm`, `${installed}.json`, `${lately}.cwasm`, `${lately}.json`].sort());
		// An installed component is marked as used, so that it is kept for as long again once it is gone
		assert.ok(Date.now() - fs.statSync(at(`${VERSION}/record/${installed}.json`)).mtimeMs < DAY);
	});

	test('it is done while the queue is held, before `go`, on the way to compiling', async () => {
		const w = world({ installed: () => [] });
		file(join(w.version, 'tmp/old.cwasm'), 2);
		file(join(w.version, `code/${'f'.repeat(64)}.cwasm`), 8);
		await closed(await createMachineCodeCache(w.places).prepare(w.component));
		assert.deepStrictEqual(temporaries(w), []);
		assert.strictEqual(placed(w).filter(name => name.startsWith('f')).length, 0);
	});

	test('without knowing what is installed no code is removed', async () => {
		const w = world();
		file(join(w.version, `code/${'f'.repeat(64)}.cwasm`), 30);
		assert.deepStrictEqual(await createMachineCodeCache(w.places).sweep(), { swept: true, reason: null });
		assert.strictEqual(placed(w).length, 1);
	});
});


describe('machine code: what the directories must be, and what is left alone', () => {
	const old = (path: string, days = 30) => { const when = new Date(Date.now() - days * DAY); fs.lutimesSync(path, when, when); };
	const put = (path: string, days = 30) => { fs.mkdirSync(join(path, '..'), { recursive: true }); fs.writeFileSync(path, 'x'); old(path, days); };
	const reasonOfPrepare = async (places: CachePlaces, what: ComponentToPrepare) => {
		const result = await createMachineCodeCache(places).prepare(what);
		assert.ok(!result.ok);
		return result.reason;
	};

	test.each(['tmp', 'code', 'record'])('a `%s` that is a link is not looked into, by `sweep` and by `prepare`', async kind => {
		const w = world({ installed: () => [] });
		const outside = join(w.root, 'outside');
		const names = [`${'a'.repeat(64)}.cwasm`, 'old-file', 'old-directory/inside'];
		for (const name of names) put(join(outside, name));
		old(join(outside, 'old-directory'));
		fs.mkdirSync(w.version, { recursive: true });
		fs.symlinkSync(outside, join(w.version, kind));
		const cache = createMachineCodeCache(w.places);
		await cache.sweep();
		const result = await cache.prepare(w.component);
		if (result.ok) await result.code.file.close();
		assert.deepStrictEqual(names.map(name => fs.existsSync(join(outside, name))), [true, true, true]);
	});

	test('a cache root that leads into the plugins by a link is refused', async () => {
		const w = world();
		fs.mkdirSync(join(w.places.pluginsDir, 'inner'), { recursive: true });
		fs.symlinkSync(join(w.places.pluginsDir, 'inner'), join(w.root, 'link'));
		assert.strictEqual(await reasonOfPrepare({ ...w.places, cacheRoot: join(w.root, 'link/cache') }, w.component), 'the plugin cache directory must be outside the plugins directory');
		assert.deepStrictEqual(w.fake.starts(), []);
	});

	test('a name that begins with two dots inside the plugins is inside them', async () => {
		const w = world();
		assert.strictEqual(await reasonOfPrepare({ ...w.places, cacheRoot: join(w.places.pluginsDir, '..cache') }, w.component), 'the plugin cache directory must be outside the plugins directory');
	});

	test('a cache root that others can write into is refused, and a version directory too, whatever it holds', async () => {
		const w = world();
		fs.mkdirSync(w.cacheRoot);
		fs.chmodSync(w.cacheRoot, 0o777);
		assert.match(await reasonOfPrepare(w.places, w.component), /^others can write into /);
		assert.deepStrictEqual(w.fake.starts(), []);
		fs.chmodSync(w.cacheRoot, 0o700);
		await closed(await createMachineCodeCache(w.places).prepare(w.component));
		for (const path of [w.version, join(w.version, 'code'), join(w.version, 'record')]) {
			fs.chmodSync(path, 0o770);
			assert.match(await reasonOfPrepare(w.places, w.component), /^others can write into /, path);
			fs.chmodSync(path, 0o700);
		}
		await closed(await createMachineCodeCache(w.places).prepare(w.component));
	});

	test('code and record renamed to another component together are made again', async () => {
		const w = world();
		const cache = createMachineCodeCache(w.places);
		await closed(await cache.prepare(w.component));
		const other = component(w.root, 'another component');
		for (const [kind, extension] of [['code', 'cwasm'], ['record', 'json']]) {
			fs.renameSync(join(w.version, kind, `${w.component.sha256}.${extension}`), join(w.version, kind, `${other.sha256}.${extension}`));
		}
		assert.strictEqual((await closed(await cache.prepare(other))).how, 'compiled');
		assert.strictEqual(compiles(w.fake), 2);
	});

	test('a record without the name of its component or version is not used', async () => {
		const w = world();
		const cache = createMachineCodeCache(w.places);
		await closed(await cache.prepare(w.component));
		const path = join(w.version, 'record', `${w.component.sha256}.json`);
		const kept = JSON.parse(fs.readFileSync(path, 'utf8')) as Record<string, unknown>;
		for (const left of ['component', 'version']) {
			const record = { ...kept };
			delete record[left];
			fs.writeFileSync(path, JSON.stringify(record));
			assert.strictEqual((await closed(await cache.prepare(w.component))).how, 'compiled', left);
		}
	});

	test('what is used is marked so: before the queue is waited for, when found, and by who runs the code', async () => {
		const w = world();
		const cache = createMachineCodeCache(w.places);
		const record = join(w.version, 'record', `${w.component.sha256}.json`);
		const age = (path: string) => Date.now() - fs.statSync(path).mtimeMs;
		const code = await closed(await cache.prepare(w.component));
		old(w.version, 8);
		old(record, 8);
		await closed(await cache.prepare(w.component));
		assert.ok(age(w.version) < DAY && age(record) < DAY);
		old(w.version, 8);
		old(record, 8);
		await code.markUsed();
		assert.ok(age(w.version) < DAY && age(record) < DAY);
		// A directory of this version is new again before `compile` waits for the queue
		old(w.version, 8);
		fs.rmSync(record);
		w.fake.compile('silent');
		const controller = new AbortController();
		await cache.prepare(w.component, { signal: controller.signal, onProgress: phase => { if (phase === 'queued') controller.abort(); } });
		assert.ok(age(w.version) < DAY);
	}, 30_000);

	test('a checking `serve` that was killed by another is not counted, and worth trying later', async () => {
		const w = world();
		w.fake.serve('killed');
		const cache = createMachineCodeCache(w.places);
		for (let i = 0; i < 3; i++) {
			const result = await cache.prepare(w.component);
			assert.ok(!result.ok);
			assert.strictEqual(result.why, 'waitingForMemory');
			assert.match(result.reason, /^serve ended by SIGKILL before `ready`/);
		}
		w.fake.serve('ready');
		await closed(await cache.prepare(w.component));
	}, 30_000);

	test('one removal that fails does not stop the rest of a sweep', async () => {
		const warned: string[] = [];
		const w = world({ warn: message => warned.push(message), installed: () => [] });
		const first = join(w.cacheRoot, `wasmtime-1.0.0-${'a'.repeat(64)}`);
		const second = join(w.cacheRoot, `wasmtime-2.0.0-${'a'.repeat(64)}`);
		put(join(first, 'locked/inside'));
		put(join(second, 'file'));
		fs.chmodSync(join(first, 'locked'), 0o500);
		old(first);
		old(second);
		try {
			await createMachineCodeCache(w.places).sweep();
			assert.deepStrictEqual([fs.existsSync(join(first, 'locked/inside')), fs.existsSync(second)], [true, false]);
			assert.ok(warned.some(message => message.startsWith('The plugin cache could not be swept:')), warned.join('\n'));
		} finally {
			fs.chmodSync(join(first, 'locked'), 0o700);
		}
	});

	test('the file a sweep opens is among the temporaries, not at the root', async () => {
		const w = world();
		fs.mkdirSync(w.cacheRoot, { mode: 0o700 });
		const seen: string[] = [];
		const watcher = fs.watch(w.cacheRoot, (_, name) => { seen.push(String(name)); });
		try {
			await createMachineCodeCache(w.places).sweep();
			await sleep(100);
		} finally {
			watcher.close();
		}
		assert.ok(seen.includes('compile.lock'), seen.join());
		assert.deepStrictEqual(seen.filter(name => name.endsWith('.sweep')), []);
	});

	test('an empty `MISSKEY_PLUGIN_CACHE_DIR` names nothing', () => {
		const before = process.env.MISSKEY_PLUGIN_CACHE_DIR;
		process.env.MISSKEY_PLUGIN_CACHE_DIR = '';
		try {
			assert.strictEqual(pluginCacheRoot('/a/plugins'), '/a/.plugin-cache');
		} finally {
			if (before === undefined) delete process.env.MISSKEY_PLUGIN_CACHE_DIR;
			else process.env.MISSKEY_PLUGIN_CACHE_DIR = before;
		}
	});
});

describe('machine code: what a sweep and a shared job leave alone', () => {
	const past = (path: string) => { const at = new Date(Date.now() - 30 * DAY); fs.lutimesSync(path, at, at); };
	const oldFile = (path: string) => { fs.mkdirSync(join(path, '..'), { recursive: true }); fs.writeFileSync(path, 'x'); past(path); };

	test('an old link with the name of a version is left, and what it leads to', async () => {
		const w = world();
		const link = join(w.cacheRoot, `wasmtime-50.0.0-${'e'.repeat(64)}`);
		oldFile(join(w.root, 'elsewhere/tmp/mine'));
		fs.mkdirSync(w.cacheRoot);
		fs.symlinkSync(join(w.root, 'elsewhere'), link);
		past(link);
		await createMachineCodeCache(w.places).sweep();
		assert.deepStrictEqual([fs.lstatSync(link, { throwIfNoEntry: false }) !== undefined, fs.existsSync(join(w.root, 'elsewhere/tmp/mine'))], [true, true]);
	});

	test('a file in `code` that is not named after a component is left', async () => {
		const w = world();
		oldFile(join(w.version, 'code/README.txt'));
		await createMachineCodeCache({ ...w.places, installed: () => [] }).sweep();
		assert.ok(fs.existsSync(join(w.version, 'code/README.txt')));
	});

	test('when a request is given up during the sweep, the sweep is over when it returns', async () => {
		const w = world();
		for (let i = 0; i < 1500; i++) oldFile(join(w.version, 'tmp', `${i}.cwasm`));
		const controller = new AbortController();
		const cache = createMachineCodeCache({ ...w.places, installed: () => { controller.abort(); return []; } });
		const result = await cache.prepare(w.component, { signal: controller.signal });
		assert.ok(!result.ok && result.why === 'cancelled');
		assert.strictEqual(fs.readdirSync(join(w.version, 'tmp')).length, 0);
	});

	test('who asks right after the last one gave up is not given its cancellation', async () => {
		const w = world();
		w.fake.compile('silent');
		const cache = createMachineCodeCache(w.places);
		const controller = new AbortController();
		const first = cache.prepare(w.component, {
			signal: controller.signal,
			onProgress: phase => {
				if (phase !== 'compiling') return;
				w.fake.compile('ok');
				setTimeout(() => controller.abort(), 200);
			},
		});
		await new Promise(done => controller.signal.addEventListener('abort', () => setImmediate(done)));
		const again = await cache.prepare(w.component);
		assert.ok(again.ok, JSON.stringify(again));
		await again.code.file.close();
		const given = await first;
		assert.ok(!given.ok && given.why === 'cancelled');
	});
});
