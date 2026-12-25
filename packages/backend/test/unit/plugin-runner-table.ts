/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'vitest';
import { BUDGET, instanceCount, sidecarLimitArguments } from '@/core/plugin-host/plugin-budget.js';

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
	test('every limit the executor requires is given, and nothing else', () => {
		const source = readFileSync(fileURLToPath(new URL('../../../../plugin-sidecar/src/main.rs', import.meta.url)), 'utf8');
		const required = [...source.match(/const REQUIRED: \[&str; 18\] = \[([^\]]*)\]/)![1].matchAll(/"(--[a-z-]+)"/g)].map(found => found[1]);
		assert.strictEqual(required.length, 18);
		assert.deepStrictEqual(Object.keys(limits()), required.filter(name => name !== '--fd' && name !== '--component'));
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
			'--max-log-text-bytes': 8192,
			'--max-request-sent-kib': 1_048_576,
			'--max-request-reply-kib': 1_048_576,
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
		'--max-log-text-bytes': 8192,
	};

	test.each(Object.entries(TRIAL))('%s is not above the value of the trial, %i', (name, trial) => {
		assert.ok(limits()[name] <= trial, `${limits()[name]}`);
	});

	test('what the server itself holds calls to', () => {
		assert.deepStrictEqual(BUDGET.runner.elapsedMs, { create: 60_000, init: 10_000, call: 30_000 });
		assert.strictEqual(BUDGET.runner.call.waitMs, 0);
		assert.strictEqual(BUDGET.runner.call.hostCallsPerSecond, 6000);
		assert.deepStrictEqual([BUDGET.runner.instance.logMessageChars, BUDGET.runner.instance.logAttributeChars], [2000, 4000]);
		assert.deepStrictEqual(BUDGET.runner.receive, {});
	});
});
