/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// A stand-in for `plugin-sidecar serve` that speaks its frames, for what the real one cannot be made to do. It
// reads `scenario.json` of its directory when it starts, and writes down every start and every frame it was
// sent. What a `handleRequest` does is chosen by the name of the endpoint in its arguments.

import * as fs from 'node:fs';
import { join } from 'node:path';

export const FAKE_COMPATIBILITY = 'c'.repeat(64);

export type Scenario = {
	/** How the process starts: says `ready`, says nothing, or ends before it */
	ready?: 'ok' | 'never' | 'refused-imports' | 'other-compatibility' | 'exit1' | 'exit0' | 'sigkill';
	/** After this many milliseconds */
	readyDelayMs?: number;
	/** What `create` gets */
	create?: 'ok' | 'never' | 'failed' | 'stale' | 'refused' | 'memory';
	/** `create` is answered this often and then not any more */
	createsAnswered?: number;
	/** One process makes this many instances, and every `create` after that fails */
	createsMade?: number;
	/** So many `create`, `init` and other calls of one process are answered that their permit had ended */
	staleCreates?: number;
	staleInits?: number;
	staleCalls?: number;
	/** The text of a `createFailed` that is `failed` */
	createError?: string;
	/** What `ready` says the process takes of data */
	vmDataKiB?: number;
	/** Goes on after its channel is closed and after SIGTERM: only SIGKILL ends it */
	stubborn?: boolean;
	/** What `init` gets */
	init?: 'ok' | 'fail' | 'never' | 'host' | 'host-strict';
	/** Whether `ping` is answered */
	ping?: 'ok' | 'never';
	/** And after how long */
	pingDelayMs?: number;
};

export type Frame = { t: string; [key: string]: unknown };

export type FakeServe = {
	path: string;
	set: (scenario: Scenario) => void;
	/** One per process that was started: its process id, and the names of its environment */
	starts: () => { pid: number; env: string[]; argv: string[] }[];
	/** Whether all that `pump` sends was taken from it */
	pumped: () => boolean;
	/** The frames of all processes, in the order they came; `early` was sent before `ready` was said */
	received: () => (Frame & { early?: true })[];
};

const SCRIPT = String.raw`
const fs = require('node:fs');
// A test that failed or was stopped must not leave this behind (some scenarios never notice that the channel is
// closed): it ends when its parent is gone, and in any case after two minutes
const parentOf = () => fs.readFileSync('/proc/self/stat', 'utf8').split(') ').at(-1).split(' ')[1];
const parent = parentOf();
setInterval(() => { if (parentOf() !== parent) process.exit(4); }, 500).unref();
setTimeout(() => process.exit(4), 120_000).unref();
const net = require('node:net');
const path = require('node:path');
const directory = __dirname;
const scenario = JSON.parse(fs.readFileSync(path.join(directory, 'scenario.json'), 'utf8'));
fs.appendFileSync(path.join(directory, 'starts'), JSON.stringify({ pid: process.pid, env: Object.keys(process.env), argv: process.argv.slice(2) }) + '\n');
let said = false;
const channel = new net.Socket({ fd: 3, readable: true, writable: true });
const closed = () => { if (!scenario.stubborn) process.exit(3); };
channel.on('error', closed);
channel.on('close', closed);
if (scenario.stubborn) { process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); }
const raw = bytes => channel.write(bytes);
const send = message => {
	const body = Buffer.from(JSON.stringify(message));
	const header = Buffer.alloc(4);
	header.writeUInt32LE(body.length, 0);
	raw(Buffer.concat([header, body]));
};
const done = (id, more) => send({ t: 'done', id, ok: true, trap: false, why: 'answer', info: { droppedLogs: 0 }, ...more });
const failed = (id, why, error) => done(id, { ok: false, trap: why === 'trap' || why === 'limit', why, error });
const waiting = new Map();
let held = [];
let calls = 0;
let creates = 0;
let inits = 0;
let others = 0;
const host = (request, method, args, then) => {
	const call = ++calls;
	waiting.set(call, then);
	send({ t: 'host', call, inst: request.inst, id: request.id, method, args });
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function handle(request) {
	const [name, , params] = request.args;
	const [what, value] = String(name).split(':');
	switch (what) {
		case 'ok': return done(request.id, { value: params });
		case 'slow': await sleep(Number(value)); return done(request.id, { value: 'slow' });
		case 'hang': return;
		case 'trap': return failed(request.id, 'trap', 'trapped');
		// Held until as many are there, then all trap in one write
		case 'trap-together':
			held.push(request.id);
			if (held.length === Number(value)) raw(Buffer.concat(held.splice(0).map(id => framed(JSON.stringify({ t: 'done', id, ok: false, trap: true, why: 'trap', error: 'trapped', info: null })))));
			return;
		// Says something on its standard error and goes on
		case 'chatter': process.stderr.write('x'.repeat(Number(value))); return;
		// A frame that arrives byte by byte
		case 'drip': {
			const header = Buffer.alloc(4);
			header.writeUInt32LE(100000, 0);
			raw(header);
			return setInterval(() => raw(Buffer.from(' ')), 2);
		}
		case 'declared': return failed(request.id, 'answer', { tag: 'declared', val: 'GONE' });
		case 'stale': return failed(request.id, 'stale', 'too late');
		case 'refused': return failed(request.id, 'refused', 'no such instance');
		case 'die': return process.exit(Number(value || 2));
		case 'sigkill': return process.kill(process.pid, 'SIGKILL');
		case 'stderr': process.stderr.write('x'.repeat(1024 * 1024) + ' the last words', () => process.exit(1)); return;
		case 'echo': return host(request, value, JSON.parse(params), reply => done(request.id, { value: JSON.stringify(reply) }));
		case 'calls': {
			const next = left => left === 0 ? done(request.id, { value: 'done' }) : host(request, 'config.get', [], () => next(left - 1));
			return next(Number(value));
		}
		// Asks the host and reads nothing any more
		case 'deaf': channel.pause(); setInterval(() => {}, 1000); for (let i = 0; i < Number(value); i++) host(request, 'config.get', [], () => {}); return;
		// N calls in one write, each saying which it is; done when all are answered
		case 'ordered': { let left = Number(value); for (let i = 0; i < Number(value); i++) host(request, 'config.isSet', [String(i)], () => { if (--left === 0) done(request.id, { value: 'done' }); }); return; }
		// N batches of 3,000 frames, only as fast as they are taken; says in a file when the last one was
		case 'pump': {
			const batch = Buffer.concat(Array.from({ length: 3000 }, () => framed('{"t":"pong","n":0}')));
			let left = Number(value);
			const go = () => {
				while (left > 0) { left--; if (!raw(batch)) return channel.once('drain', go); }
				fs.writeFileSync(path.join(directory, 'pumped'), '');
			};
			return go();
		}
		case 'logs': for (let i = 0; i < Number(value); i++) send({ t: 'log', id: request.id, level: 'info', message: String(i), attributes: null }); return done(request.id, { value: 'ok' });
		case 'burst': for (let i = 0; i < Number(value); i++) host(request, 'config.get', [], () => {}); return;
		case 'wrong-inst': send({ t: 'host', call: ++calls, inst: request.inst - 1, id: request.id, method: 'config.get', args: [] }); return sleep(100).then(() => done(request.id, { value: 'ok' }));
		case 'log': send({ t: 'log', id: request.id, level: 'level::warn', message: 'm'.repeat(3000), attributes: 'a'.repeat(4001) }); send({ t: 'log', id: request.id, level: 'info', message: 'n', attributes: '{}' }); return done(request.id, { value: 'ok', info: { droppedLogs: 2 } });
		case 'frame': return raw(frameOf(value, request));
		// A frame that takes long to open for its length, then the answer
		case 'keys': raw(framed('{"t":"pong","n":0,"x":[' + Array.from({ length: 134000 }, (_, i) => '{"k' + i + '":0}').join(',') + ']}')); return done(request.id, { value: 'ok' });
		case 'log-values': send({ t: 'log', id: request.id, level: 'info', message: 'n', attributes: JSON.stringify(Array(Number(value)).fill(0)) }); return done(request.id, { value: 'ok' });
		case 'late': send({ t: 'done', id: request.id, ok: true, trap: false, why: 'answer', value: 'first', info: null }); for (let i = 0; i < Number(value); i++) done(request.id, { value: 'again' }); return;
		default: return failed(request.id, 'refused', 'unknown scenario');
	}
}

function framed(text) {
	const body = Buffer.from(text);
	const header = Buffer.alloc(4);
	header.writeUInt32LE(body.length, 0);
	return Buffer.concat([header, body]);
}

function frameOf(what, request) {
	const frames = {
		large: () => { const header = Buffer.alloc(4); header.writeUInt32LE(5 * 1024 * 1024, 0); return header; },
		json: () => framed('{'),
		unknown: () => framed('{"t":"surprise"}'),
		disagree: () => framed(JSON.stringify({ t: 'done', id: request.id, ok: true, trap: true, why: 'answer', info: null })),
		why: () => framed(JSON.stringify({ t: 'done', id: request.id, ok: false, trap: false, why: 'trap', error: 'x', info: null })),
		number: () => framed(JSON.stringify({ t: 'done', id: 1000000, ok: true, trap: false, why: 'answer', info: null })),
		u64: () => framed(JSON.stringify({ t: 'host', call: 1, inst: request.inst, id: request.id, method: 'kv.expire', args: ['k', { $u64: '18446744073709551616' }] })),
		deep: () => framed('{"t":"pong","n":1,"x":' + '['.repeat(40) + ']'.repeat(40) + '}'),
		many: () => framed('{"t":"pong","n":1,"x":[' + '0,'.repeat(270001) + '0]}'),
		ready: () => framed(JSON.stringify({ t: 'ready', compatibility: 'c'.repeat(64), refused: [], memory: null })),
		flood: () => Buffer.concat(Array.from({ length: 21000 }, () => framed('{"t":"pong","n":0}'))),
	};
	return frames[what]();
}

let buffered = Buffer.alloc(0);
channel.on('data', piece => {
	buffered = Buffer.concat([buffered, piece]);
	while (buffered.length >= 4 && buffered.length >= 4 + buffered.readUInt32LE(0)) {
		const length = buffered.readUInt32LE(0);
		const message = JSON.parse(buffered.subarray(4, 4 + length).toString('utf8'));
		buffered = buffered.subarray(4 + length);
		fs.appendFileSync(path.join(directory, 'received'), JSON.stringify(said ? message : { ...message, early: true }) + '\n');
		switch (message.t) {
			case 'ping': if (scenario.ping !== 'never') setTimeout(() => send({ t: 'pong', n: message.n }), scenario.pingDelayMs ?? 0); break;
			case 'create':
				if (scenario.create === 'never' || ++creates > (scenario.createsAnswered ?? Infinity)) break;
				if (creates <= (scenario.staleCreates ?? 0)) { send({ t: 'createFailed', inst: message.inst, why: 'stale', error: 'the permit had ended' }); break; }
				if (scenario.create === 'failed' || creates > (scenario.createsMade ?? Infinity)) send({ t: 'createFailed', inst: message.inst, why: 'failed', error: scenario.createError ?? 'the component trapped' });
				else if (scenario.create === 'memory') send({ t: 'createFailed', inst: message.inst, why: 'failed', error: 'Cannot allocate memory (os error 12)' });
				else if (scenario.create === 'stale' || scenario.create === 'refused') send({ t: 'createFailed', inst: message.inst, why: scenario.create, error: 'not now' });
				else send({ t: 'created', inst: message.inst, instantiateUs: 1 });
				break;
			case 'call':
				if (message.fn === 'init' && ++inits <= (scenario.staleInits ?? 0)) {
					failed(message.id, 'stale', 'the permit had ended');
				} else if (message.fn !== 'init' && ++others <= (scenario.staleCalls ?? 0)) {
					failed(message.id, 'stale', 'the permit had ended');
				} else if (message.fn === 'init') {
					if (scenario.init === 'fail') failed(message.id, 'answer', 'no config');
					else if (scenario.init === 'host') host(message, 'config.get', [], () => done(message.id, {}));
					else if (scenario.init === 'host-strict') host(message, 'kv.get', ['k'], reply => reply.ok ? done(message.id, {}) : failed(message.id, 'answer', reply.value));
					else if (scenario.init !== 'never') done(message.id, {});
				} else if (message.fn === 'handleRequest') {
					handle(message);
				} else {
					done(message.id, {});
				}
				break;
			case 'hostReply': { const then = waiting.get(message.call); waiting.delete(message.call); then?.(message); break; }
		}
	}
});

setTimeout(() => {
	if (scenario.ready === 'never') return;
	if (scenario.ready === 'exit1') { process.stderr.write('the code cannot be used'); process.exit(1); }
	if (scenario.ready === 'exit0') process.exit(0);
	if (scenario.ready === 'sigkill') process.kill(process.pid, 'SIGKILL');
	said = true;
	send({
		t: 'ready', loadMs: 1, imports: [], refused: scenario.ready === 'refused-imports' ? ['wasi:sockets/tcp@0.2.10'] : [],
		compatibility: scenario.ready === 'other-compatibility' ? 'd'.repeat(64) : 'c'.repeat(64), memory: { vmDataKiB: scenario.vmDataKiB ?? 1 },
	});
}, scenario.readyDelayMs ?? 0);
`;

export function fakeServe(directory: string, scenario: Scenario = {}): FakeServe {
	const path = join(directory, 'fake-serve.cjs');
	fs.writeFileSync(path, `#!${process.execPath}\n${SCRIPT}`, { mode: 0o755 });
	const set = (next: Scenario) => fs.writeFileSync(join(directory, 'scenario.json'), JSON.stringify(next));
	set(scenario);
	const lines = <TValue>(name: string): TValue[] => fs.existsSync(join(directory, name))
		? fs.readFileSync(join(directory, name), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as TValue)
		: [];
	return { path, set, pumped: () => fs.existsSync(join(directory, 'pumped')), starts: () => lines('starts'), received: () => lines('received') };
}
