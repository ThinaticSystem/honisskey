/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The runner with the real executor: what a stand-in cannot show, such as frames the server would refuse, and
// the deadlines on the clock. Runs when the environment names it:
//   PLUGIN_SIDECAR_REAL   the binary built from `plugin-sidecar/`
//   PLUGIN_SIDECAR_PARTS  a directory with the placed plugins `sleeper` and `spininit` (the test parts)

import * as assert from 'node:assert';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, test, vi } from 'vitest';
import { createMachineCodeCache, type MachineCodeCache } from '@/core/plugin-host/sidecar/machine-code.js';
import { permitOf } from '@/core/plugin-host/plugin-permit.js';
import { SidecarRunner, type SidecarPlugin } from '@/core/plugin-host/sidecar/supervisor.js';

const REAL = process.env.PLUGIN_SIDECAR_REAL;
const PARTS = process.env.PLUGIN_SIDECAR_PARTS;

const root = fs.mkdtempSync(join(tmpdir(), 'plugin-supervisor-real-'));
const runners: SidecarRunner<null>[] = [];
let cache: MachineCodeCache | null = null;

/** Every process of the executor that this process started and that is still running */
const processes = () => fs.readdirSync('/proc').filter(name => /^\d+$/.test(name)).filter(pid => {
	try {
		return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').startsWith(`${REAL}\0serve\0`)
			&& new RegExp(`^PPid:\\s+${process.pid}$`, 'm').test(fs.readFileSync(`/proc/${pid}/status`, 'utf8'));
	} catch {
		return false;
	}
});

afterEach(async () => {
	await Promise.all(runners.splice(0).map(runner => runner.close()));
});

afterAll(() => {
	fs.rmSync(root, { recursive: true, force: true });
});

function real(part: string, config: Record<string, unknown>, more: Partial<SidecarPlugin<null>> = {}) {
	process.env.MISSKEY_PLUGIN_SIDECAR = REAL;
	cache ??= createMachineCodeCache({ rootDir: '/nonexistent', cacheRoot: join(root, 'cache'), pluginsDir: join(root, 'plugins') });
	const path = join(PARTS!, part, 'plugin.component.wasm');
	const component = { path, sha256: createHash('sha256').update(fs.readFileSync(path)).digest('hex') };
	const seen = { failures: [] as (string | null)[], troubles: [] as (string | null)[], logs: [] as string[] };
	const runner = new SidecarRunner<null>({
		prepare: signal => cache!.prepare(component, { signal }),
		serveFailed: (failed, reason, signal) => cache!.serveFailed(component, failed, reason, { signal }),
		instanceMiB: 128,
		systemContext: async () => null,
		readPermit: async () => permitOf(0, process.hrtime.bigint()),
		hostCall: async (_, method) => {
			if (method === 'config.get') return JSON.stringify(config);
			if (method === 'config.isSet' || method === 'config.isEnabled') return true;
			return undefined;
		},
		guestLog: (_, level, message) => seen.logs.push(`${level} ${message}`),
		onFailure: reason => { seen.failures.push(reason); },
		onTrouble: reason => { seen.troubles.push(reason); },
		onPreparing: () => {},
		onHostFailure: () => {},
		warn: message => { seen.logs.push(message); },
		...more,
	});
	runners.push(runner);
	return { runner, ...seen };
}

describe.runIf(REAL !== undefined && PARTS !== undefined)('plugin process: the real executor (skipped without PLUGIN_SIDECAR_REAL, the binary of plugin-sidecar/, and PLUGIN_SIDECAR_PARTS)', () => {
	test('starts, and three instances pass `init`; `close` leaves no process', async () => {
		const w = real('sleeper', {});
		await w.runner.start();
		assert.deepStrictEqual([w.failures, w.troubles.filter(reason => reason !== null)], [[], []]);
		assert.strictEqual(processes().length, 1);
		await w.runner.close();
		await vi.waitFor(() => assert.deepStrictEqual(processes(), []));
	}, 180_000);

	test('a component that loops in `init` is given up, and no process is left', async () => {
		const w = real('spininit', { spinInit: true });
		await assert.rejects(w.runner.start(), /init failed/);
		await vi.waitFor(() => assert.strictEqual(w.failures.length, 1), { timeout: 60_000 });
		assert.match(w.failures[0]!, /init failed/);
		await vi.waitFor(() => assert.deepStrictEqual(processes(), []));
	}, 180_000);
});
