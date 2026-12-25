/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Finds the executor binary (`plugin-sidecar`) and asks it once which interfaces it runs (`describe`, see its
// `frames.md`). The answer is shown to admins and decides nothing about what runs.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** The entry of the answer this server needs, and the protocol of frames it speaks */
const WORLD = 'honi:plugin-host/backend-plugin';
const PROTOCOL = 1;
const DEADLINE_MS = 5_000;
/** Of the standard output, and of the standard error */
const OUTPUT_BYTES = 64 * 1024;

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

/** What the answer of `describe` says about this server. Entries and fields it does not know are not read */
function judge(path: string, output: string): SidecarStatus {
	const found: SidecarStatus = { ...NOT_CHECKED, state: 'versionMismatch', path };
	let answer: unknown;
	try {
		answer = JSON.parse(output);
	} catch {
		return { ...found, reason: output.trim() === '' ? 'the answer of describe is empty' : 'the answer of describe is not JSON' };
	}
	if (!isObject(answer) || !Array.isArray(answer.interfaces)) return { ...found, reason: 'the answer of describe has no list of interfaces' };
	found.wasmtime = textOrNull(answer.wasmtime);
	found.target = textOrNull(answer.target);
	const own = answer.interfaces.find((entry: unknown) => isObject(entry) && entry.world === WORLD) as Record<string, unknown> | undefined;
	if (own === undefined) return { ...found, reason: `it does not run the interface "${WORLD}"` };
	if (own.protocol !== PROTOCOL) return { ...found, reason: `protocol is ${quoted(own.protocol)}, this server speaks ${PROTOCOL}` };
	if (own.witSha256 !== _PLUGIN_WIT_SHA256_) return { ...found, reason: `witSha256 is ${quoted(own.witSha256)}, this server was built with "${_PLUGIN_WIT_SHA256_}"` };
	return { ...found, state: 'present' };
}

/** Runs `<path> describe` with no environment. A process that does not end in time is killed with SIGKILL */
function describe(path: string): Promise<SidecarStatus> {
	const failed = (state: SidecarStatus['state'], reason: string): SidecarStatus => ({ ...NOT_CHECKED, state, path, reason });
	return new Promise(done => {
		const failedToStart = (error: Error) => done(failed('cannotStart', `the OS did not start it: ${error.message}`));
		try {
			execFile(path, ['describe'], { env: {}, timeout: DEADLINE_MS, killSignal: 'SIGKILL', maxBuffer: OUTPUT_BYTES }, (error, stdout, stderr) => {
				if (error == null) return done(judge(path, stdout));
				// NOTE: `code` is the exit status, or the name of an error of Node or of the OS
				const code = error.code as number | string | null | undefined;
				if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return done(failed('versionMismatch', `describe wrote more than ${OUTPUT_BYTES} bytes`));
				if (error.killed) return done(failed('cannotStart', `describe did not end within ${DEADLINE_MS}ms`));
				// Also for an interpreter or loader that the file names and this machine lacks
				if (code === 'ENOENT' && !existsSync(path)) return done(failed('missing', 'there is no file there'));
				if (typeof code === 'number') return done(failed('cannotStart', `describe ended with status ${code}: ${stderr.trim().slice(0, 200)}`));
				if (error.signal != null) return done(failed('cannotStart', `describe was ended by ${error.signal}`));
				return failedToStart(error);
			});
		} catch (err) {
			// `spawn` throws for some errors of the OS instead of reporting them
			failedToStart(err as Error);
		}
	});
}

/** Looks for the binary and asks it. Does not start anything on an OS it is not made for */
export async function checkSidecar(rootDir: string, platform: NodeJS.Platform = process.platform): Promise<SidecarStatus> {
	if (platform !== 'linux') return { ...NOT_CHECKED, state: 'cannotStart', reason: `it does not run on this OS (${platform}), only on Linux` };
	return await describe(sidecarPath(rootDir));
}
