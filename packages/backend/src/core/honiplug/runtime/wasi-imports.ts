/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What a component is given for WASI, in the thread of its worker: no filesystem, no environment variables, no network,
// and nothing that belongs to the server's process.

import { randomFillSync } from 'node:crypto';
import { WASIShim } from '@bytecodealliance/preview2-shim/instantiation';

/** The only WASI interfaces a component is given. No sockets and no outgoing HTTP: those would bypass `http-out` */
const WASI_ALLOWED = /^wasi:(cli|clocks|filesystem|io|random)\/|^wasi:http\/types$/;
/** `wasi:random` allocates what is asked outside the component's memory, so what it may ask is bounded */
const MAX_RANDOM_BYTES = 64n * 1024n;

/** The imports of the allowed interfaces, by name without a version */
export function wasiImports(): Record<string, unknown> {
	const shim = new WASIShim({ sandbox: { preopens: {}, env: {}, args: [], enableNetwork: false } } as never).getImportObject() as unknown as Record<string, unknown>;
	const imports: Record<string, unknown> = {};

	for (const [key, value] of Object.entries(shim)) {
		const name = key.replace(/@.*$/, '');
		if (WASI_ALLOWED.test(name)) imports[name] = value;
	}

	// The engine links wasi:filesystem, so hand it an empty list of directories
	imports['wasi:filesystem/preopens'] = { getDirectories: () => [] };
	Object.assign(imports, boundedShim(imports));
	Object.assign(imports, closedCli(imports['wasi:io/streams'] as never, imports['wasi:clocks/monotonic-clock'] as never));

	return imports;
}

/**
 * The parts of the shim that would hold memory of the server for the component are replaced: random bytes are
 * bounded, and `wasi:http/types` (which the engine links but a plugin has no use for, as requests go through
 * `http-out`) is there by name only.
 */
function boundedShim(imports: Record<string, unknown>): Record<string, unknown> {
	const bytes = (length: bigint) => {
		if (length > MAX_RANDOM_BYTES) throw new Error(`at most ${MAX_RANDOM_BYTES} random bytes at once`);
		return randomFillSync(new Uint8Array(Number(length)));
	};

	class Refused {
		constructor() {
			throw new Error('wasi:http is not given to plugins');
		}
	}

	const random = imports['wasi:random/random'] as { getRandomU64: () => bigint };
	const insecure = imports['wasi:random/insecure'] as { getInsecureRandomU64: () => bigint } | undefined;
	const httpTypes = imports['wasi:http/types'] as Record<string, unknown> | undefined;

	return {
		'wasi:random/random': { getRandomBytes: bytes, getRandomU64: random.getRandomU64 },
		...(insecure ? { 'wasi:random/insecure': { getInsecureRandomBytes: bytes, getInsecureRandomU64: insecure.getInsecureRandomU64 } } : {}),
		...(httpTypes ? { 'wasi:http/types': Object.fromEntries(Object.getOwnPropertyNames(httpTypes).map(name => [name, Refused])) } : {}),
	};
}

/**
 * The component's standard streams, working directory, arguments and environment: nothing. The shim's own
 * would be the server's. What a component writes is thrown away (it has `logger` to say something).
 */
function closedCli(
	streams: { InputStream: { prototype: object }; OutputStream: { prototype: object } },
	monotonicClock: { subscribeDuration: (ns: bigint) => unknown },
) {
	const stream = (prototype: object, methods: Record<string, unknown>): object => {
		const dispose = () => {};
		return Object.assign(Object.create(prototype), methods, {
			subscribe: () => monotonicClock.subscribeDuration(0n),
			[Symbol.dispose]: dispose,
			[Symbol.for('dispose')]: dispose,
		});
	};

	const sink = () => stream(streams.OutputStream.prototype, {
		checkWrite: () => 65_536n,
		write: () => {},
		blockingWriteAndFlush: () => {},
		flush: () => {},
		blockingFlush: () => {},
		writeZeroes: () => {},
		blockingWriteZeroesAndFlush: () => {},
		splice: () => 0n,
		blockingSplice: () => 0n,
	});

	const closed = () => {
		// The `payload` of an Error is the `err` case of the `result`
		throw Object.assign(new Error('closed'), { payload: { tag: 'closed' } });
	};

	const empty = () => stream(streams.InputStream.prototype, { read: closed, blockingRead: closed, skip: closed, blockingSkip: closed });

	return {
		'wasi:cli/environment': { getEnvironment: () => [], getArguments: () => [], initialCwd: () => undefined },
		'wasi:cli/stdin': { getStdin: empty },
		'wasi:cli/stdout': { getStdout: sink },
		'wasi:cli/stderr': { getStderr: sink },
		'wasi:cli/terminal-stdin': { getTerminalStdin: () => undefined },
		'wasi:cli/terminal-stdout': { getTerminalStdout: () => undefined },
		'wasi:cli/terminal-stderr': { getTerminalStderr: () => undefined },
	};
}
