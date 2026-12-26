/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The one place that starts and ends a process of the executor that works on a component (`compile`, `serve`).
// Running it as another user, or in a sandbox of the OS, is a change here. (`describe` reads no component and
// is in binary.ts.)

import { spawn, type ChildProcess, type StdioOptions } from 'node:child_process';
import { endWithServer } from './binary.js';

/**
 * Starts the executor with no environment, as a direct child of this process: it ends itself when the thread
 * that started it ends, and refuses to run when the process that made its channel is not its parent. So it is
 * started from the main thread. The channel is a pipe of `spawn`, which no other child is given.
 * NOTE: the executor and this process have to be in the same time namespace: deadlines are of CLOCK_MONOTONIC.
 * Throws what `spawn` throws; other failures to start come as the `error` event of the child.
 */
export function startExecutor(binary: string, args: readonly string[], stdio: StdioOptions): ChildProcess {
	const child = spawn(binary, args, { stdio, env: {} });
	endWithServer(child);
	return child;
}

/** SIGKILL and nothing else: closing its channel is not enough, and another signal can leave it broken */
export function killExecutor(child: ChildProcess): void {
	child.kill('SIGKILL');
}
