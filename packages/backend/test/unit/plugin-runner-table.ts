/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'vitest';
import { BUDGET, instanceCount, pendingLimits, sidecarCompileArguments, sidecarLimitArguments } from '@/core/plugin-host/plugin-budget.js';

/** The limit arguments as `name -> value` */
function limits(instanceMiB?: number, processMiB?: number): Record<string, number> {
	const built = sidecarLimitArguments(instanceMiB, processMiB);
	assert.ok(built.ok, 'refused');
	return Object.fromEntries(built.args.flatMap((name, i) => i % 2 === 0 ? [[name, Number(built.args[i + 1])]] : []));
}

describe('plugin executor limits: how many instances', () => {
	test.each<[number, number, number]>([
		[128, 512, 3],
		[64, 512, 7],
		[32, 512, 14],
		[128, 188, 1],
	])('instances of %i MiB in a process of %i MiB: %i', (instanceMiB, processMiB, instances) => {
		assert.deepStrictEqual(instanceCount(instanceMiB, processMiB), { ok: true, instances });
	});

	test.each<[number, number, RegExp]>([
		[128, 187, /^no instance of 128 MiB fits a process of 187 MiB/],
		[129, 512, /^an instance takes 32 to 128 MiB, not 129$/],
		[31, 512, /^an instance takes 32 to 128 MiB, not 31$/],
		[64.5, 512, /^an instance takes/],
		[Number.NaN, 512, /^an instance takes/],
		[128, 513, /^the process of a plugin takes at most 512 MiB, not 513$/],
		[128, Number.NaN, /^the process of a plugin/],
		[128, 500.5, /^the process of a plugin/],
	])('instances of %s MiB in a process of %s MiB are refused with a reason', (instanceMiB, processMiB, reason) => {
		const found = instanceCount(instanceMiB, processMiB);
		assert.ok(!found.ok, JSON.stringify(found));
		assert.match(found.problem, reason);
		assert.deepStrictEqual(sidecarLimitArguments(instanceMiB, processMiB), found);
	});
});

describe('plugin executor limits: the arguments', () => {
	/** The names in `const <name>: [&str; <count>] = [...]` of a source file of the executor */
	function requiredBy(file: string, name: string, count: number): string[] {
		const source = readFileSync(fileURLToPath(new URL(`../../../../plugin-sidecar/src/${file}`, import.meta.url)), 'utf8');
		const found = source.match(new RegExp(`const ${name}: \\[&str; ${count}\\] = \\[([^\\]]*)\\]`))!;
		const names = [...found[1].matchAll(/"(--[a-z0-9-]+)"/g)].map(match => match[1]);
		assert.strictEqual(names.length, count);
		return names;
	}

	test('every limit the executor requires is given, and nothing else', () => {
		const serve = requiredBy('main.rs', 'SERVE_REQUIRED', 19);
		assert.deepStrictEqual(Object.keys(limits()), serve.filter(name => !['--fd', '--code-fd', '--code-sha256'].includes(name)));
		const compile = requiredBy('compile.rs', 'COMPILE_REQUIRED', 6);
		const made = sidecarCompileArguments(2);
		assert.deepStrictEqual(made.filter((_, i) => i % 2 === 0), compile.filter(name => !['--fd', '--component-fd', '--output-fd', '--lock-fd'].includes(name)));
		assert.deepStrictEqual(made, ['--compile-threads', '1', '--load-limit-mib', '1024']);
		assert.deepStrictEqual([1, 3, 8].map(cores => sidecarCompileArguments(cores)[1]), ['1', '1', '4']);
	});

	test('the values of the table', () => {
		assert.deepStrictEqual(limits(), {
			'--threads': 2,
			'--tick-ms': 10,
			'--instances': 3,
			'--max-memory-mib': 128,
			'--run-limit-ms': 1000,
			'--memory-limit-mib': 512,
			'--load-limit-mib': 1024,
			'--max-frame-kib': 4096,
			'--host-copy-kib': 4096,
			'--max-handles': 10_000,
			'--table-elements': 100_000,
			'--max-random-bytes': 65_536,
			'--max-log-lines': 50,
			'--max-log-text-bytes': 12_288,
			'--max-request-sent-kib': 5120,
			'--max-request-reply-kib': 5120,
		});
		assert.deepStrictEqual(limits(64, 256), { ...limits(), '--instances': 3, '--max-memory-mib': 64, '--memory-limit-mib': 256 });
	});

	// A copy of the values in brackets in `plugin-sidecar/frames.md` section 6. `--instances` is computed here,
	// and the two amounts of one request have no value there
	const TRIAL = {
		'--threads': 2,
		'--tick-ms': 10,
		'--max-memory-mib': 128,
		'--run-limit-ms': 1000,
		'--memory-limit-mib': 512,
		'--load-limit-mib': 1024,
		'--max-frame-kib': 4096,
		'--host-copy-kib': 4096,
		'--max-handles': 10_000,
		'--table-elements': 100_000,
		'--max-random-bytes': 1_048_576,
		'--max-log-lines': 100,
		// NOTE: not the trial's 8192: an attribute of 4,000 characters of three bytes each has to arrive whole
		'--max-log-text-bytes': 12_288,
	};

	test.each(Object.entries(TRIAL))('%s is not above the value of the trial, %i', (name, trial) => {
		assert.ok(limits()[name] <= trial, `${limits()[name]}`);
	});

	test('what the server itself holds calls to', () => {
		assert.deepStrictEqual(BUDGET.runner.elapsedMs, { create: 60_000, init: 10_000, call: 30_000 });
		assert.deepStrictEqual([BUDGET.runner.call.waitMs, BUDGET.runner.call.prepareWaitMs], [0, 5_000]);
		assert.strictEqual(BUDGET.runner.call.hostCallsPerSecond, 6000);
		assert.deepStrictEqual([BUDGET.runner.instance.logMessageChars, BUDGET.runner.instance.logAttributeChars], [2000, 4000]);
		assert.deepStrictEqual([BUDGET.runner.receive.jsonValues, BUDGET.runner.receive.frameBurst], [270_000, 20_000]);
		const { receive, call, process: { frameKiB } } = BUDGET.runner;
		// What ends one request comes before what ends the process
		assert.ok(call.sentKiB * 1024 < receive.bytesBurst && call.replyKiB * 1024 < receive.replyBurstBytes);
		// A largest frame for each of the three instances at once is within the second
		assert.ok([receive.bytesBurst, receive.replyBurstBytes].every(burst => burst >= 3 * frameKiB * 1024));
		assert.deepStrictEqual([receive.bytesPerSecond, receive.replyBytesPerSecond, receive.stderrBytesPerSecond, receive.fragmentsPerSecond],
			[8 * 1024 * 1024, 12 * 1024 * 1024, 2 * 1024 * 1024, 4_000]);
		assert.deepStrictEqual(pendingLimits(3), { hostCalls: 32, writeBytes: 32 * 1024 * 1024 });
		// Not below a largest frame for each instance, and some more
		assert.deepStrictEqual(pendingLimits(40), { hostCalls: 40, writeBytes: 164 * 1024 * 1024 });
	});
});
