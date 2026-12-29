/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const fakes = vi.hoisted(() => {
	/** 宛先（全員あての stream か、本人あての main）と知らせの名前ごとの、聞き手 */
	const listeners = new Map<string, ((body?: unknown) => void)[]>();
	const listen = (to: string) => (type: string, listener: (body?: unknown) => void) => listeners.set(`${to}:${type}`, [...listeners.get(`${to}:${type}`) ?? [], listener]);
	const tell = (to: string, type: string) => (listeners.get(`${to}:${type}`) ?? []).forEach(listener => listener(null));
	const api = vi.fn();
	const update = vi.fn();
	const realtime = { value: true };
	return {
		listeners, tell, api, update, realtime,
		stream: { state: 'initializing', on: listen('all'), useChannel: () => ({ on: listen('main') }) },
	};
});

vi.mock('@/stream.js', () => ({ useStream: () => fakes.stream }));
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: fakes.api }));
vi.mock('@/accounts.js', () => ({ updateCurrentAccount: fakes.update }));
vi.mock('@/i.js', () => ({ $i: { id: 'me', policies: {} } }));
vi.mock('@/store.js', () => ({ store: { s: { get realtimeMode() { return fakes.realtime.value; } } } }));
vi.mock('@/preferences.js', () => ({ prefer: { s: { pollingInterval: 3 } } }));

const me = (policies: Record<string, boolean>) => ({ id: 'me', name: 'someone else would not be told', policies });
const reads = () => fakes.api.mock.calls.filter(([endpoint]) => endpoint === 'i').length;

beforeEach(() => {
	// 聞き始めるのは 1 回だけなので、ケースごとに module を作り直す
	vi.resetModules();
	vi.useFakeTimers();
	fakes.listeners.clear();
	fakes.api.mockReset().mockImplementation(async () => me({ 'p:flag': false }));
	fakes.update.mockReset();
	fakes.realtime.value = true;
});
afterEach(() => vi.useRealTimers());

describe('許可が変わった知らせ', () => {
	const watching = async () => {
		const ports = await import('@/honiplug-ports.js');
		ports.watchServerForDisabled(() => [], async () => new Set());
		return ports;
	};

	test('全員あての知らせは、5 秒までのばらつきを入れて取り直し、決まりだけを取り込む', async () => {
		await watching();
		vi.spyOn(Math, 'random').mockReturnValue(0.5);

		fakes.tell('all', 'pluginPermissionsChanged');
		await vi.advanceTimersByTimeAsync(2_499);
		expect(reads()).toBe(0);
		await vi.advanceTimersByTimeAsync(1);

		expect(reads()).toBe(1);
		expect(fakes.update.mock.calls).toStrictEqual([[{ policies: { 'p:flag': false } }]]);
		vi.mocked(Math.random).mockRestore();
	});

	test('本人あての知らせは、すぐ取り直す。待っている間の知らせは、1 回にまとめる', async () => {
		await watching();

		fakes.tell('all', 'pluginPermissionsChanged');
		fakes.tell('main', 'pluginPermissionsChanged');
		fakes.tell('main', 'pluginPermissionsChanged');
		await vi.advanceTimersByTimeAsync(5_000);

		expect(reads()).toBe(1);
	});

	test('取れなければ、間を空けて取り直す', async () => {
		await watching();
		fakes.api.mockReset().mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue(me({ 'p:flag': true }));

		fakes.tell('main', 'pluginPermissionsChanged');
		await vi.advanceTimersByTimeAsync(2_000);

		expect(reads()).toBe(2);
		expect(fakes.update.mock.calls).toStrictEqual([[{ policies: { 'p:flag': true } }]]);
	});

	test('つながり直した時は、切れていた間の分として取り直す。最初の接続では取り直さない', async () => {
		await watching();

		fakes.tell('all', '_connected_');
		await vi.advanceTimersByTimeAsync(5_000);
		expect(reads()).toBe(0);
		fakes.tell('all', '_disconnected_');
		fakes.tell('all', '_connected_');
		await vi.advanceTimersByTimeAsync(5_000);

		expect(reads()).toBe(1);
	});

	test('リアルタイムモードを切っていると、プラグインが呼ぶのに合わせて、60 秒より詰めずに取り直す', async () => {
		fakes.realtime.value = false;
		const ports = (await import('@/honiplug-ports.js')).createClientPorts('p');
		fakes.api.mockImplementation(async endpoint => endpoint === 'i' ? me({ 'p:flag': false }) : []);
		const poll = async () => {
			await ports.api('p/list');
			await vi.advanceTimersByTimeAsync(0);
			return reads();
		};

		const counted = [await poll()];
		for (const passedInMs of [10_000, 49_999, 1, 1_000, 58_999, 1]) {
			await vi.advanceTimersByTimeAsync(passedInMs);
			counted.push(await poll());
		}

		expect(counted).toStrictEqual([0, 0, 0, 1, 1, 1, 2]);
	});

	test('リアルタイムモードでは、プラグインが呼んでも取り直さない', async () => {
		const ports = (await import('@/honiplug-ports.js')).createClientPorts('p');
		await vi.advanceTimersByTimeAsync(60_000);

		await ports.api('p/list');
		await vi.advanceTimersByTimeAsync(0);

		expect(reads()).toBe(0);
	});
});
