/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Where the machine code of components is kept, and how it is made: `compile` of the executor writes it under
// a queue lock shared by every server of the same directory, a `serve` with the limits of production has to say
// `ready` with it, and only then it is put where it is looked for, with a record of its sha256 and size. Code
// without a record that fits is made again: what the server did not compute itself is not passed to `serve`.
// The record fits when the file is the one that was placed (its size, its number on the disk and the time it was
// last written); the sha256 of a file that exists is never computed again, and `serve` checks it when it reads.
//
//   <root>/compile.lock                               the queue: never removed or replaced
//   <root>/wasmtime-<version>-<compatibility>/
//     code/<sha256 of the component>.cwasm
//     record/<sha256 of the component>.json
//     tmp/                                            what is being written, under a new name each time
//
// Nothing here runs a plugin, and nothing that runs one uses this yet.

import { type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, openSync, readFileSync, realpathSync, type Stats } from 'node:fs';
import * as fs from 'node:fs/promises';
import { availableParallelism, setPriority } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { Duplex, Readable } from 'node:stream';
import { BUDGET, sidecarCompileArguments, sidecarLimitArguments } from '../plugin-budget.js';
import { inspectSidecar, shownText, type SidecarCode, type SidecarFound } from './binary.js';
import { killExecutor, startExecutor } from './launcher.js';

const SHA256 = /^[0-9a-f]{64}$/;
const VERSION_DIRECTORY = /^wasmtime-[0-9.]+-[0-9a-f]{64}$/;

/** `queued` for the queue of this cache, `compiling` once `go` is written, `checking` while the `serve` reads it */
export type PreparationPhase = 'queued' | 'compiling' | 'checking';

export type MachineCode = {
	/** Open for reading. The caller closes it */
	file: fs.FileHandle;
	/** Computed by a server from what its own `compile` wrote */
	sha256: string;
	bytes: number;
	compatibility: string;
	/** `present`: it was there; `compiled`: it was made now */
	how: 'present' | 'compiled';
	/** The executor that made or checked it, as it is named: what has to run it */
	binary: string;
	/** Keeps what holds this code from being swept as unused. For who runs it, once a day while it runs */
	markUsed: () => Promise<void>;
};

/**
 * `unusable`: trying again at once gives the same or is for the admin to look at; `waitingForMemory`: worth
 * trying later; `cancelled`: the requester gave it up
 */
export type NotPrepared = {
	ok: false;
	why: 'unusable' | 'waitingForMemory' | 'cancelled';
	reason: string;
	/** Of `unusable`: it stays so until the server starts again (or the executor, the plugin or the config is changed) */
	final?: boolean;
	/** Of `unusable`: `compile` refused the component; trying again is worth it only a few times */
	counted?: boolean;
};

export type Preparation = { ok: true; code: MachineCode } | NotPrepared;

export type ComponentToPrepare = {
	/** The file with the component */
	path: string;
	/** Of the bytes the plugin was approved with: other bytes are not compiled */
	sha256: string;
	/** What the plugin may have; the largest of the table when it says nothing */
	instanceMiB?: number;
};

export type PreparationOptions = {
	signal?: AbortSignal;
	onProgress?: (phase: PreparationPhase) => void;
};

export type CacheTimes = Record<keyof typeof BUDGET.runner.compile, number>;

export type CachePlaces = {
	/** Of the repository: where the executor is looked for when none is named */
	rootDir: string;
	cacheRoot: string;
	/** `cacheRoot` must not be inside this: whoever installs plugins must not be able to write there */
	pluginsDir: string;
	/** The sha256 of the components of the installed plugins: what a sweep keeps. Without it no code is removed */
	installed?: () => Iterable<string>;
	/** Values of the table replaced, for tests */
	times?: Partial<CacheTimes>;
	/** MiB of memory available, for tests */
	availableMiB?: () => number;
	warn?: (message: string) => void;
};

export type MachineCodeCache = {
	/**
	 * Usable machine code for this component, made if there is none. Requests for the same component in this
	 * process share one preparation; it stops when every requester has given up. Nothing of a failed or cancelled
	 * one is kept: the next request starts again.
	 */
	prepare(component: ComponentToPrepare, options?: PreparationOptions): Promise<Preparation>;
	/**
	 * `serve` ended before `ready` with this code. The code and its record are put aside (one is kept) and it is
	 * made again, once per start of the server; the second time the component stays unusable, with the reason.
	 */
	serveFailed(component: ComponentToPrepare, failed: { sha256: string }, reason: string, options?: PreparationOptions): Promise<Preparation>;
	/** Removes what has not been used for long, holding the queue as `compile` does, without compiling */
	sweep(signal?: AbortSignal): Promise<{ swept: boolean; reason: string | null }>;
};

/** The directory of the cache: the one `MISSKEY_PLUGIN_CACHE_DIR` names, else one beside the plugins */
export function pluginCacheRoot(pluginsDir: string): string {
	const named = process.env.MISSKEY_PLUGIN_CACHE_DIR;
	// An empty value names nothing
	return resolve(named != null && named !== '' ? named : `${dirname(pluginsDir)}/.plugin-cache`);
}

/** Where `path` is when its links are followed. What does not exist yet is below its nearest existing parent */
function realPath(path: string): string {
	try {
		return realpathSync(path);
	} catch (err) {
		const parent = dirname(path);
		if ((err as NodeJS.ErrnoException).code !== 'ENOENT' || parent === path) throw err;
		return join(realPath(parent), basename(path));
	}
}

/** Whether `path` is `directory` or below it, as the file system sees both */
export function isWithin(path: string, directory: string): boolean {
	const from = relative(realPath(resolve(directory)), realPath(resolve(path)));
	// NOTE: a name can begin with two dots, such as `..cache`
	return from === '' || (from !== '..' && !from.startsWith(`..${sep}`) && !isAbsolute(from));
}

/** Why a directory of the cache cannot be used: machine code found in it is run with the server's rights */
function ownershipProblem(path: string, found: Stats): string | null {
	if (!found.isDirectory()) return `${path} is not a directory`;
	if (process.getuid !== undefined && found.uid !== process.getuid()) return `${path} belongs to another user`;
	if ((found.mode & 0o022) !== 0) return `others can write into ${path}`;
	return null;
}

const unusable = (reason: string, final = false): NotPrepared => ({ ok: false, why: 'unusable', reason: shownText(reason), ...(final ? { final } : {}) });
const cancelled = (): NotPrepared => ({ ok: false, why: 'cancelled', reason: 'the request was given up' });

/** The component is not what was approved: it stays so until a restart */
class NotApproved extends Error {}
const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error);

/** Where one version keeps its files */
type Directory = { base: string; code: (sha256: string) => string; record: (sha256: string) => string; temporaries: string };

const versionName = (wasmtime: string, compatibility: string): string => `wasmtime-${wasmtime}-${compatibility}`;

function directoryOf(cacheRoot: string, name: string): Directory {
	const base = join(cacheRoot, name);
	return {
		base,
		code: sha256 => join(base, 'code', `${sha256}.cwasm`),
		record: sha256 => join(base, 'record', `${sha256}.json`),
		temporaries: join(base, 'tmp'),
	};
}

/**
 * `inode` and `modified` tell the file that was placed from one that was written or replaced since. `component` and
 * `version` name what it was made of and by: a code and its record that were renamed together do not fit
 */
type CodeRecord = { component: string; version: string; sha256: string; bytes: number; inode: string; modified: string; createdAt: string; checked: string[] };

async function readRecord(path: string, maxBytes: number): Promise<CodeRecord | null> {
	try {
		const file = await fs.open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		try {
			const found = await file.stat();
			if (!found.isFile() || found.size > maxBytes) return null;
			const record = JSON.parse(await file.readFile('utf8')) as Partial<CodeRecord> | null;
			if (typeof record?.sha256 !== 'string' || !SHA256.test(record.sha256) || !Number.isSafeInteger(record.bytes) || record.bytes! <= 0) return null;
			return record as CodeRecord;
		} finally {
			await file.close();
		}
	} catch {
		return null;
	}
}

/** The code of the component with its record, when both are there and the size fits */
async function openCode(directory: Directory, component: string, recordBytes: number): Promise<{ file: fs.FileHandle; record: CodeRecord } | null> {
	const record = await readRecord(directory.record(component), recordBytes);
	if (record === null) return null;
	let file: fs.FileHandle;
	try {
		file = await fs.open(directory.code(component), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	} catch {
		return null;
	}
	const found = await file.stat({ bigint: true });
	if (record.component === component && record.version === basename(directory.base)
		&& found.isFile() && found.size === BigInt(record.bytes) && String(found.ino) === record.inode && String(found.mtimeNs) === record.modified) {
		return { file, record };
	}
	await file.close();
	return null;
}

async function digest(path: string): Promise<{ sha256: string; bytes: number }> {
	const hash = createHash('sha256');
	let bytes = 0;
	// In pieces: the server goes on with other work between them
	const file = await fs.open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
	try {
		for await (const piece of file.createReadStream({ autoClose: false }) as AsyncIterable<Buffer>) {
			hash.update(piece);
			bytes += piece.length;
		}
	} finally {
		await file.close();
	}
	return { sha256: hash.digest('hex'), bytes };
}

/**
 * Opens a copy of the component that nothing else writes, after its bytes are what was approved. The copy has no
 * name any more when this returns: it goes with the descriptor.
 */
async function approvedCopy(component: ComponentToPrepare, temporaries: string): Promise<number> {
	const path = join(temporaries, `${randomUUID()}.wasm`);
	const source = await fs.open(component.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const found = await source.stat();
		if (!found.isFile() || found.size > BUDGET.manifest.componentBytes) throw new Error(`the component must be a file of at most ${BUDGET.manifest.componentBytes} bytes`);
		const copy = await fs.open(path, 'wx', 0o600);
		const hash = createHash('sha256');
		try {
			for await (const piece of source.createReadStream({ autoClose: false }) as AsyncIterable<Buffer>) {
				hash.update(piece);
				// `writeFile` writes all of the piece, where it is; `write` may write a part
				await copy.writeFile(piece);
			}
		} finally {
			await copy.close();
		}
		if (hash.digest('hex') !== component.sha256) throw new NotApproved('the component changed on disk since it was approved: restart to review it');
		return openSync(path, 'r');
	} finally {
		await source.close();
		await fs.rm(path, { force: true });
	}
}

/** What a child wrote to its standard error, at most `maxBytes`; the rest is read and dropped */
function reasonOf(stream: Readable, maxBytes: number): () => string {
	const pieces: Buffer[] = [];
	let bytes = 0;
	stream.on('error', () => {});
	stream.on('data', (piece: Buffer) => {
		if (bytes < maxBytes) pieces.push(piece.subarray(0, maxBytes - bytes));
		bytes += piece.length;
	});
	return () => shownText(Buffer.concat(pieces).toString().trim());
}

type Ending = { exit: number | null; signal: NodeJS.Signals | null };

/** When the child has closed, or could not be started at all. Listens to `error`, which would else end the server */
const ended = (child: ChildProcess): Promise<Ending> => new Promise(done => {
	child.once('close', (exit, signal) => done({ exit, signal }));
	child.on('error', () => {
		if (child.pid === undefined) done({ exit: null, signal: null });
	});
});

const howItEnded = ({ exit, signal }: Ending): string => signal === null ? `with status ${exit}` : `by ${signal}`;

/** What to do with the queue once it is ours: `go`, or close the channel */
type OnLocked = () => Promise<'go' | 'close'>;

type Compiled =
	/** Status 0 after `go` */
	| { kind: 'written' }
	/** Status 3 after the channel was closed here */
	| { kind: 'closed' }
	| { kind: 'cancelled' }
	/** `exit` is there when `compile` ended by itself */
	| { kind: 'failed'; reason: string; exit?: number | null };

/**
 * Starts `compile` and speaks `locked` / `go` with it. Its copies of the component and the output are closed
 * here, the queue's stays open: the caller closes it once the code is in place.
 */
async function compile(
	binary: string,
	files: { component: number; output: number; lock: number },
	times: CacheTimes,
	signal: AbortSignal,
	onLocked: OnLocked,
	onGo: () => void,
): Promise<Compiled> {
	let child: ChildProcess;
	try {
		child = startExecutor(binary,
			['compile', '--component-fd', '3', '--output-fd', '4', '--lock-fd', '5', '--fd', '6', ...sidecarCompileArguments(availableParallelism())],
			['ignore', 'pipe', 'pipe', files.component, files.output, files.lock, 'pipe']);
	} catch (err) {
		return { kind: 'failed', reason: `compile was not started: ${messageOf(err)}` };
	} finally {
		closeSync(files.component);
		closeSync(files.output);
	}
	const end = ended(child);
	// NOTE: the types of Node name five of the descriptors, this one is the seventh. None of them is there when the
	// OS had no descriptor left for them
	const channel = (child.stdio as unknown as (Duplex | null | undefined)[] | undefined)?.[6] ?? null;
	let failure: string | null = null;
	let closed = false;
	let gone = false;
	const stop = (reason: string) => {
		failure ??= reason;
		killExecutor(child);
	};
	child.on('error', err => stop(`compile was not started: ${err.message}`));
	if (child.stderr == null || channel === null) {
		stop('compile was not started');
		await end;
		return { kind: 'failed', reason: failure! };
	}
	const reason = reasonOf(child.stderr, times.stderrBytes);
	// The line of JSON is for information only
	child.stdout?.on('error', () => {}).resume();
	channel.on('error', () => {});
	let deadline: NodeJS.Timeout | undefined;
	const abort = () => killExecutor(child);
	signal.addEventListener('abort', abort, { once: true });
	if (signal.aborted) abort();
	let said = '';
	let locked = false;
	/** What is done while the queue is ours, which may outlast the child */
	let continuing: Promise<void> = Promise.resolve();
	channel.on('data', (piece: Buffer) => {
		if (locked) return;
		said += piece.toString('latin1').slice(0, 16);
		if (!said.includes('\n') && said.length < 'locked\n'.length) return;
		locked = true;
		if (said !== 'locked\n') {
			stop('compile did not say that it has the queue');
			return;
		}
		// The queue is waited for without a limit, the work is not
		deadline = setTimeout(() => stop(`compile did not end within ${times.deadlineMs}ms of having the queue`), times.deadlineMs);
		continuing = onLocked().then(decision => {
			if (signal.aborted || failure !== null || child.exitCode !== null || child.signalCode !== null) return;
			if (decision === 'close') {
				closed = true;
				channel.end();
				return;
			}
			// Before `go`, so that the threads it starts for the work have it
			setPriority(child.pid!, times.nice);
			gone = true;
			channel.write('go\n');
			onGo();
		}).catch((err: unknown) => stop(`compile could not be continued: ${messageOf(err)}`));
	});
	const how = await end;
	// The caller closes the queue next: nothing may still be working under it
	await continuing;
	clearTimeout(deadline);
	signal.removeEventListener('abort', abort);
	if (signal.aborted) return { kind: 'cancelled' };
	if (failure !== null) return { kind: 'failed', reason: failure };
	if (how.exit === 3 && closed) return { kind: 'closed' };
	if (how.exit === 0 && gone) return { kind: 'written' };
	return { kind: 'failed', reason: `compile ended ${howItEnded(how)}: ${reason()}`, exit: how.exit };
}

type Checked =
	| { kind: 'ready' }
	/** `serve` ended before `ready`: the code cannot be used with these limits, or it is damaged */
	| { kind: 'refused'; reason: string }
	/** `serve` was killed, and not by this server: the OS was short of memory, or somebody ended it */
	| { kind: 'killed'; reason: string }
	| { kind: 'cancelled' }
	| { kind: 'failed'; reason: string };

/** What of the first frame is read */
type Frame = { t?: unknown; compatibility?: unknown };

/** Starts `serve` with the limits of production, reads its first frame, and ends it. No frame is sent */
async function check(
	binary: string,
	code: number,
	sha256: string,
	limits: string[],
	compatibility: string,
	times: CacheTimes,
	signal: AbortSignal,
): Promise<Checked> {
	let child: ChildProcess;
	try {
		child = startExecutor(binary, ['serve', '--fd', '3', '--code-fd', '4', '--code-sha256', sha256, ...limits],
			['ignore', 'ignore', 'pipe', 'pipe', code]);
	} catch (err) {
		return { kind: 'failed', reason: `serve was not started: ${messageOf(err)}` };
	}
	const end = ended(child);
	const channel = ((child.stdio as ChildProcess['stdio'] | undefined)?.[3] ?? null) as Duplex | null;
	let verdict: Checked | null = null;
	const finish = (found: Checked) => {
		verdict ??= found;
		killExecutor(child);
	};
	child.on('error', err => finish({ kind: 'failed', reason: `serve was not started: ${err.message}` }));
	if (child.stderr == null || channel === null) {
		finish({ kind: 'failed', reason: 'serve was not started' });
		await end;
		return verdict!;
	}
	const reason = reasonOf(child.stderr, times.stderrBytes);
	channel.on('error', () => {});
	const deadline = setTimeout(() => finish({ kind: 'failed', reason: `serve did not say \`ready\` within ${times.checkDeadlineMs}ms` }), times.checkDeadlineMs);
	const abort = () => finish({ kind: 'cancelled' });
	signal.addEventListener('abort', abort, { once: true });
	if (signal.aborted) abort();
	// One frame: a length of 4 bytes and that much JSON
	let buffered = Buffer.alloc(0);
	channel.on('data', (piece: Buffer) => {
		if (verdict !== null) return;
		buffered = Buffer.concat([buffered, piece]);
		if (buffered.length < 4) return;
		const length = buffered.readUInt32LE(0);
		if (length > BUDGET.runner.process.frameKiB * 1024) {
			finish({ kind: 'failed', reason: 'the first frame of serve is larger than a frame may be' });
			return;
		}
		if (buffered.length < 4 + length) return;
		let frame: Frame | null = null;
		try {
			frame = JSON.parse(buffered.subarray(4, 4 + length).toString()) as Frame;
		} catch {
			// Said below
		}
		if (frame?.t !== 'ready') finish({ kind: 'failed', reason: 'the first frame of serve is not `ready`' });
		else if (frame.compatibility !== compatibility) finish({ kind: 'failed', reason: 'serve reads code of another compatibility than describe said' });
		else finish({ kind: 'ready' });
	});
	const how = await end;
	clearTimeout(deadline);
	signal.removeEventListener('abort', abort);
	return verdict ?? { kind: how.signal === 'SIGKILL' ? 'killed' : 'refused', reason: `serve ended ${howItEnded(how)} before \`ready\`: ${reason()}` };
}

/** MiB of memory the machine has free for new work */
function memAvailableMiB(): number {
	const found = /^MemAvailable:\s+(\d+) kB$/m.exec(readFileSync('/proc/meminfo', 'utf8'));
	return found === null ? Number.POSITIVE_INFINITY : Math.floor(Number(found[1]) / 1024);
}

async function olderThan(path: string, ms: number): Promise<boolean> {
	return Date.now() - (await fs.lstat(path)).mtimeMs > ms;
}

/** Only directories of this shape: anything else in the root, the queue file among it, is not ours to remove */
async function versionDirectories(cacheRoot: string): Promise<string[]> {
	const entries = await fs.readdir(cacheRoot, { withFileTypes: true });
	return entries.filter(entry => entry.isDirectory() && VERSION_DIRECTORY.test(entry.name)).map(entry => entry.name);
}

async function namesIn(path: string): Promise<string[]> {
	// A link may lead to what is not ours
	const found = await fs.lstat(path).catch(() => null);
	return found?.isDirectory() ? await fs.readdir(path).catch(() => []) : [];
}

/** Does one removal or touch of a sweep. One that fails (another process was first, no permission) stops nothing */
async function alone(work: () => Promise<void>, warn: (message: string) => void): Promise<void> {
	try {
		await work();
	} catch (err) {
		warn(`The plugin cache could not be swept: ${messageOf(err)}`);
	}
}

/** Only while the queue is held: what a compile is writing would be among the temporaries */
async function sweepCache(cacheRoot: string, current: ReadonlySet<string>, installed: ReadonlySet<string> | null, times: CacheTimes, warn: (message: string) => void): Promise<void> {
	for (const name of await versionDirectories(cacheRoot)) {
		const directory = directoryOf(cacheRoot, name);
		await alone(async () => {
			if (!current.has(name) && await olderThan(directory.base, times.unusedMs)) {
				await fs.rm(directory.base, { recursive: true, force: true });
				return;
			}
			for (const file of await namesIn(directory.temporaries)) {
				const path = join(directory.temporaries, file);
				await alone(async () => {
					if (await olderThan(path, times.temporaryMs)) await fs.rm(path, { force: true, recursive: true });
				}, warn);
			}
			if (installed === null || !current.has(name)) return;
			const now = new Date();
			for (const kind of ['record', 'code']) {
				for (const file of await namesIn(join(directory.base, kind))) {
					const component = file.slice(0, 64);
					const path = join(directory.base, kind, file);
					if (!SHA256.test(component)) continue;
					// A record says when its component was last installed or used: code without one has its own date. The
					// date of code is part of what its record says, and is left alone
					await alone(async () => {
						if (installed.has(component)) {
							if (kind === 'record') await fs.utimes(path, now, now);
						} else if (await olderThan(await fs.lstat(directory.record(component)).then(() => directory.record(component), () => path), times.unusedMs)) {
							await fs.rm(path, { force: true });
						}
					}, warn);
				}
			}
		}, warn);
	}
}

type JobResult = { ok: true; how: MachineCode['how']; directory: Directory; compatibility: string; binary: string } | NotPrepared;

type Job = {
	controller: AbortController;
	waiting: number;
	phase: PreparationPhase | null;
	listeners: Set<(phase: PreparationPhase) => void>;
	done: Promise<JobResult>;
};

export function createMachineCodeCache(places: CachePlaces): MachineCodeCache {
	const times: CacheTimes = { ...BUDGET.runner.compile, ...places.times };
	const available = places.availableMiB ?? memAvailableMiB;
	const warn = places.warn ?? (() => {});
	const jobs = new Map<string, Job>();
	/** How often `serve` ended before `ready` with code of one component, and why it then stays unusable */
	const refusals = new Map<string, number>();
	const broken = new Map<string, string>();
	/** Settles when what a report found is put aside; with what to answer when it is not to be made again */
	const rebuilding = new Map<string, Promise<NotPrepared | null>>();

	/** Why nothing is read from or written into the cache root, or null. A root that is not there yet is made later */
	async function placeProblem(): Promise<string | null> {
		try {
			if (isWithin(places.cacheRoot, places.pluginsDir)) return 'the plugin cache directory must be outside the plugins directory';
			const found = await fs.stat(places.cacheRoot).catch((err: NodeJS.ErrnoException) => {
				if (err.code === 'ENOENT') return null;
				throw err;
			});
			return found === null ? null : ownershipProblem(places.cacheRoot, found);
		} catch (err) {
			return `the plugin cache directory cannot be looked at: ${messageOf(err)}`;
		}
	}

	const inspect = async (): Promise<SidecarFound> => await inspectSidecar(places.rootDir);

	const executorProblem = ({ status }: SidecarFound): NotPrepared => unusable(status.state === 'present'
		? 'the executor names no version that code could be kept under'
		: `the executor is ${status.state}: ${status.reason}`, status.state !== 'cannotStart');

	const jobKey = (component: ComponentToPrepare): string => `${component.sha256}/${component.instanceMiB ?? BUDGET.runner.instance.memoryMiB}`;

	/** Counts a `serve` that ended before `ready`. The second one of this start of the server is final */
	function refusal(verdictKey: string, reason: string): boolean {
		const count = (refusals.get(verdictKey) ?? 0) + 1;
		refusals.set(verdictKey, count);
		if (count >= 2) broken.set(verdictKey, reason);
		return count >= 2;
	}

	/** The problem of a directory of the version that is there and not to be trusted, or null after all are made */
	async function prepareDirectory(directory: Directory): Promise<string | null> {
		for (const path of [places.cacheRoot, directory.base, join(directory.base, 'code'), join(directory.base, 'record'), directory.temporaries]) {
			await fs.mkdir(path, { recursive: true, mode: 0o700 });
			const problem = ownershipProblem(path, await fs.stat(path));
			if (problem !== null) return problem;
		}
		// Used now: a sweep of a server of another version does not take it while this one waits for the queue
		await touch([directory.base]);
		return null;
	}

	const currentNames = (code: SidecarCode): Set<string> => new Set(code.compatibilities.map(compatibility => versionName(code.wasmtime, compatibility)));

	const installedNow = (): Set<string> | null => places.installed === undefined ? null : new Set(places.installed());

	async function touch(paths: string[]): Promise<void> {
		const now = new Date();
		for (const path of paths) await fs.utimes(path, now, now).catch(() => {});
	}

	async function sweepSafely(code: SidecarCode): Promise<void> {
		try {
			await sweepCache(places.cacheRoot, currentNames(code), installedNow(), times, warn);
		} catch (err) {
			warn(`The plugin cache could not be swept: ${messageOf(err)}`);
		}
	}

	/** Puts the record beside the code: the old record goes first, so that it never names another code */
	async function place(directory: Directory, component: string, temporary: string, record: CodeRecord): Promise<void> {
		const written = join(directory.temporaries, `${randomUUID()}.json`);
		await fs.writeFile(written, JSON.stringify(record), { flag: 'wx', mode: 0o600 });
		try {
			await fs.rm(directory.record(component), { force: true });
			await fs.rename(temporary, directory.code(component));
			await fs.rename(written, directory.record(component));
		} finally {
			await fs.rm(written, { force: true });
		}
	}

	type Made = JobResult | { ok: false; why: 'refused'; reason: string };

	/** One `compile`, from the queue to the code in its place */
	async function make(job: Job, component: ComponentToPrepare, limits: string[], report: (phase: PreparationPhase) => void): Promise<Made> {
		const { signal } = job.controller;
		// Asked again right before: the file may have been replaced since
		const found = await inspect();
		if (found.code === null) return executorProblem(found);
		const binary = found.binary!;
		const code = found.code;
		const name = versionName(code.wasmtime, code.compatibility);
		const directory = directoryOf(places.cacheRoot, name);
		const problem = await prepareDirectory(directory);
		if (problem !== null) return unusable(problem, true);
		const output = join(directory.temporaries, `${randomUUID()}.cwasm`);
		let lock: number | null = null;
		try {
			// The queue first: a descriptor opened after it would be left open when opening it fails
			lock = openSync(join(places.cacheRoot, 'compile.lock'), 'a', 0o600);
			const componentFile = await approvedCopy(component, directory.temporaries);
			let outputFile: number;
			try {
				outputFile = openSync(output, 'wx', 0o600);
			} catch (err) {
				closeSync(componentFile);
				throw err;
			}
			// A requester that gave up meanwhile has nothing started for it
			if (signal.aborted) {
				closeSync(componentFile);
				closeSync(outputFile);
				return cancelled();
			}
			let decided = null as null | 'present' | 'memory';
			report('queued');
			const compiled = await compile(binary, { component: componentFile, output: outputFile, lock }, times, signal, async () => {
				await sweepSafely(code);
				// Another process may have made it while this one waited for the queue
				const there = await openCode(directory, component.sha256, times.recordBytes);
				if (there !== null) {
					await there.file.close();
					decided = 'present';
					return 'close';
				}
				if (available() < times.availableMiB) {
					decided = 'memory';
					return 'close';
				}
				return 'go';
			}, () => report('compiling'));
			if (compiled.kind === 'cancelled') return cancelled();
			// Status 1 is what `compile` says of the component: that counts against the plugin
			if (compiled.kind === 'failed') return compiled.exit === 1 ? { ...unusable(compiled.reason), counted: true } : unusable(compiled.reason);
			if (compiled.kind === 'closed') {
				if (decided === 'present') return { ok: true, how: 'present', directory, compatibility: code.compatibility, binary };
				return { ok: false, why: 'waitingForMemory', reason: `less than ${times.availableMiB} MiB of memory is available` };
			}
			const written = await digest(output);
			if (written.bytes === 0) return unusable('compile ended with status 0 and wrote nothing');
			report('checking');
			const reading = openSync(output, 'r');
			let checked: Checked;
			try {
				checked = await check(binary, reading, written.sha256, limits, code.compatibility, times, signal);
			} finally {
				closeSync(reading);
			}
			if (checked.kind === 'cancelled' || signal.aborted) return cancelled();
			if (checked.kind === 'refused') return { ok: false, why: 'refused', reason: checked.reason };
			if (checked.kind === 'killed') return { ok: false, why: 'waitingForMemory', reason: checked.reason };
			if (checked.kind === 'failed') return unusable(checked.reason);
			const file = await fs.stat(output, { bigint: true });
			await place(directory, component.sha256, output, {
				...written, component: component.sha256, version: name, inode: String(file.ino), modified: String(file.mtimeNs), createdAt: new Date().toISOString(), checked: limits,
			});
			return { ok: true, how: 'compiled', directory, compatibility: code.compatibility, binary };
		} finally {
			// Only now may another compile have the queue: the code is in its place, or nothing is
			if (lock !== null) closeSync(lock);
			await fs.rm(output, { force: true });
		}
	}

	async function run(job: Job, component: ComponentToPrepare, report: (phase: PreparationPhase) => void): Promise<JobResult> {
		const place = await placeProblem();
		if (place !== null) return unusable(place, true);
		const limits = sidecarLimitArguments(component.instanceMiB);
		if (!limits.ok) return unusable(limits.problem, true);
		for (;;) {
			const found = await inspect();
			if (found.code === null) return executorProblem(found);
			const name = versionName(found.code.wasmtime, found.code.compatibility);
			const verdictKey = `${name}/${jobKey(component)}`;
			const verdict = broken.get(verdictKey);
			if (verdict !== undefined) return unusable(verdict, true);
			if (job.controller.signal.aborted) return cancelled();
			const directory = directoryOf(places.cacheRoot, name);
			const there = await openCode(directory, component.sha256, times.recordBytes);
			if (there !== null) {
				await there.file.close();
				// What is found is run: the directories that hold it have to be this user's alone
				const problem = await prepareDirectory(directory);
				if (problem !== null) return unusable(problem, true);
				return { ok: true, how: 'present', directory, compatibility: found.code.compatibility, binary: found.binary! };
			}
			const made = await make(job, component, limits.args, report);
			if (made.ok || made.why !== 'refused') return made;
			// Once more, then it stays unusable
			if (refusal(verdictKey, made.reason)) return unusable(made.reason, true);
		}
	}

	function start(key: string, component: ComponentToPrepare): Job {
		const job = { controller: new AbortController(), waiting: 0, phase: null, listeners: new Set() } as unknown as Job;
		const report = (phase: PreparationPhase) => {
			job.phase = phase;
			for (const listener of job.listeners) listener(phase);
		};
		job.done = run(job, component, report)
			.catch((err: unknown) => unusable(`the machine code could not be prepared: ${messageOf(err)}`, err instanceof NotApproved))
			.finally(() => {
				if (jobs.get(key) === job) jobs.delete(key);
			});
		jobs.set(key, job);
		return job;
	}

	async function prepare(component: ComponentToPrepare, options: PreparationOptions = {}): Promise<Preparation> {
		const { signal, onProgress } = options;
		if (!SHA256.test(component.sha256)) return unusable('the sha256 of the component is not one');
		const key = jobKey(component);
		/** How often what a preparation placed was not there to be opened */
		let lost = 0;
		for (;;) {
			if (signal?.aborted) return cancelled();
			const job = jobs.get(key) ?? start(key, component);
			job.waiting++;
			// What a requester does with a phase does not decide how the preparation goes
			const listener = onProgress === undefined ? null : (phase: PreparationPhase) => {
				try {
					onProgress(phase);
				} catch (err) {
					warn(`A listener of the preparation of machine code failed: ${messageOf(err)}`);
				}
			};
			if (listener !== null) {
				job.listeners.add(listener);
				if (job.phase !== null) listener(job.phase);
			}
			let abort = () => {};
			const givenUp = new Promise<null>(done => {
				abort = () => done(null);
				signal?.addEventListener('abort', abort, { once: true });
			});
			const result = await Promise.race([job.done, givenUp]);
			signal?.removeEventListener('abort', abort);
			job.waiting--;
			if (listener !== null) job.listeners.delete(listener);
			if (result === null || signal?.aborted) {
				// The last one to give up ends the preparation, and waits until nothing of it runs
				if (job.waiting === 0) {
					if (jobs.get(key) === job) jobs.delete(key);
					job.controller.abort();
					await job.done;
				}
				return cancelled();
			}
			if (!result.ok) return result;
			// Each requester has a file of its own
			const there = await openCode(result.directory, component.sha256, times.recordBytes);
			// Put aside meanwhile: asked again. Once: on a disk where a placed file never fits its record this would
			// compile without end
			if (there === null) {
				if (++lost > 1) return unusable('the machine code that was placed does not fit its record');
				continue;
			}
			const markUsed = () => touch([result.directory.base, result.directory.record(component.sha256)]);
			await markUsed();
			return { ok: true, code: { file: there.file, sha256: there.record.sha256, bytes: there.record.bytes, compatibility: result.compatibility, how: result.how, binary: result.binary, markUsed } };
		}
	}

	/** Moves the code and its record beside their place, over what was put aside before */
	async function putAside(directory: Directory, component: string, failed: string): Promise<void> {
		const record = await readRecord(directory.record(component), times.recordBytes);
		// Made again meanwhile: what is there is not what failed
		if (record !== null && record.sha256 !== failed) return;
		for (const [from, to] of [[directory.record(component), `${directory.record(component)}.aside`], [directory.code(component), `${directory.code(component)}.aside`]]) {
			await fs.rename(from, to).catch((err: NodeJS.ErrnoException) => {
				if (err.code !== 'ENOENT') throw err;
			});
		}
	}

	async function discard(component: ComponentToPrepare, failed: string, reason: string): Promise<NotPrepared | null> {
		const found = await inspect();
		if (found.code === null) return executorProblem(found);
		const name = versionName(found.code.wasmtime, found.code.compatibility);
		if (refusal(`${name}/${jobKey(component)}`, shownText(reason))) return unusable(reason, true);
		await putAside(directoryOf(places.cacheRoot, name), component.sha256, failed);
		return null;
	}

	async function serveFailed(component: ComponentToPrepare, failed: { sha256: string }, reason: string, options: PreparationOptions = {}): Promise<Preparation> {
		const key = jobKey(component);
		// Several reports while one is dealt with are one failure
		const underWay = rebuilding.get(key);
		if (underWay !== undefined) return await underWay ?? await prepare(component, options);
		const discarding = discard(component, failed.sha256, reason);
		rebuilding.set(key, discarding);
		try {
			return await discarding ?? await prepare(component, options);
		} finally {
			rebuilding.delete(key);
		}
	}

	async function sweep(signal: AbortSignal = new AbortController().signal): Promise<{ swept: boolean; reason: string | null }> {
		const place = await placeProblem();
		if (place !== null) return { swept: false, reason: place };
		const found = await inspect();
		if (found.code === null) return { swept: false, reason: executorProblem(found).reason };
		const code = found.code;
		const directory = directoryOf(places.cacheRoot, versionName(code.wasmtime, code.compatibility));
		const problem = await prepareDirectory(directory);
		if (problem !== null) return { swept: false, reason: problem };
		// `compile` has to be given a component and an output; it reads neither before `go`. Among the temporaries, so
		// that one that is left behind goes with them
		const placeholder = join(directory.temporaries, `${randomUUID()}.sweep`);
		const lock = openSync(join(places.cacheRoot, 'compile.lock'), 'a', 0o600);
		try {
			const output = openSync(placeholder, 'wx', 0o600);
			const component = openSync(placeholder, 'r');
			await fs.rm(placeholder, { force: true });
			let swept = false;
			const compiled = await compile(found.binary!, { component, output, lock }, times, signal, async () => {
				await sweepSafely(code);
				swept = true;
				return 'close';
			}, () => {});
			if (compiled.kind === 'closed') return { swept, reason: null };
			return { swept, reason: compiled.kind === 'failed' ? compiled.reason : cancelled().reason };
		} finally {
			closeSync(lock);
		}
	}

	return { prepare, serveFailed, sweep };
}
