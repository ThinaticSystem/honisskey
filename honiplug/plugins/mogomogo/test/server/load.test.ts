/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, approvePlugin, beforeAll, call, connectStream, describe, signup, test, vi } from 'honiplug-test/server';
import { startCallServer } from './call-server.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

const OFFER = { sdp: 'v=0\r\n', tracks: [{ trackName: 'audio', mid: '0' }] };
/** Short enough for a test: a session is then gone 7 seconds after its last keep-alive */
const INTERVAL_SEC = 2;

describe('mogomogo: a slow call server, and browsers that go away', () => {
	let root: any;
	let viewer: any;
	let sfu: Awaited<ReturnType<typeof startCallServer>>;
	let socket: Awaited<ReturnType<typeof connectStream>> | undefined;
	/** Who the viewer was told has stopped, and the closes the call server had answered by then */
	let stopped: { userId: string; closed: number }[] = [];

	/** Sets the interval of the keep-alive; without one the plugin's own */
	const configure = async (keepAliveIntervalSec?: number) => {
		const config = { ...sfu.config, ...(keepAliveIntervalSec === undefined ? {} : { keepAliveIntervalSec }) };
		const res = await approvePlugin(root, 'mogomogo', { config });
		assert.strictEqual(res.status, 204, JSON.stringify(res.body));
	};

	const speak = async (user: any) => {
		const res = await call('mogomogo/speak/start', OFFER, user);
		assert.strictEqual(res.status, 200);
		return res.body.sessionId as string;
	};

	const listenTo = async (listener: any, host: any) => {
		const res = await call('mogomogo/listen/start', { userId: host.id }, listener);
		assert.strictEqual(res.status, 200);
		return res.body.sessionId as string;
	};

	const stoppedOf = (user: any) => stopped.filter(told => told.userId === user.id);

	const users = async (prefix: string, count: number) => {
		const made: any[] = [];
		for (let i = 0; i < count; i++) made.push(await signup({ username: `${prefix}${i}` }));
		return made;
	};

	beforeAll(async () => {
		root = await signup({ username: 'root' });
		viewer = await signup({ username: 'load_viewer' });
		sfu = await startCallServer();
		await configure();
		socket = await connectStream(viewer, 'mogomogo:mogomogoingUsers' as never, message => {
			if (message.type === 'stopped') stopped.push({ userId: (message.body as { userId: string }).userId, closed: sfu.control.closed });
		});
	}, 120_000);

	afterAll(() => {
		socket?.close();
		sfu.close();
	});

	afterEach(() => {
		sfu.control.delayMs = () => 0;
		sfu.control.closed = 0;
		stopped = [];
	});

	test('while many start at once, the list and a keep-alive are answered or refused as busy soon, and who speaks stays', async () => {
		const [speaker, ...starting] = await users('load_busy', 9);
		const sessionId = await speak(speaker);
		sfu.control.delayMs = operation => operation === 'createSession' || operation === 'createTrack' ? 2_000 : 0;

		const starts = starting.map(user => call('mogomogo/speak/start', OFFER, user));
		await sleep(500);

		const timed = async (path: string, params: any) => {
			const began = performance.now();
			const res = await call(path, params, speaker);
			return { res, ms: performance.now() - began };
		};

		const answers = await Promise.all([timed('mogomogo/users', {}), timed('mogomogo/speak/keep-alive', { sessionId })]);
		for (const { res, ms } of answers) {
			assert.ok(ms < 3_500, `${ms}`);
			assert.ok(res.status === 200 || res.body.error.code === 'HONIPLUG_BUSY', JSON.stringify(res.body));
		}

		const started = await Promise.all(starts);
		for (const res of started) assert.ok(res.status === 200 || (res.status === 503 && res.body.error.code === 'HONIPLUG_BUSY'), JSON.stringify(res.body));
		assert.ok(started.some(res => res.status === 200));

		sfu.control.delayMs = () => 0;
		assert.strictEqual((await call('mogomogo/speak/keep-alive', { sessionId }, speaker)).status, 200);
		assert.deepStrictEqual(stoppedOf(speaker), []);
		for (const user of [speaker, ...starting]) await call('mogomogo/speak/stop', {}, user);
	}, 120_000);

	test('everyone is in the list, also more than the host gives at once', async () => {
		const speakers = await users('load_many', 101);
		for (const speaker of speakers) await speak(speaker);

		const { body } = await call('mogomogo/users', {}, viewer);
		assert.deepStrictEqual(body.map((user: any) => user.id).sort(), speakers.map(speaker => speaker.id).sort());

		for (const speaker of speakers) await call('mogomogo/speak/stop', {}, speaker);
	}, 120_000);

	test('two keep-alives may be missed; after three the session is gone, said once', async () => {
		const [speaker, listener] = await users('load_alive', 2);
		await configure(INTERVAL_SEC);
		assert.strictEqual((await call('mogomogo/config', {}, speaker)).body.keepAliveIntervalSec, INTERVAL_SEC);
		const sessionId = await speak(speaker);
		const listening = await listenTo(listener, speaker);
		const keepAlive = () => Promise.all([
			call('mogomogo/speak/keep-alive', { sessionId }, speaker),
			call('mogomogo/listen/keep-alive', { sessionId: listening }, listener),
		]);

		// The first two of three are missed, twice: one that arrives starts the count anew
		for (let i = 0; i < 2; i++) {
			await sleep(3 * INTERVAL_SEC * 1000);
			const [spoken, heard] = await keepAlive();
			assert.deepStrictEqual([spoken.status, heard.status, heard.body.isMogomogoing], [200, 200, true]);
		}
		assert.deepStrictEqual(stoppedOf(speaker), []);

		const lastAlive = performance.now();
		await vi.waitFor(() => assert.strictEqual(stoppedOf(speaker).length, 1), { timeout: 20_000 });
		assert.ok(performance.now() - lastAlive >= 3 * INTERVAL_SEC * 1000);
		await sleep(2_500);
		assert.strictEqual(stoppedOf(speaker).length, 1);
		const [spoken, heard] = await keepAlive();
		assert.deepStrictEqual([spoken.body.error.code, heard.body.error.code], ['NOT_MOGOMOGOING', 'NO_SUCH_LISTEN_SESSION']);
	}, 60_000);

	test('the end is said before a slow call server is told, and what it is not told in one round waits for the next', async () => {
		const [speaker, ...listeners] = await users('load_gone', 6);
		await configure(INTERVAL_SEC);
		await speak(speaker);
		for (const listener of listeners) await listenTo(listener, speaker);
		// All five in one call would take longer than the 30s a call has
		sfu.control.delayMs = operation => operation === 'closeTrack' ? 8_000 : 0;

		await vi.waitFor(() => assert.strictEqual(stoppedOf(speaker).length, 1), { timeout: 20_000 });
		assert.strictEqual(stoppedOf(speaker)[0].closed, 0);
		await vi.waitFor(() => assert.strictEqual(sfu.control.closed, listeners.length), { timeout: 80_000, interval: 200 });
		await sleep(2_500);
		assert.deepStrictEqual([stoppedOf(speaker).length, sfu.control.closed], [1, listeners.length]);
	}, 150_000);

	test('a mogomogo whose time is up and that a moderator stops before the clean-up is still said to have stopped, once', async () => {
		const [speaker] = await users('load_late', 1);
		await configure(INTERVAL_SEC);
		await speak(speaker);
		await sleep(3.5 * INTERVAL_SEC * 1000 + 100);
		assert.strictEqual((await call('admin/mogomogo/stop', { userId: speaker.id }, root)).status, 200);
		await sleep(2_500);
		assert.strictEqual(stoppedOf(speaker).length, 1);
	}, 60_000);

	test('a moderator who stops it just as its time runs out, while the call server is slow, has it said once', async () => {
		const [speaker] = await users('load_twice', 1);
		await configure(INTERVAL_SEC);
		await speak(speaker);
		sfu.control.delayMs = operation => operation === 'closeTrack' ? 4_000 : 0;
		// Half a second before its time is up: the clean-up comes while the call server is still being told
		await sleep(3.5 * INTERVAL_SEC * 1000 - 500);
		assert.strictEqual((await call('admin/mogomogo/stop', { userId: speaker.id }, root)).status, 200);
		await sleep(2_500);
		assert.strictEqual(stoppedOf(speaker).length, 1);
	}, 60_000);

	test('who starts again while the call server is still told of the end of the last one stays', async () => {
		const [speaker] = await users('load_again', 1);
		await configure();
		await speak(speaker);

		/** The closes the call server had answered when the speaker was told of the moderator */
		const told: number[] = [];
		const own = await connectStream(speaker, 'main', message => {
			if ((message.type as string) === 'mogomogo:mogomogoStoppedByModerator') told.push(sfu.control.closed);
		});

		try {
			sfu.control.delayMs = operation => operation === 'closeTrack' ? 4_000 : 0;
			const stopping = call('admin/mogomogo/stop', { userId: speaker.id }, root);
			await sleep(1_500);
			const sessionId = await speak(speaker);
			assert.strictEqual((await stopping).status, 200);
			assert.strictEqual((await call('mogomogo/speak/keep-alive', { sessionId }, speaker)).status, 200);
			assert.strictEqual((await call('mogomogo/show', { userId: speaker.id }, viewer)).body.isMogomogoing, true);
			// Told once each, the speaker before the call server had answered
			assert.deepStrictEqual([stoppedOf(speaker).length, told], [1, [0]]);
		} finally {
			own.close();
			sfu.control.delayMs = () => 0;
			await call('mogomogo/speak/stop', {}, speaker);
		}
	}, 60_000);
});
