/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const server = await vi.hoisted(async () => (await import('./fake-stream.js')).fakeStream());
vi.mock('@/stream.js', () => ({ useStream: () => server.stream }));
vi.mock('@/accounts.js', () => ({ updateCurrentAccount: () => {} }));

describe('切られた知らせの取りこぼし', () => {
	// 見始めるのは 1 回だけなので、ケースごとに module を作り直す
	beforeEach(() => {
		vi.resetModules();
		server.reset();
		vi.useFakeTimers();
	});
	afterEach(() => vi.useRealTimers());

	/** 一覧の答えを、順に返す（尽きたら、最後の物を返し続ける） */
	async function watching(...answers: (ReadonlySet<string> | null)[]) {
		const { watchServerForDisabled } = await import('@/honiplug/server-watch.js');
		const lifetime = await import('@/honiplug/lifetime.js');
		const stopped: string[] = [];
		lifetime.onPluginStopped(id => stopped.push(id));
		const stillOn = vi.fn(async () => answers.length > 1 ? answers.shift()! : answers[0]);
		watchServerForDisabled(() => ['mine'], stillOn);
		return { stopped, stillOn };
	}

	const connect = async () => {
		server.stream.state = 'connected';
		server.all.emit('_connected_');
		await vi.advanceTimersByTimeAsync(0);
	};
	const disconnect = () => {
		server.stream.state = 'reconnecting';
		server.all.emit('_disconnected_');
	};

	test('最初の接続の前に切られた物は、最初につながった時に切る', async () => {
		const { stopped } = await watching(new Set());

		await connect();

		expect(stopped).toStrictEqual(['mine']);
	});

	test('もうつながっている時に見始めても、一覧を確かめる', async () => {
		server.stream.state = 'connected';

		const { stopped } = await watching(new Set());
		await vi.advanceTimersByTimeAsync(0);

		expect(stopped).toStrictEqual(['mine']);
	});

	test('つなぎ直した後の一覧が 1 回取れなくても、取り直して切る', async () => {
		const { stopped, stillOn } = await watching(new Set(['mine']), null, new Set());
		await connect();
		disconnect();

		await connect();
		await vi.advanceTimersByTimeAsync(2_000);

		expect(stopped).toStrictEqual(['mine']);
		expect(stillOn).toHaveBeenCalledTimes(3);
	});

	test('取れない間は、間を倍にして（長くて 1 分）取り直す', async () => {
		const { stillOn } = await watching(null);
		await connect();
		const calls: number[] = [];

		for (const passedInMs of [1_999, 1, 3_999, 1, 8_000, 16_000, 31_999, 1, 59_999, 1]) {
			await vi.advanceTimersByTimeAsync(passedInMs);
			calls.push(stillOn.mock.calls.length);
		}

		expect(calls).toStrictEqual([1, 2, 2, 3, 4, 5, 5, 6, 6, 7]);
	});

	test('切れたら、待っている取り直しはやめる', async () => {
		const { stillOn } = await watching(null);
		await connect();

		disconnect();
		await vi.advanceTimersByTimeAsync(600_000);

		expect(stillOn).toHaveBeenCalledTimes(1);
	});
});
