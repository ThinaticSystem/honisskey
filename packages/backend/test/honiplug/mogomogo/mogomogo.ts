/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { describe, beforeAll, afterAll, afterEach, test, vi } from 'vitest';
import { api as coreApi, castAsError, connectStream, role, signup, waitFire } from '../../utils.js';
import { approvePlugin, listedPlugin, updatePlugin } from '../../resources/honiplug/api.js';
import { startCallServer } from './call-server.mjs';
import type * as misskey from 'misskey-js';
import type { WebSocket } from 'ws';

// 通話サーバーは call-server.mjs の偽物を使う。
// 音の中身や接続のしかたは mogomogo ライブラリのテストで確かめているので、ここでは誰が何をできるかだけを見る

const OFFER = { sdp: 'v=0\r\n', tracks: [{ trackName: 'audio', mid: '0' }] };

// プラグインが足す口は misskey-js に型が無いので、送る物と読む物をここに書く
type Session = { sessionId: string };
type MogomogoEndpoints = {
	'mogomogo/config': { req: Record<string, never>; res: { iceServers: unknown[] } };
	'mogomogo/users': { req: Record<string, never>; res: { id: string }[] };
	'mogomogo/show': { req: { userId: string }; res: { isMogomogoing: boolean } };
	'mogomogo/speak/start': { req: typeof OFFER; res: Session };
	'mogomogo/speak/keep-alive': { req: Session; res: Record<string, unknown> };
	'mogomogo/speak/stop': { req: Partial<Session>; res: null };
	'mogomogo/listen/start': { req: { userId: string }; res: Session };
	'mogomogo/listen/keep-alive': { req: Session; res: { isMogomogoing: boolean } };
	'admin/mogomogo/stop': { req: { userId: string }; res: { wasMogomogoing: boolean } };
};

type Endpoints = misskey.Endpoints & MogomogoEndpoints;
const api = <E extends keyof Endpoints>(path: E, params: Endpoints[E]['req'], me?: misskey.entities.SignupResponse) =>
	coreApi(path as keyof misskey.Endpoints, params as never, me) as Promise<{ status: number; body: Endpoints[E]['res'] }>;

const MOGOMOGOING = 'mogomogo:mogomogoingUsers' as keyof misskey.Channels;

/** モゴモゴを始めて、セッションIDを返す */
async function startMogomogo(user: misskey.entities.SignupResponse): Promise<string> {
	const res = await api('mogomogo/speak/start', OFFER, user);
	assert.strictEqual(res.status, 200);
	return res.body.sessionId;
}

/** 聞き耳を立てて、聞くセッションのIDを返す */
async function startListening(listener: misskey.entities.SignupResponse, host: misskey.entities.SignupResponse): Promise<string> {
	const res = await api('mogomogo/listen/start', { userId: host.id }, listener);
	assert.strictEqual(res.status, 200);
	return res.body.sessionId;
}

async function mogomogoingUserIds(viewer: misskey.entities.SignupResponse): Promise<string[]> {
	const res = await api('mogomogo/users', {}, viewer);
	assert.strictEqual(res.status, 200);
	return res.body.map(user => user.id);
}

describe('Mogomogo', () => {
	let root: misskey.entities.SignupResponse;
	let sfu: Awaited<ReturnType<typeof startCallServer>>;

	beforeAll(async () => {
		// 最初に登録した人が管理者になる
		root = await signup({ username: 'root' });
		sfu = await startCallServer();
		assert.strictEqual((await approvePlugin(root, 'mogomogo', { config: sfu.config })).status, 204);
	}, 1000 * 60 * 2);

	afterAll(() => {
		sfu.close();
	});

	/** meta に、使えるプラグインの権限として出るか */
	async function isInUse(): Promise<boolean> {
		const { body } = await api('honiplug/permissions', {});
		return body.some(({ pluginId }) => pluginId === 'mogomogo');
	}

	/** ロールのポリシー（モゴモゴを許可 / 聞き耳を許可）を付ける */
	async function assignMogomogoPolicy(user: misskey.entities.SignupResponse, policy: 'canMogomogo' | 'canListenMogomogo', value: boolean) {
		const created = await role(root, {}, { [`mogomogo:${policy}`]: { useDefault: false, priority: 0, value } });
		const res = await api('admin/roles/assign', { roleId: created.id, userId: user.id }, root);
		assert.strictEqual(res.status, 204);
	}

	describe('匿名性', () => {
		let alice: misskey.entities.SignupResponse;
		let bob: misskey.entities.SignupResponse;
		let ws: WebSocket | undefined;

		beforeAll(async () => {
			alice = await signup({ username: 'anon_alice' });
			bob = await signup({ username: 'anon_bob' });
		}, 1000 * 60 * 2);

		afterEach(async () => {
			ws?.close();
			ws = undefined;
			await api('mogomogo/speak/stop', {}, alice);
		});

		test('聞き始めても、本人に届くのは人数だけで、誰かは届かない', async () => {
			await startMogomogo(alice);
			const messages: Record<string, unknown>[] = [];
			ws = await connectStream(alice, 'main', msg => messages.push(msg));

			await startListening(bob, alice);

			await vi.waitFor(() => assert.ok(messages.some(msg => msg.type === 'mogomogo:mogomogoListenersCountUpdated')));
			const counted = messages.find(msg => msg.type === 'mogomogo:mogomogoListenersCountUpdated');
			assert.deepStrictEqual(counted?.body, { listenersCount: 1 });
			assert.ok(!JSON.stringify(messages).includes(bob.id));
		});

		test('一覧には、モゴモゴしている人だけが出る', async () => {
			await startMogomogo(alice);
			await startListening(bob, alice);

			assert.deepStrictEqual(await mogomogoingUserIds(root), [alice.id]);
		});
	});

	describe('ブロック', () => {
		let alice: misskey.entities.SignupResponse;
		let bob: misskey.entities.SignupResponse;

		beforeAll(async () => {
			alice = await signup({ username: 'block_alice' });
			bob = await signup({ username: 'block_bob' });
		}, 1000 * 60 * 2);

		afterEach(async () => {
			await api('blocking/delete', { userId: bob.id }, alice);
			await api('mogomogo/speak/stop', {}, alice);
		});

		test('ブロックした相手には一覧に出ず、相手は聞き始められない', async () => {
			await startMogomogo(alice);
			await api('blocking/create', { userId: bob.id }, alice);

			assert.ok(!(await mogomogoingUserIds(bob)).includes(alice.id));
			const res = await api('mogomogo/listen/start', { userId: alice.id }, bob);
			assert.strictEqual(res.status, 400);
			assert.strictEqual(castAsError(res.body).error.code, 'NOT_MOGOMOGOING');
		});

		test('ブロックした直後に始めても、ブロックした相手のストリームには流れない', async () => {
			// 先につないでから（接続が持っているブロックの一覧は、ブロックする前のまま）、ブロックして始める
			const fired = await waitFire(
				bob, MOGOMOGOING,
				async () => {
					await api('blocking/create', { userId: bob.id }, alice);
					await startMogomogo(alice);
				},
				msg => JSON.stringify(msg).includes(alice.id),
			);
			assert.strictEqual(fired, false);
			// ほかの人には出ている（届かないのは、モゴモゴが始まっていないからではない）
			assert.ok((await mogomogoingUserIds(root)).includes(alice.id));
		});

		test('ブロックを解除すると、モゴモゴしていることが解除された相手のストリームに流れる', async () => {
			await api('blocking/create', { userId: bob.id }, alice);
			await startMogomogo(alice);

			const fired = await waitFire(
				bob, MOGOMOGOING,
				() => api('blocking/delete', { userId: bob.id }, alice),
				msg => msg.type === 'started' && JSON.stringify(msg.body).includes(alice.id),
			);
			assert.strictEqual(fired, true);
			assert.ok((await mogomogoingUserIds(bob)).includes(alice.id));
		});

		test('ブロックを解除しても、ほかの人のストリームには流し直さない', async () => {
			const carol = await signup({ username: 'block_carol' });
			await api('blocking/create', { userId: bob.id }, alice);
			await startMogomogo(alice);

			const fired = await waitFire(
				carol, MOGOMOGOING,
				() => api('blocking/delete', { userId: bob.id }, alice),
				msg => JSON.stringify(msg).includes(alice.id),
			);
			assert.strictEqual(fired, false);
		});

		test('聞いている途中でブロックすると、次のキープアライブで止まり、その前には何も知らせない', async () => {
			await startMogomogo(alice);
			const sessionId = await startListening(bob, alice);
			// ブロックされたことがその場で伝わらないよう、ブロックした瞬間には何も届けない（UserBlockingService と同じ方針）
			const fired = await waitFire(
				bob, 'main',
				() => api('blocking/create', { userId: bob.id }, alice),
				msg => JSON.stringify(msg).includes(alice.id),
			);
			assert.strictEqual(fired, false);

			const res = await api('mogomogo/listen/keep-alive', { sessionId }, bob);
			assert.strictEqual(res.status, 200);
			assert.strictEqual(res.body.isMogomogoing, false);
		});
	});

	describe('ロールのポリシー', () => {
		test('聞き耳を許可されていない人は、聞き始められないが、モゴモゴは始められる', async () => {
			const alice = await signup({ username: 'policy_alice1' });
			const bob = await signup({ username: 'policy_bob1' });
			await assignMogomogoPolicy(bob, 'canListenMogomogo', false);
			await startMogomogo(alice);

			const res = await api('mogomogo/listen/start', { userId: alice.id }, bob);
			assert.strictEqual(res.status, 400);
			assert.strictEqual(castAsError(res.body).error.code, 'MOGOMOGO_LISTEN_NOT_ALLOWED');
			await startMogomogo(bob);
		});

		test('モゴモゴを許可されていない人は、モゴモゴを始められない', async () => {
			const alice = await signup({ username: 'policy_alice2' });
			await assignMogomogoPolicy(alice, 'canMogomogo', false);

			const res = await api('mogomogo/speak/start', OFFER, alice);
			assert.strictEqual(res.status, 400);
			assert.strictEqual(castAsError(res.body).error.code, 'MOGOMOGO_NOT_ALLOWED');
		});

		test('始めた後にモゴモゴを許可されなくなると、次のキープアライブで止まる', async () => {
			const alice = await signup({ username: 'policy_alice3' });
			const sessionId = await startMogomogo(alice);
			await assignMogomogoPolicy(alice, 'canMogomogo', false);

			const res = await api('mogomogo/speak/keep-alive', { sessionId }, alice);
			assert.strictEqual(res.status, 400);
			assert.strictEqual(castAsError(res.body).error.code, 'MOGOMOGO_NOT_ALLOWED');
			assert.ok(!(await mogomogoingUserIds(root)).includes(alice.id));
		});
	});

	describe('コントロールパネルと公開範囲', () => {
		afterEach(async () => {
			await updatePlugin(root, 'mogomogo', { enabled: true });
			await api('admin/update-meta', { ugcVisibilityForVisitor: 'local' }, root);
		});

		test('コントロールパネルで切ると、使えないと出て、始められない', async () => {
			const alice = await signup({ username: 'meta_alice1' });
			assert.strictEqual((await listedPlugin(root, 'mogomogo')).state, 'active');
			assert.strictEqual(await isInUse(), true);
			await updatePlugin(root, 'mogomogo', { enabled: false });

			assert.strictEqual(await isInUse(), false);
			const started = await api('mogomogo/speak/start', OFFER, alice);
			assert.strictEqual(started.status, 400);
			assert.strictEqual(castAsError(started.body).error.code, 'MOGOMOGO_DISABLED');
		});

		test('使っている途中で切ると、キープアライブは断られ、やめることはできる', async () => {
			const alice = await signup({ username: 'meta_alice3' });
			const sessionId = await startMogomogo(alice);
			await updatePlugin(root, 'mogomogo', { enabled: false });

			const kept = await api('mogomogo/speak/keep-alive', { sessionId }, alice);
			assert.strictEqual(kept.status, 400);
			assert.strictEqual(castAsError(kept.body).error.code, 'MOGOMOGO_DISABLED');
			const stopped = await api('mogomogo/speak/stop', { sessionId }, alice);
			assert.strictEqual(stopped.status, 204);

			// 有効に戻しても、さっきのモゴモゴは残っていない
			await updatePlugin(root, 'mogomogo', { enabled: true });
			assert.ok(!(await mogomogoingUserIds(root)).includes(alice.id));
		});

		test('ログインしていない人に見せない設定なら、ログインしていない人には一覧が空になる', async () => {
			const alice = await signup({ username: 'meta_alice2' });
			const sessionId = await startMogomogo(alice);
			await api('admin/update-meta', { ugcVisibilityForVisitor: 'none' }, root);

			const res = await api('mogomogo/users', {});
			assert.strictEqual(res.status, 200);
			assert.deepStrictEqual(res.body, []);
			assert.ok((await mogomogoingUserIds(root)).includes(alice.id));
			await api('mogomogo/speak/stop', { sessionId }, alice);
		});
	});

	describe('凍結とモデレーター', () => {
		/** 止まったことが流れるのを見張る。返る関数は、ちょうど 1 回流れるのを待つ */
		async function watchStopped(userId: string): Promise<() => Promise<void>> {
			let told = 0;
			const ws = await connectStream(root, MOGOMOGOING, msg => {
				if (msg.type === 'stopped' && (msg.body as { userId: string }).userId === userId) told++;
			});
			return async () => {
				await vi.waitFor(() => assert.ok(told > 0));
				await new Promise(resolve => setTimeout(resolve, 1500));
				assert.strictEqual(told, 1);
				ws.close();
			};
		}

		test('凍結でもアカウントの削除でも、モゴモゴは止まり、それは 1 回だけ流れる', async () => {
			for (const [username, path] of [['mod_alice5', 'admin/suspend-user'], ['mod_alice6', 'admin/accounts/delete']] as const) {
				const user = await signup({ username });
				await startMogomogo(user);
				const stoppedOnce = await watchStopped(user.id);

				await api(path, { userId: user.id }, root);
				await stoppedOnce();
				assert.ok(!(await mogomogoingUserIds(root)).includes(user.id));
			}
		});

		test('通話サーバーに届かないときは、宣言したエラーを返す', async () => {
			const alice = await signup({ username: 'mod_alice7' });
			const unreachable = JSON.parse(JSON.stringify(sfu.config).replace(/127\.0\.0\.1:\d+/, '127.0.0.1:1'));
			await updatePlugin(root, 'mogomogo', { config: unreachable });

			const res = await api('mogomogo/speak/start', OFFER, alice);
			assert.strictEqual(castAsError(res.body).error.code, 'MOGOMOGO_UNAVAILABLE');
			await updatePlugin(root, 'mogomogo', { config: sfu.config });
		});

		test('モデレーターは止められ、モデレーションログに残る', async () => {
			const alice = await signup({ username: 'mod_alice2' });
			await startMogomogo(alice);

			const res = await api('admin/mogomogo/stop', { userId: alice.id }, root);
			assert.strictEqual(res.status, 200);
			assert.strictEqual(res.body.wasMogomogoing, true);
			assert.ok(!(await mogomogoingUserIds(root)).includes(alice.id));

			const logs = await api('admin/show-moderation-logs', { type: 'mogomogo:stopMogomogo' }, root);
			assert.ok(logs.body.some(log => log.info.userId === alice.id));
		});

		test('モデレーターでない人は止められない', async () => {
			const alice = await signup({ username: 'mod_alice3' });
			const bob = await signup({ username: 'mod_bob3' });
			await startMogomogo(alice);

			const res = await api('admin/mogomogo/stop', { userId: alice.id }, bob);
			assert.strictEqual(res.status, 403);
			assert.ok((await mogomogoingUserIds(root)).includes(alice.id));

			await api('mogomogo/speak/stop', {}, alice);
		});
	});

	test('ほかの人のセッションIDでは、キープアライブも、止めることもできない', async () => {
		const alice = await signup({ username: 'session_alice' });
		const bob = await signup({ username: 'session_bob' });
		const sessionId = await startMogomogo(alice);

		const res = await api('mogomogo/speak/keep-alive', { sessionId }, bob);
		assert.strictEqual(res.status, 400);
		assert.strictEqual(castAsError(res.body).error.code, 'NOT_MOGOMOGOING');

		await api('mogomogo/speak/stop', { sessionId }, bob);
		assert.strictEqual((await api('mogomogo/speak/keep-alive', { sessionId }, alice)).status, 200);
	});

	test('始め直すと、前のセッションのキープアライブは置き換えられたと返る', async () => {
		const alice = await signup({ username: 'replace_alice' });
		const first = await startMogomogo(alice);
		await startMogomogo(alice);

		const res = await api('mogomogo/speak/keep-alive', { sessionId: first }, alice);
		assert.strictEqual(res.status, 400);
		assert.strictEqual(castAsError(res.body).error.code, 'MOGOMOGO_REPLACED');

		await api('mogomogo/speak/stop', {}, alice);
	});

	test('ミュートした相手は一覧に出ないが、mogomogo/show では分かる', async () => {
		const alice = await signup({ username: 'mute_alice' });
		const bob = await signup({ username: 'mute_bob' });
		await api('mute/create', { userId: alice.id }, bob);
		await startMogomogo(alice);

		assert.ok(!(await mogomogoingUserIds(bob)).includes(alice.id));
		const res = await api('mogomogo/show', { userId: alice.id }, bob);
		assert.strictEqual(res.status, 200);
		assert.strictEqual(res.body.isMogomogoing, true);

		await api('mogomogo/speak/stop', {}, alice);
	});

	describe('TURN のパスワード', () => {
		const VARIABLE = 'HONIPLUG_PLUGIN_MOGOMOGO__TURN_PASSWORD';
		const STUN = { urls: 'stun:stun.example.com:3478' };
		const turn = (credential: unknown) => ({ urls: ['turn:turn.example.com:3478'], username: 'mogomogo', credential });
		const save = (credential: unknown) => updatePlugin(root, 'mogomogo', { config: { ...sfu.config, iceServers: [STUN, turn(credential)] } });
		const toBrowser = async () => (await api('mogomogo/config', {}, root)).body.iceServers;

		afterAll(async () => {
			await updatePlugin(root, 'mogomogo', { config: sfu.config });
		});

		test('環境変数の名前で設定すると、値はブラウザーに届き、管理の画面とモデログには出ない', async () => {
			assert.strictEqual((await save({ env: VARIABLE })).status, 204);
			assert.deepStrictEqual(await toBrowser(), [{ urls: [STUN.urls] }, turn(process.env[VARIABLE])]);

			const shown = [await listedPlugin(root, 'mogomogo'), (await api('admin/show-moderation-logs', {}, root)).body];
			assert.ok(JSON.stringify(shown).includes(VARIABLE));
			assert.ok(!JSON.stringify(shown).includes(process.env[VARIABLE]!));
		});

		test('変数に値が無い TURN サーバーは、ブラウザーに渡さない', async () => {
			assert.strictEqual((await save({ env: 'HONIPLUG_PLUGIN_MOGOMOGO__NOT_SET' })).status, 204);
			assert.deepStrictEqual(await toBrowser(), [{ urls: [STUN.urls] }]);
		});
	});
});
