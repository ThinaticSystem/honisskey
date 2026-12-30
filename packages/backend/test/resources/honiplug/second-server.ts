/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// A second server process over the database and the Valkey of the test server, as a server with several machines
// has: the built server (`pnpm build`), on a port of its own. It is not in `test` mode, so it leaves the schema.

import { fork } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, path as configPath } from '@/config.js';

export async function startSecondServer(pluginsDir: string) {
	const port = loadConfig().port + 2000;
	const dir = fs.mkdtempSync(join(tmpdir(), 'second-server-'));
	fs.writeFileSync(join(dir, 'config.yml'), fs.readFileSync(configPath, 'utf8').replace(/^port: .*$/m, `port: ${port}`));

	const child = fork(fileURLToPath(new URL('../../../built/entry.js', import.meta.url)), [], {
		execArgv: [],
		stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
		env: {
			...process.env,
			NODE_ENV: 'production',
			MISSKEY_CONFIG_YML: join(dir, 'config.yml'),
			MK_ONLY_SERVER: '1',
			MK_NO_DAEMONS: '1',
			MK_DISABLE_CLUSTERING: '1',
			HONIPLUG_PLUGINS_DIR: pluginsDir,
		},
	});

	let output = '';
	for (const stream of [child.stdout!, child.stderr!]) stream.on('data', (data: Buffer) => { output += data.toString(); });

	const gone = new Promise<void>(resolve => child.once('exit', () => resolve()));
	const stop = async () => {
		child.kill('SIGKILL');
		await gone;
		fs.rmSync(dir, { recursive: true, force: true });
	};

	try {
		await new Promise<void>((resolve, reject) => {
			child.once('message', () => resolve());
			child.once('exit', code => reject(new Error(`the second server ended with ${code}: ${output.slice(-4_000)}`)));
		});
	} catch (err) {
		await stop();
		throw err;
	}

	return {
		/** What it has logged so far */
		output: () => output,
		stop,
		call: async (endpoint: string, params: Record<string, unknown>, me: { token: string }) => {
			const res = await fetch(`http://localhost:${port}/api/${endpoint}`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ ...params, i: me.token }),
			});

			const text = await res.text();
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			return { status: res.status, body: (text === '' ? null : JSON.parse(text)) as any };
		},
	};
}
