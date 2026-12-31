/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { afterEach, beforeAll, describe, test, vi } from 'vitest';
import { connectStream, role, signup } from '../../utils.js';
import { approvePlugin, call, updatePlugin } from '../../resources/honiplug/api.js';
import type * as misskey from 'misskey-js';
import type { WebSocket } from 'ws';

type User = misskey.entities.SignupResponse;
type Message = { type: string; body: { target: string } };

describe('HoniPlug: events and streams', () => {
	let root: User;
	let alice: User;
	let bob: User;
	let carol: User;
	let sockets: WebSocket[] = [];

	beforeAll(async () => {
		root = await signup({ username: 'root' });
		alice = await signup({ username: 'alice' });
		bob = await signup({ username: 'bob' });
		carol = await signup({ username: 'carol' });
		await approvePlugin(root, 'probe');
		await call('probe/join', {}, bob);
	}, 1000 * 60 * 2);

	afterEach(() => {
		for (const socket of sockets) socket.close();
		sockets = [];
	});

	const run = async (op: string, params: Record<string, unknown> = {}, me = alice) => (await call('probe/run', { op, ...params }, me)).body;
	const settle = () => new Promise(resolve => setTimeout(resolve, 1000));

	const listen = async (user: User | undefined, channel = 'probe:news'): Promise<Message[]> => {
		const messages: Message[] = [];
		sockets.push(await connectStream(user!, channel as keyof misskey.Channels, ({ type, body }) => messages.push({ type, body })));
		return messages;
	};

	/** 知らされた本体のイベントのうち、この人が出るもの */
	const told = async (userId: string) => (await run('told')).value.map((json: string) => JSON.parse(json)).filter((event: object) => Object.values(event).includes(userId));

	test('全員への知らせは、ブロックした相手とミュートした人には届かない', async () => {
		const [toBob, toCarol, toVisitor] = [await listen(bob), await listen(carol), await listen(undefined)];

		await run('publish', { target: alice.id });
		await vi.waitFor(() => assert.deepStrictEqual([toBob.length, toCarol.length, toVisitor.length], [1, 1, 1]));
		assert.deepStrictEqual(toBob[0], { type: 'about', body: { target: alice.id } });

		// つないだ後のブロックも効く。間に入った人（alice）がした、ほかの人（bob）についての知らせも届かない
		await call('blocking/create', { userId: carol.id }, alice);
		await run('publish', { target: alice.id });
		await run('publish', { target: bob.id });
		await vi.waitFor(() => assert.strictEqual(toBob.length, 3));
		await settle();
		assert.strictEqual(toCarol.length, 1);

		await call('blocking/delete', { userId: carol.id }, alice);
		await call('mute/create', { userId: alice.id }, carol);
		const muting = await listen(carol);
		await run('publish', { target: alice.id });
		await settle();
		assert.deepStrictEqual(muting, []);
		await call('mute/delete', { userId: alice.id }, carol);
	});

	test('利用者の投稿を見せない設定なら、ログインしていない人には届かない', async () => {
		await call('admin/update-meta', { ugcVisibilityForVisitor: 'none' }, root);
		const toVisitor = await listen(undefined);
		await run('publish', { target: alice.id });
		await settle();
		assert.deepStrictEqual(toVisitor, []);
		await call('admin/update-meta', { ugcVisibilityForVisitor: 'local' }, root);
	});

	test('1 人への知らせは、その人だけに届く。ブロックの間は届かず、送った側には分からない', async () => {
		const [toBob, toCarol] = [await listen(bob), await listen(carol)];
		const send = () => run('publish-to', { to: bob.id, target: alice.id });
		assert.strictEqual((await send()).ok, true);
		await vi.waitFor(() => assert.strictEqual(toBob.length, 1));

		const main = await listen(bob, 'main');
		await call('blocking/create', { userId: alice.id }, bob);
		assert.strictEqual((await send()).ok, true);
		assert.strictEqual((await run('send-user-event', { type: 'ping', target: bob.id })).ok, true);
		await settle();
		assert.strictEqual(toBob.length, 1);
		assert.ok(!main.some(message => message.type === 'probe:ping'));
		assert.deepStrictEqual(toCarol, []);

		await call('blocking/delete', { userId: alice.id }, bob);
		await run('send-user-event', { type: 'ping', target: bob.id });
		await vi.waitFor(() => assert.ok(main.some(message => message.type === 'probe:ping')));
	});

	test('ブロックの解除は 1 回ずつ知らされ、その中では、出てきた人にだけ送れる', async () => {
		for (const count of [1, 2]) {
			await call('blocking/create', { userId: carol.id }, alice);
			const [toCarol, toBob] = [await listen(carol), await listen(bob)];
			await call('blocking/delete', { userId: carol.id }, alice);

			await vi.waitFor(() => assert.deepStrictEqual(toCarol, [{ type: 'about', body: { target: alice.id } }]));
			assert.strictEqual((await told(carol.id)).filter(({ name }: { name: string }) => name === 'blockingDeleted').length, count + 1);
			assert.deepStrictEqual(toBob, []);
		}
	});

	test('凍結と削除は 1 回だけ知らされ、無効の間も届くが、取り消した後は届かない', async () => {
		const suspend = async (username: string) => {
			const user = await signup({ username });
			await call('admin/suspend-user', { userId: user.id }, root);
			await settle();
			return user.id;
		};

		const deleted = await signup({ username: 'deleted' });
		await call('admin/accounts/delete', { userId: deleted.id }, root);
		const first = await suspend('suspended1');
		await updatePlugin(root, 'probe', { enabled: false });
		const whileOff = await suspend('suspended2');
		await updatePlugin(root, 'probe', { approvedDigest: null });
		const whileRevoked = await suspend('suspended3');
		await approvePlugin(root, 'probe');

		const names = async (userId: string) => (await told(userId)).map(({ name }: { name: string }) => name);
		assert.deepStrictEqual(await names(deleted.id), ['userDeleted']);
		assert.deepStrictEqual(await names(first), ['userSuspended']);
		assert.deepStrictEqual(await names(whileOff), ['userSuspended']);
		assert.deepStrictEqual(await names(whileRevoked), []);
	});

	test('承認の取り消しは購読を終わらせ、無効にしたことは開いている画面に伝わる', async () => {
		const main: string[] = [];
		const socket = await connectStream(bob, 'main', () => {});
		sockets.push(socket);
		socket.on('message', data => main.push(JSON.parse(data.toString()).type));
		const messages = await listen(bob);

		await updatePlugin(root, 'probe', { approvedDigest: null });
		await vi.waitFor(() => assert.ok(main.includes('honiPlugDisabled')));
		await approvePlugin(root, 'probe');
		await run('publish', { target: alice.id });
		await settle();
		assert.deepStrictEqual(messages, []);
	});

	test('ロールを付けると、本人の画面に、許可を読み直すよう伝わる', async () => {
		const messages = await listen(bob, 'main');
		const { id } = await role(root, {}, {});
		await call('admin/roles/assign', { roleId: id, userId: bob.id }, root);
		await vi.waitFor(() => assert.ok(messages.some(({ type }) => type === 'honiPlugPermissionsChanged')));
	});
});
