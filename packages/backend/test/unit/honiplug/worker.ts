/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { MessageChannel, Worker } from 'node:worker_threads';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, test } from 'vitest';
import { waitForAnswer } from '@/core/honiplug/runtime/plugin-worker.js';

// The wait runs as its source text in a thread of its own, followed by the read that a host call does next
const WAITER = `
const { parentPort, workerData, receiveMessageOnPort } = require('node:worker_threads');
(${waitForAnswer.toString()})(new Int32Array(workerData.signal));
parentPort.postMessage(receiveMessageOnPort(workerData.port)?.message);
`;

describe('the wait of a host call', () => {
	test('goes on after a wake-up that carries no answer, and gets the answer sent later', async () => {
		const signal = new Int32Array(new SharedArrayBuffer(4));
		const { port1, port2 } = new MessageChannel();
		const worker = new Worker(WAITER, { eval: true, workerData: { signal: signal.buffer, port: port2 }, transferList: [port2] });

		try {
			const got = new Promise((resolve, reject) => {
				worker.once('message', resolve);
				worker.once('error', reject);
			});

			// The wake-up of an earlier answer, arriving during this wait: the value is still 0
			while (Atomics.notify(signal, 0) !== 1) await sleep(1);
			await sleep(50);

			port1.postMessage({ ok: true, value: 'the answer' });
			Atomics.store(signal, 0, 1);
			Atomics.notify(signal, 0);

			await expect(got).resolves.toEqual({ ok: true, value: 'the answer' });
		} finally {
			port1.close();
			await worker.terminate();
		}
	});
});
