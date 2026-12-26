/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Finds the executor binary (`plugin-sidecar`) and asks it which interfaces it runs (`describe`, see its
// `frames.md`). The state is shown to admins. The Wasmtime version and the compatibility values name the
// directories the machine code is kept in (sidecar/machine-code.ts). Whether a plugin runs is not decided by it.

import { execFile, type ChildProcess, type ExecFileException } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { oneLine } from '../plugin-log.js';

/** The entry of the answer this server needs, and the protocol of frames it speaks */
const WORLD = 'honi:plugin-host/backend-plugin';
const PROTOCOL = 1;
const DEADLINE_MS = 5_000;
/** Of the standard output, and of the standard error */
const OUTPUT_BYTES = 64 * 1024;
/** The shapes of the two values that name a directory: nothing else does */
const COMPATIBILITY = /^[0-9a-f]{64}$/;
const WASMTIME = /^[0-9.]{1,128}$/;
/** What turns the direction of text: `oneLine` lets it through, and a list of admins must not be rewritten by it */
const DIRECTION = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

export const SIDECAR_STATES = ['notChecked', 'present', 'missing', 'versionMismatch', 'cannotStart'] as const;

export type SidecarStatus = {
	state: typeof SIDECAR_STATES[number];
	/** The file that was looked for */
	path: string | null;
	/** Why it is not `present`. It can quote what the binary said */
	reason: string | null;
	/** As the binary says them */
	wasmtime: string | null;
	target: string | null;
};

export const NOT_CHECKED: SidecarStatus = { state: 'notChecked', path: null, reason: null, wasmtime: null, target: null };

/** What the machine code is named after. Never shown */
export type SidecarCode = {
	wasmtime: string;
	/** Of the entry this server needs */
	compatibility: string;
	/** Of every entry that has one: what a sweep keeps */
	compatibilities: readonly string[];
};

/**
 * `code` is there only for a `present` binary whose values may name a directory. `binary` is the file that was
 * asked, as it is named (`status.path` is made fit to show); null when none was looked for
 */
export type SidecarFound = { status: SidecarStatus; code: SidecarCode | null; binary: string | null };

/** Children that must not outlive this process */
const running = new Set<ChildProcess>();

function killRunning(): void {
	for (const child of running) child.kill('SIGKILL');
}

/**
 * Kills `child` when this process exits, until the child has closed. Node does not end children by itself, and
 * the shutdown hooks of NestJS do not run on the SIGTERM of production.
 */
export function endWithServer(child: ChildProcess): void {
	if (running.size === 0) process.once('exit', killRunning);
	running.add(child);
	const gone = () => {
		running.delete(child);
		if (running.size === 0) process.off('exit', killRunning);
	};
	child.once('close', gone);
	// One that was never started may not be said to close
	child.once('error', () => {
		if (child.pid === undefined) gone();
	});
}

/**
 * The file that `MISSKEY_PLUGIN_SIDECAR` names, else the one below the repository. Always a whole path, so that
 * `PATH` is never searched: another program of the same name must not be started.
 */
function sidecarPath(rootDir: string): string {
	const named = process.env.MISSKEY_PLUGIN_SIDECAR;
	// An empty value names nothing
	return resolve(named != null && named !== '' ? named : join(rootDir, 'plugin-sidecar/bin/plugin-sidecar'));
}

/** A value of the answer, for a reason. NOTE: writing out a deep one overflows the stack, so none is written */
const quoted = (value: unknown): string => typeof value === 'object' && value !== null ? 'a list or an object' : String(JSON.stringify(value)).slice(0, 80);

const textOrNull = (value: unknown): string | null => typeof value === 'string' ? value.slice(0, 128) : null;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const isCompatibility = (value: unknown): value is string => typeof value === 'string' && COMPATIBILITY.test(value);

/** What another program said, made fit to show: one line, and nothing that turns the text */
export const shownText = (text: string): string => oneLine(text).replace(DIRECTION, ' ');

const shown = (text: string | null): string | null => text === null ? null : shownText(text);

const notPresent = (state: SidecarStatus['state'], path: string | null, reason: string): SidecarFound =>
	({ status: { ...NOT_CHECKED, state, path: shown(path), reason: shown(reason) }, code: null, binary: path });

/** What the answer of `describe` says about this server. Entries and fields it does not know are not read */
function judge(path: string, output: string): SidecarFound {
	const found: SidecarStatus = { ...NOT_CHECKED, state: 'versionMismatch', path: shown(path) };
	const no = (reason: string): SidecarFound => ({ status: { ...found, reason: shown(reason) }, code: null, binary: path });
	let answer: unknown;
	try {
		answer = JSON.parse(output);
	} catch {
		return no(output.trim() === '' ? 'the answer of describe is empty' : 'the answer of describe is not JSON');
	}
	if (!isObject(answer) || !Array.isArray(answer.interfaces)) return no('the answer of describe has no list of interfaces');
	const version = answer.wasmtime;
	found.wasmtime = shown(textOrNull(version));
	found.target = shown(textOrNull(answer.target));
	const entries = (answer.interfaces as unknown[]).filter(isObject);
	const named = entries.filter(entry => entry.world === WORLD);
	if (named.length === 0) return no(`it does not run the interface "${WORLD}"`);
	// Of several entries of the same world the one that fits is used; without one, the first says why none does
	const own = named.find(entry => entry.protocol === PROTOCOL && entry.witSha256 === _PLUGIN_WIT_SHA256_) ?? named[0];
	if (own.protocol !== PROTOCOL) return no(`protocol is ${quoted(own.protocol)}, this server speaks ${PROTOCOL}`);
	if (own.witSha256 !== _PLUGIN_WIT_SHA256_) return no(`witSha256 is ${quoted(own.witSha256)}, this server was built with "${_PLUGIN_WIT_SHA256_}"`);
	if (typeof version === 'string' && !WASMTIME.test(version)) return no(`wasmtime is ${quoted(version)}, not a version number`);
	const compatibilities = entries.map(entry => entry.compatibility).filter(value => value !== undefined);
	const unfit = compatibilities.find(value => !isCompatibility(value));
	if (unfit !== undefined || !isCompatibility(own.compatibility)) {
		return no(`compatibility is ${quoted(unfit ?? own.compatibility)}, not 64 hexadecimal digits`);
	}
	// NOTE: without a version there is nothing to name a directory after, and then nothing is kept
	const code = typeof version === 'string'
		? { wasmtime: version, compatibility: own.compatibility, compatibilities: [...new Set(compatibilities.filter(isCompatibility))] }
		: null;
	return { status: { ...found, state: 'present' }, code, binary: path };
}

type Answered = { error: ExecFileException | null; stdout: string; stderr: string };

/** Runs `<path> describe` with no environment. A process that does not end in time is killed with SIGKILL */
function describe(path: string): Promise<Answered> {
	return new Promise(done => {
		const child = execFile(path, ['describe'], { env: {}, timeout: DEADLINE_MS, killSignal: 'SIGKILL', maxBuffer: OUTPUT_BYTES },
			(error, stdout, stderr) => done({ error, stdout, stderr }));
		endWithServer(child);
	});
}

const notStarted = (path: string | null, error: unknown): SidecarFound =>
	notPresent('cannotStart', path, `the OS did not start it: ${error instanceof Error ? error.message : String(error)}`);

function classify(path: string, { error, stdout, stderr }: Answered): SidecarFound {
	if (error == null) return judge(path, stdout);
	// NOTE: `code` is the exit status, or the name of an error of Node or of the OS
	const code = error.code as number | string | null | undefined;
	if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
		// NOTE: Node names the stream in the message
		return error.message.startsWith('stderr')
			? notPresent('cannotStart', path, `describe wrote more than ${OUTPUT_BYTES} bytes to its standard error`)
			: notPresent('versionMismatch', path, `describe wrote more than ${OUTPUT_BYTES} bytes`);
	}
	if (error.killed) return notPresent('cannotStart', path, `describe did not end within ${DEADLINE_MS}ms`);
	// Also for an interpreter or loader that the file names and this machine lacks
	if (code === 'ENOENT' && !existsSync(path)) return notPresent('missing', path, 'there is no file there');
	if (typeof code === 'number') return notPresent('cannotStart', path, `describe ended with status ${code}: ${stderr.trim().slice(0, 200)}`);
	if (error.signal != null) return notPresent('cannotStart', path, `describe was ended by ${error.signal}`);
	return notStarted(path, error);
}

/** Looks for the binary and asks it. Does not start anything on an OS it is not made for. Never throws */
export async function inspectSidecar(rootDir: string, platform: NodeJS.Platform = process.platform): Promise<SidecarFound> {
	if (platform !== 'linux') return notPresent('cannotStart', null, `it does not run on this OS (${platform}), only on Linux`);
	let path: string | null = null;
	let answered: Answered;
	try {
		path = sidecarPath(rootDir);
		answered = await describe(path);
	} catch (err) {
		// `spawn` throws for some errors of the OS instead of reporting them
		return notStarted(path, err);
	}
	try {
		return classify(path, answered);
	} catch (err) {
		return notPresent('versionMismatch', path, `the answer of describe could not be judged: ${err instanceof Error ? err.message : String(err)}`);
	}
}

/** What `inspectSidecar` says, for the admins */
export async function checkSidecar(rootDir: string, platform: NodeJS.Platform = process.platform): Promise<SidecarStatus> {
	return (await inspectSidecar(rootDir, platform)).status;
}
