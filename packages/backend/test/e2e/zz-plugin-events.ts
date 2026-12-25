/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * The `blockingDeleted` core event, and channel messages for one user. Run with MISSKEY_PLUGINS_DIR holding the
 * `relay` and `crier` plugins (plugin-sources/plugins). The tests build on each other.
 */
process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { afterEach, beforeAll, describe, test, vi } from 'vitest';
import { api, connectStream, signup } from '../utils.js';
import type { WebSocket } from 'ws';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (path: string, params: any, me?: any) => api(path as never, params as never, me) as Promise<{ status: number; body: any }>;
const settle = () => new Promise(resolve => setTimeout(resolve, 1500));

describe('plugin host: blockingDeleted and messages for one user', () => {
	let root: any;
	let alice: any;
	let bob: any;
	let carol: any;
	let sockets: WebSocket[] = [];

	beforeAll(async () => {
		root = await signup({ username: 'root' });
		alice = await signup({ username: 'relay_alice' });
		bob = await signup({ username: 'relay_bob' });
		carol = await signup({ username: 'relay_carol' });
	}, 120_000);

	afterEach(() => {
		for (const socket of sockets) socket.close();
		sockets = [];
	});

	const listed = async (name: string) => (await call('admin/plugins/list', {}, root)).body.find((p: any) => p.name === name);
	const update = async (name: string, more: Record<string, unknown>) => {
		assert.strictEqual((await call('admin/plugins/update', { name, ...more }, root)).status, 204);
	};
	const enable = async (name: string) => update(name, { enabled: true, declarationDigest: (await listed(name)).declarationDigest });

	const block = async (blocker: any, blockee: any) => assert.strictEqual((await call('blocking/create', { userId: blockee.id }, blocker)).status, 200);
	const unblock = async (blocker: any, blockee: any) => assert.strictEqual((await call('blocking/delete', { userId: blockee.id }, blocker)).status, 200);

	/** What `relay` was told in this run: the plugin's own data outlives the test database */
	const log = async () => {
		const all = (await call('relay/log', {}, alice)).body as { events: { name: string; payload: any }[]; refused: string[] };
		const ours = [alice.id, bob.id, carol.id];
		return {
			events: all.events.filter(event => ours.includes(event.payload.blockerId)),
			refused: all.refused.filter(entry => entry.startsWith(`${alice.id} `)),
		};
	};
	const toldTimes = async (count: number) => vi.waitFor(async () => assert.strictEqual((await log()).events.length, count), { timeout: 10_000 });

	/** What the connection gets from the channel */
	const listen = async (user: any, channel: string) => {
		// Not before the plugin is there: connecting to a channel nobody has takes the test server down
		await vi.waitFor(async () => assert.strictEqual((await listed(channel.split(':')[0])).usable, true), { timeout: 15_000 });
		const messages: any[] = [];
		sockets.push(await connectStream(user, channel as never, message => messages.push(message)));
		return messages;
	};
	const got = (messages: any[]) => messages.map(message => [message.type, message.body]);

	test('a plugin that nobody has approved is not told', async () => {
		await block(alice, carol);
		await unblock(alice, carol);
		await settle();
		await enable('relay');
		await enable('crier');
		assert.deepStrictEqual((await log()).events, []);
	});

	test('the list for approval says what a subscriber is told', async () => {
		const relay = await listed('relay');
		assert.deepStrictEqual(relay.coreEvents.map((e: any) => [e.name, e.whileTurnedOff]), [['blockingDeleted', false]]);
		assert.match(relay.coreEvents[0].receives, /who unblocked whom/);
		assert.deepStrictEqual(relay.declaration.subscribes, ['blockingDeleted']);
		assert.deepStrictEqual(relay.afterTurnOff.events, []);
		assert.deepStrictEqual((await listed('crier')).coreEvents, []);
	});

	test('a subscriber is told once for each unblock, with who unblocked whom; others are not told', async () => {
		await block(alice, bob);
		await unblock(alice, bob);
		await toldTimes(1);
		await block(carol, alice);
		await unblock(carol, alice);
		await toldTimes(2);
		await settle();
		assert.deepStrictEqual((await log()).events, [
			{ name: 'blockingDeleted', payload: { blockerId: alice.id, blockeeId: bob.id } },
			{ name: 'blockingDeleted', payload: { blockerId: carol.id, blockeeId: alice.id } },
		]);
		assert.strictEqual((await call('crier/log', {}, alice)).body.told, null);
	});

	test('a message for one user reaches the signed-in connections of that user alone', async () => {
		await block(alice, bob);
		// Connected while still blocked: the connection's own list of blockers is out of date after the unblock
		const first = await listen(bob, 'relay:news');
		const second = await listen(bob, 'relay:news');
		const others = [await listen(alice, 'relay:news'), await listen(carol, 'relay:news'), await listen(null, 'relay:news')];
		await unblock(alice, bob);
		await vi.waitFor(() => assert.ok(first.length > 0 && second.length > 0), { timeout: 10_000 });
		await settle();
		for (const mine of [first, second]) assert.deepStrictEqual(got(mine), [['one', { about: alice.id, seen: 1 }]]);
		assert.deepStrictEqual(others.map(got), [[], [], []]);
	});

	test('nothing arrives when the recipient mutes the subject', async () => {
		assert.strictEqual((await call('mute/create', { userId: alice.id }, bob)).status, 204);
		await block(alice, bob);
		const messages = await listen(bob, 'relay:news');
		const before = (await log()).events.length;
		await unblock(alice, bob);
		await toldTimes(before + 1);
		await settle();
		assert.deepStrictEqual(messages, []);
		assert.strictEqual((await call('mute/delete', { userId: alice.id }, bob)).status, 204);
	});

	test('while an event is handled, a user it does not name can be neither recipient nor subject', async () => {
		assert.strictEqual((await call('relay/outsider', { userId: carol.id }, alice)).status, 200);
		// Reachable by the plugin, which is still not enough here
		assert.strictEqual((await call('relay/hello', {}, carol)).status, 200);
		const messages = await listen(carol, 'relay:news');
		// Only alice's unblocks are counted here; earlier ones may have been answered too
		const before = (await log()).refused.length;
		await block(alice, bob);
		await unblock(alice, bob);
		await vi.waitFor(async () => assert.strictEqual((await log()).refused.length, before + 2), { timeout: 10_000 });
		const refused = (await log()).refused.slice(before);
		assert.match(refused[0], /recipient is outside the scope/);
		assert.match(refused[1], /in the scope of the request as its subject/);
		await settle();
		assert.deepStrictEqual(messages, []);
	});

	test('a request can address a reachable user, and a block made after that user connected counts', async () => {
		assert.strictEqual((await call('relay/hello', {}, bob)).status, 200);
		const messages = await listen(bob, 'relay:news');
		const send = async (params: Record<string, unknown>) => (await call('relay/send', params, alice)).body.result as string;
		const stranger = await signup({ username: 'relay_dave' });
		assert.match(await send({ to: stranger.id }), /recipient is outside the scope/);
		assert.strictEqual(await send({ to: bob.id }), 'ok');
		await vi.waitFor(() => assert.strictEqual(messages.length, 1), { timeout: 10_000 });
		await block(alice, bob);
		assert.strictEqual(await send({ to: bob.id }), 'ok');
		assert.strictEqual(await send({ to: bob.id, type: 'plain' }), 'ok');
		await settle();
		assert.strictEqual(messages.length, 1);
		await unblock(alice, bob);
		await block(bob, alice);
		assert.strictEqual(await send({ to: bob.id, type: 'plain' }), 'ok');
		await settle();
		assert.deepStrictEqual(messages.filter(message => message.type === 'plain'), []);
		await unblock(bob, alice);
	});

	test('a message for everyone follows an unblock made after the viewer connected', async () => {
		// Users of its own: the part under test is in a plugin that needs nothing new of the host
		const erin = await signup({ username: 'relay_erin' });
		const frank = await signup({ username: 'relay_frank' });
		await enable('crier');
		await block(erin, frank);
		const messages = await listen(frank, 'crier:news');
		await call('crier/say', {}, erin);
		await settle();
		assert.deepStrictEqual(messages, []);
		await unblock(erin, frank);
		await call('crier/say', {}, erin);
		await vi.waitFor(() => assert.deepStrictEqual(got(messages), [['one', { about: erin.id }]]), { timeout: 5000 });
	});

	test('the users of an unblock are not hidden by what visitors may see', async () => {
		assert.strictEqual((await call('admin/update-meta', { ugcVisibilityForVisitor: 'none' }, root)).status, 204);
		try {
			await block(alice, bob);
			const messages = await listen(bob, 'relay:news');
			await unblock(alice, bob);
			await vi.waitFor(() => assert.deepStrictEqual(got(messages), [['one', { about: alice.id, seen: 1 }]]), { timeout: 10_000 });
		} finally {
			await call('admin/update-meta', { ugcVisibilityForVisitor: 'local' }, root);
		}
	});

	test('an event not declared for one user cannot be sent to one, and the approval list says which can', async () => {
		const relay = await listed('relay');
		assert.deepStrictEqual(relay.declaration.channels[0].events, [
			{ name: 'all', filter: 'none' },
			{ name: 'one', filter: 'subject', toOne: true },
			{ name: 'plain', filter: 'none', toOne: true },
		]);
		assert.strictEqual((await call('relay/hello', {}, bob)).status, 200);
		const messages = await listen(bob, 'relay:news');
		const res = await call('relay/send', { to: bob.id, type: 'all' }, alice);
		assert.match(res.body.result, /not declared for one user \(toOne\): news\/all/);
		await settle();
		assert.deepStrictEqual(messages, []);
	});

	test('a turned-off or revoked subscriber is not told', async () => {
		await settle();
		const before = (await log()).events.length;
		for (const off of [{ enabled: false }, { revoke: true }]) {
			await update('relay', off);
			await block(alice, carol);
			await unblock(alice, carol);
			await settle();
			await enable('relay');
			assert.strictEqual((await log()).events.length, before, JSON.stringify(off));
		}
		await block(alice, carol);
		await unblock(alice, carol);
		await toldTimes(before + 1);
	});
});
