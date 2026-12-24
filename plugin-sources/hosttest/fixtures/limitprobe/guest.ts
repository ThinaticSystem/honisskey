// Test plugin of limits-check.mjs: reports what it was given and tries what the host should not let it do.
// Ideas taken from the second review's guest (remediation-1/review/results/reviewer-tests/xp.ts).
import * as config from 'honi:plugin-host/config@0.2.0';
import * as kv from 'honi:plugin-host/kv@0.2.0';
import * as userSettings from 'honi:plugin-host/user-settings@0.2.0';
import { send } from 'honi:plugin-host/http-out@0.2.0';
import { write } from 'honi:plugin-host/logger@0.2.0';
import { getArguments, getEnvironment, initialCwd } from 'wasi:cli/environment@0.2.12';
import { getStderr } from 'wasi:cli/stderr@0.2.12';
import { getStdout } from 'wasi:cli/stdout@0.2.12';
import { getDirectories } from 'wasi:filesystem/preopens@0.2.12';
import { getRandomBytes } from 'wasi:random/random@0.2.12';

type P = { op: string; n?: number; text?: string; url?: string };
const attempt = (f: () => unknown): unknown => { try { return f() ?? 'ok'; } catch (e) { return `ERR ${String((e as { payload?: unknown }).payload ?? e)}`; } };
const kept: Uint8Array[] = [];
const run = (raw: string, me: string | undefined): unknown => {
	const { op, n = 1, text = '', url = '' } = JSON.parse(raw) as P;
	switch (op) {
		case 'me': return me ?? null;
		case 'params': return JSON.parse(raw);
		case 'config': return JSON.parse(config.get());
		case 'settings': return JSON.parse(userSettings.get(me ?? ''));
		case 'wasi': return { env: getEnvironment(), args: getArguments(), cwd: initialCwd() ?? null, dirs: getDirectories().length };
		case 'print': {
			const bytes = new TextEncoder().encode(text);
			attempt(() => getStdout().blockingWriteAndFlush(bytes));
			attempt(() => getStderr().blockingWriteAndFlush(bytes));
			console.log(text);
			return 'written';
		}
		case 'logflood': { for (let i = 0; i < n; i++) write('info', text, undefined); return n; }
		case 'alloc': { for (let i = 0; i < n; i++) kept.push(new Uint8Array(1024 * 1024).fill(1)); return kept.length; }
		case 'http': return attempt(() => send('GET', url, [], undefined));
		case 'kv': return kv.get('seen') ?? null;
		// Sizes the server would have to hold outside the component's memory
		case 'random': return getRandomBytes(BigInt(n)).length;
		case 'kvbig': return attempt(() => kv.set('big', 'x'.repeat(n), 60_000n, false));
		default: return null;
	}
};
const ping = (what: string): void => {
	const { url } = JSON.parse(config.get()) as { url?: string };
	if (url) attempt(() => send('GET', `${url}/${what}`, [], undefined));
};

export const handler = {
	init(): void { ping('init'); },
	handleRequest(_endpoint: string, callerId: string | undefined, params: string): string {
		return JSON.stringify({ value: run(params, callerId) ?? null });
	},
	onEvent(name: string): void { ping(`event-${name}`); },
	onTimer(): void { ping('timer'); },
	shutdown(): void {},
};
