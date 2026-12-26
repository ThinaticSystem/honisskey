/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// How the check of the executor behaves when things go wrong around it: what a server that ends leaves running,
// and what of an answer is used, shown and kept.

import * as assert from 'node:assert';
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, test, vi } from 'vitest';
import { checkSidecar, inspectSidecar } from '@/core/plugin-host/sidecar/binary.js';
import { bundle } from '../resources/sidecar-bundle.js';

const roots: string[] = [];
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));
const SLEEP = ['/run/current-system/sw/bin/sleep', '/bin/sleep', '/usr/bin/sleep'].find(path => fs.existsSync(path))!;

function newRoot(): string {
	const root = fs.mkdtempSync(join(tmpdir(), 'plugin-sidecar-process-'));
	roots.push(root);
	return root;
}

function script(body: string): string {
	const path = join(newRoot(), 'fake');
	fs.writeFileSync(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
	return path;
}

const own = { world: 'honi:plugin-host/backend-plugin', version: '0.2.0', witSha256: _PLUGIN_WIT_SHA256_, protocol: 1, compatibility: 'c'.repeat(64) };
const answer = (interfaces: unknown[], more: Record<string, unknown> = {}) =>
	`printf '%s' '${JSON.stringify({ interfaces, wasmtime: '52.0.1', target: 'x86_64-unknown-linux-gnu', ...more })}'`;

async function inspect(body: string) {
	process.env.MISSKEY_PLUGIN_SIDECAR = script(body);
	return await inspectSidecar('/nonexistent');
}

/** Whether the process is there: a zombie that only waits for its parent is not */
function alive(pid: number): boolean {
	try {
		return !/^State:\s+Z/m.test(fs.readFileSync(`/proc/${pid}/status`, 'utf8'));
	} catch {
		return false;
	}
}

afterEach(() => {
	delete process.env.MISSKEY_PLUGIN_SIDECAR;
	vi.restoreAllMocks();
});

afterAll(() => {
	for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

describe('plugin executor: a server that ends while `describe` runs', () => {
	let module: string;
	beforeAll(async () => {
		module = await bundle('core/plugin-host/sidecar/binary.ts', join(newRoot(), 'binary.mjs'));
	});

	test.each<[string, string]>([
		['it calls process.exit', 'setTimeout(() => process.exit(0), 700);'],
		['SIGTERM is handled by exiting, as in production', 'process.once(\'SIGTERM\', () => process.exit(0));'],
	])('nothing is left when %s', async (how, ending) => {
		const root = newRoot();
		const pidFile = join(root, 'pid');
		const fake = script(`echo $$ > '${pidFile}'\nexec ${SLEEP} 20`);
		const node = spawn(process.execPath, ['--input-type=module', '-e', `import { checkSidecar } from '${module}'; void checkSidecar('/x'); ${ending}`],
			{ env: { ...process.env, MISSKEY_PLUGIN_SIDECAR: fake }, stdio: 'ignore' });
		const ended = new Promise(done => node.once('exit', done));
		await vi.waitFor(() => assert.ok(fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8') !== ''), { timeout: 10_000 });
		const pid = Number(fs.readFileSync(pidFile, 'utf8'));
		assert.ok(alive(pid));
		if (how.startsWith('SIGTERM')) node.kill('SIGTERM');
		await ended;
		await sleep(500);
		const left = alive(pid);
		if (left) process.kill(pid, 'SIGKILL');
		assert.strictEqual(left, false, 'the fake is still there');
	}, 30_000);

	test('no listener of `exit` stays after an answer, a failure or a missing binary', async () => {
		const before = process.listenerCount('exit');
		assert.strictEqual((await inspect(answer([own]))).status.state, 'present');
		assert.strictEqual((await inspect('exit 3')).status.state, 'cannotStart');
		process.env.MISSKEY_PLUGIN_SIDECAR = '/nonexistent/binary';
		assert.strictEqual((await checkSidecar('/x')).state, 'missing');
		await vi.waitFor(() => assert.strictEqual(process.listenerCount('exit'), before), { timeout: 5_000 });
	});

	test('while it runs there is one listener', async () => {
		const before = process.listenerCount('exit');
		process.env.MISSKEY_PLUGIN_SIDECAR = script(`exec ${SLEEP} 1`);
		const pending = Promise.all([checkSidecar('/x'), checkSidecar('/x')]);
		await sleep(200);
		assert.strictEqual(process.listenerCount('exit'), before + 1);
		await pending;
		await vi.waitFor(() => assert.strictEqual(process.listenerCount('exit'), before), { timeout: 5_000 });
	});
});

describe('plugin executor: an answer that cannot be judged or is too long', () => {
	test('an exception while judging becomes a state, and the answer still comes', async () => {
		const stringify = JSON.stringify;
		vi.spyOn(JSON, 'stringify').mockImplementation((value: unknown) => {
			if (value === 2) throw new Error('judging fails');
			return stringify(value);
		});
		const { status, code } = await inspect(answer([{ ...own, protocol: 2 }]));
		assert.deepStrictEqual([status.state, status.reason, code], ['versionMismatch', 'the answer of describe could not be judged: judging fails', null]);
	}, 10_000);

	test('more than 65536 bytes on the standard error is `cannotStart`, also with a good answer', async () => {
		const { status } = await inspect(`${answer([own])}\nprintf '%65537s' '' >&2`);
		assert.deepStrictEqual([status.state, status.reason], ['cannotStart', 'describe wrote more than 65536 bytes to its standard error']);
		assert.strictEqual((await inspect(`${answer([own])}\nprintf '%65536s' '' >&2`)).status.state, 'present');
	});
});

describe('plugin executor: several entries of the same world', () => {
	test('the one that fits is used, whatever the order', async () => {
		const older = { ...own, protocol: 2, compatibility: 'a'.repeat(64) };
		const other = { ...own, witSha256: 'b'.repeat(64), compatibility: 'b'.repeat(64) };
		for (const entries of [[older, other, own], [own, older, other]]) {
			const { status, code } = await inspect(answer(entries));
			assert.deepStrictEqual([status.state, code?.compatibility], ['present', own.compatibility], status.reason!);
		}
	});

	test('when none fits, the first says why', async () => {
		const { status } = await inspect(answer([{ ...own, protocol: 2 }, { ...own, protocol: 3 }]));
		assert.deepStrictEqual([status.state, status.reason], ['versionMismatch', 'protocol is 2, this server speaks 1']);
	});
});

describe('plugin executor: what is shown', () => {
	// JSON escapes, so that the characters are in the parsed strings and not in the script
	const HOSTILE = 'a\u0007b\u001b[31mc\u202ed\u2066e\u200ff\ng';

	test('`target` and the reason have no control characters and nothing that turns the text', async () => {
		const good = await inspect(answer([own], { target: HOSTILE }));
		assert.strictEqual(good.status.target, 'a b [31mc d e f g');
		const failed = await inspect(`printf 'x\\a\\342\\200\\256y\\nz' >&2; exit 3`);
		assert.strictEqual(failed.status.reason, 'describe ended with status 3: x  y z');
		const named = await inspect(answer([{ ...own, world: 'honi:plugin-host/backend-plugin', witSha256: 'w\u202e' }]));
		assert.ok(!/[\u0000-\u001f\u202a-\u202e]/.test(named.status.reason!), JSON.stringify(named.status.reason));
	});
});

describe('plugin executor: what names a directory', () => {
	test('the values of every entry are kept, and only for a `present` binary', async () => {
		const another = { world: 'honi:plugin-host/backend-plugin-async', compatibility: 'a'.repeat(64) };
		const without = { world: 'honi:plugin-host/other' };
		const { status, code } = await inspect(answer([own, another, without, own]));
		assert.strictEqual(status.state, 'present', status.reason!);
		assert.deepStrictEqual(code, { wasmtime: '52.0.1', compatibility: own.compatibility, compatibilities: [own.compatibility, another.compatibility] });
		assert.deepStrictEqual(Object.keys(status), ['state', 'path', 'reason', 'wasmtime', 'target']);
		assert.strictEqual((await inspect(answer([{ ...own, protocol: 2 }]))).code, null);
	});

	test.each<[string, unknown]>([
		['upper case', 'C'.repeat(64)],
		['63 digits', 'c'.repeat(63)],
		['65 digits', 'c'.repeat(65)],
		['a path', `../${'c'.repeat(61)}`],
		['a number', 64],
		['nothing', undefined],
	])('the compatibility of the entry needed is refused: %s', async (_, compatibility) => {
		const { status, code } = await inspect(answer([{ ...own, compatibility }]));
		assert.deepStrictEqual([status.state, code], ['versionMismatch', null]);
		assert.match(status.reason!, /not 64 hexadecimal digits$/);
	});

	test('a compatibility of another entry that is not one is refused too', async () => {
		const { status } = await inspect(answer([own, { world: 'honi:other', compatibility: '../..' }]));
		assert.deepStrictEqual([status.state, status.reason], ['versionMismatch', 'compatibility is "../..", not 64 hexadecimal digits']);
	});

	test.each(['', 'v52', '52.0.1/..', '52.0.1 ', '../52', '5'.repeat(129)])('a wasmtime of %j is refused', async wasmtime => {
		const { status, code } = await inspect(answer([own], { wasmtime }));
		assert.deepStrictEqual([status.state, code], ['versionMismatch', null], status.reason!);
		assert.match(status.reason!, /not a version number$/);
	});

	test('without a wasmtime nothing is named after it', async () => {
		const { status, code } = await inspect(answer([own], { wasmtime: 52 }));
		assert.deepStrictEqual([status.state, status.wasmtime, code], ['present', null, null]);
	});
});

describe('plugin executor: the path that is shown', () => {
	test('control characters of the name do not reach the list of admins', async () => {
		const before = process.env.MISSKEY_PLUGIN_SIDECAR;
		process.env.MISSKEY_PLUGIN_SIDECAR = '/nonexistent/a\n\u202eb';
		try {
			const { status } = await inspectSidecar('/nonexistent');
			assert.deepStrictEqual([status.state, status.path], ['missing', '/nonexistent/a  b']);
		} finally {
			if (before === undefined) delete process.env.MISSKEY_PLUGIN_SIDECAR;
			else process.env.MISSKEY_PLUGIN_SIDECAR = before;
		}
	});
});
