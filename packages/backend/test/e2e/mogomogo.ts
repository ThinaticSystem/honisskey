/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { describe, beforeAll, afterAll, afterEach, test, vi } from 'vitest';
import { api as coreApi, castAsError, connectStream, initTestDb, role, signup, waitFire } from '../utils.js';
import { startSecondServer } from '../resources/second-server.js';
import { startCallServer } from '../resources/mogomogo-call-server.mjs';
import type * as misskey from 'misskey-js';
import type { WebSocket } from 'ws';

// 通話サーバーは test/resources/mogomogo-call-server.mjs の偽物（どちらも mogomogo-fake-provider.mjs と同じ答え）を使う。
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
		const enabled = await api('admin/plugins/update', { name: 'mogomogo', enabled: true, declarationDigest: await reviewed(), config: sfu.config }, root);
		assert.strictEqual(enabled.status, 204);
	}, 1000 * 60 * 2);

	afterAll(() => {
		sfu.close();
	});

	// 有効化は承認なので、一覧で見た digest を渡す
	async function reviewed(): Promise<string> { return (await api('admin/plugins/list', {}, root)).body.find(plugin => plugin.name === 'mogomogo')!.declarationDigest!; }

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

		test('ブロックした相手には、一覧に出ない', async () => {
			await startMogomogo(alice);
			await api('blocking/create', { userId: bob.id }, alice);

			assert.ok(!(await mogomogoingUserIds(bob)).includes(alice.id));
		});

		test('ブロックした相手は、聞き始められない', async () => {
			await startMogomogo(alice);
			await api('blocking/create', { userId: bob.id }, alice);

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
		test('聞き耳を許可されていない人は、聞き始められない', async () => {
			const alice = await signup({ username: 'policy_alice1' });
			const bob = await signup({ username: 'policy_bob1' });
			await assignMogomogoPolicy(bob, 'canListenMogomogo', false);
			await startMogomogo(alice);

			const res = await api('mogomogo/listen/start', { userId: alice.id }, bob);
			assert.strictEqual(res.status, 400);
			assert.strictEqual(castAsError(res.body).error.code, 'MOGOMOGO_LISTEN_NOT_ALLOWED');
		});

		test('聞き耳を許可されていなくても、モゴモゴは始められる', async () => {
			const alice = await signup({ username: 'policy_alice4' });
			await assignMogomogoPolicy(alice, 'canListenMogomogo', false);

			const res = await api('mogomogo/speak/start', OFFER, alice);
			assert.strictEqual(res.status, 200);
			await api('mogomogo/speak/stop', {}, alice);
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
			await api('admin/plugins/update', { name: 'mogomogo', enabled: true, declarationDigest: await reviewed() }, root);
			await api('admin/update-meta', { ugcVisibilityForVisitor: 'local' }, root);
		});

		test('設定ファイルで設定されていれば、使えると meta に出る', async () => {
			const installed = await api('admin/plugins/list', {}, root);
			assert.strictEqual(installed.body.find(plugin => plugin.name === 'mogomogo')?.configured, true);
			const res = await api('meta', { detail: true });
			assert.strictEqual((res.body as misskey.entities.MetaDetailed).plugins?.includes('mogomogo'), true);
		});

		test('コントロールパネルで切ると、meta に使えないと出て、始められない', async () => {
			const alice = await signup({ username: 'meta_alice1' });
			await api('admin/plugins/update', { name: 'mogomogo', enabled: false }, root);

			const res = await api('meta', { detail: true });
			assert.strictEqual((res.body as misskey.entities.MetaDetailed).plugins?.includes('mogomogo'), false);
			const started = await api('mogomogo/speak/start', OFFER, alice);
			assert.strictEqual(started.status, 400);
			assert.strictEqual(castAsError(started.body).error.code, 'MOGOMOGO_DISABLED');
		});

		test('使っている途中で切ると、キープアライブは断られ、やめることはできる', async () => {
			const alice = await signup({ username: 'meta_alice3' });
			const sessionId = await startMogomogo(alice);
			await api('admin/plugins/update', { name: 'mogomogo', enabled: false }, root);

			const kept = await api('mogomogo/speak/keep-alive', { sessionId }, alice);
			assert.strictEqual(kept.status, 400);
			assert.strictEqual(castAsError(kept.body).error.code, 'MOGOMOGO_DISABLED');
			const stopped = await api('mogomogo/speak/stop', { sessionId }, alice);
			assert.strictEqual(stopped.status, 204);

			// 有効に戻しても、さっきのモゴモゴは残っていない
			await api('admin/plugins/update', { name: 'mogomogo', enabled: true, declarationDigest: await reviewed() }, root);
			assert.ok(!(await mogomogoingUserIds(root)).includes(alice.id));
		});

		test('始めるときの設定（ICE サーバー）は、ログインしていないと取れない', async () => {
			const res = await api('mogomogo/config', {});
			assert.strictEqual(res.status, 401);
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
		test('凍結すると、モゴモゴが止まって一覧から消える', async () => {
			const alice = await signup({ username: 'mod_alice1' });
			await startMogomogo(alice);

			await api('admin/suspend-user', { userId: alice.id }, root);

			// 凍結の知らせは Redis を通って届く
			await vi.waitFor(async () => assert.ok(!(await mogomogoingUserIds(root)).includes(alice.id)));
		});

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

		test('凍結でもアカウントの削除でも、止まったことは 1 回だけ流れる', async () => {
			for (const [username, path] of [['mod_alice5', 'admin/suspend-user'], ['mod_alice6', 'admin/accounts/delete']] as const) {
				const user = await signup({ username });
				await startMogomogo(user);
				const stoppedOnce = await watchStopped(user.id);

				await api(path, { userId: user.id }, root);
				await stoppedOnce();
			}
		});

		test('通話サーバーに届かないときは、宣言したエラーを返す', async () => {
			const alice = await signup({ username: 'mod_alice7' });
			const unreachable = JSON.parse(JSON.stringify(sfu.config).replace(/127\.0\.0\.1:\d+/, '127.0.0.1:1'));
			await api('admin/plugins/update', { name: 'mogomogo', config: unreachable }, root);

			const res = await api('mogomogo/speak/start', OFFER, alice);
			assert.strictEqual(castAsError(res.body).error.code, 'MOGOMOGO_UNAVAILABLE');
			await api('admin/plugins/update', { name: 'mogomogo', config: sfu.config }, root);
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

	describe('ほかの人のセッション', () => {
		let alice: misskey.entities.SignupResponse;
		let bob: misskey.entities.SignupResponse;

		beforeAll(async () => {
			alice = await signup({ username: 'session_alice' });
			bob = await signup({ username: 'session_bob' });
		}, 1000 * 60 * 2);

		afterEach(async () => {
			await api('mogomogo/speak/stop', {}, alice);
		});

		test('ほかの人のセッションIDでは、キープアライブできない', async () => {
			const sessionId = await startMogomogo(alice);

			const res = await api('mogomogo/speak/keep-alive', { sessionId }, bob);
			assert.strictEqual(res.status, 400);
			assert.strictEqual(castAsError(res.body).error.code, 'NOT_MOGOMOGOING');
		});

		test('ほかの人のセッションIDで止めても、止まらない', async () => {
			const sessionId = await startMogomogo(alice);

			await api('mogomogo/speak/stop', { sessionId }, bob);

			const res = await api('mogomogo/speak/keep-alive', { sessionId }, alice);
			assert.strictEqual(res.status, 200);
		});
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
		let db: Awaited<ReturnType<typeof initTestDb>>;
		let alice: misskey.entities.SignupResponse;
		const password = () => process.env[VARIABLE]!;

		const listed = async () => {
			const res = await api('admin/plugins/list', {}, root);
			assert.strictEqual(res.status, 200);
			return res.body.find(plugin => plugin.name === 'mogomogo')!;
		};
		const save = (credential: unknown) => api('admin/plugins/update', { name: 'mogomogo', config: { ...sfu.config, iceServers: [STUN, turn(credential)] } }, root);
		/** Every column of the row, as the database has it */
		const row = async () => JSON.stringify(await db.query('SELECT * FROM "plugin_state" WHERE "name" = \'mogomogo\''));
		const moderationLog = async () => JSON.stringify((await api('admin/show-moderation-logs', { limit: 100 }, root)).body);
		const toBrowser = async () => {
			const res = await api('mogomogo/config', {}, alice);
			assert.strictEqual(res.status, 200, JSON.stringify(res.body));
			return res.body.iceServers;
		};

		beforeAll(async () => {
			assert.ok(password(), `set ${VARIABLE}`);
			alice = await signup({ username: 'turn_alice' });
			db = await initTestDb(true);
			assert.strictEqual((await api('admin/plugins/update', { name: 'mogomogo', enabled: true, declarationDigest: await reviewed() }, root)).status, 204);
		}, 1000 * 60 * 2);

		afterAll(async () => {
			await db.destroy();
		});

		test('環境変数の名前で設定すると、値はブラウザーにだけ届き、DB・一覧・モデログには出ない', async () => {
			assert.strictEqual((await save({ env: VARIABLE })).status, 204);
			assert.deepStrictEqual(await toBrowser(), [{ urls: [STUN.urls] }, { ...turn(password()) }]);

			const plugin = await listed();
			assert.deepStrictEqual(plugin.requirements!.find(item => item.path === 'iceServers.1.credential'), { path: 'iceServers.1.credential', required: false, isSet: true, env: VARIABLE });
			assert.deepStrictEqual(plugin.declaration!.secrets.find(item => item.path === 'iceServers[].credential'), { path: 'iceServers[].credential', default: null, readable: true });
			for (const [where, text] of Object.entries({ list: JSON.stringify(plugin), row: await row(), log: await moderationLog() })) {
				assert.ok(!text.includes(password()), where);
			}
		});

		test('変数に値が無い TURN サーバーは、ブラウザーに渡さない', async () => {
			assert.strictEqual((await save({ env: 'HONIPLUG_PLUGIN_MOGOMOGO__NOT_SET' })).status, 204);
			assert.deepStrictEqual(await toBrowser(), [{ urls: [STUN.urls] }]);
			assert.strictEqual((await listed()).requirements!.find(item => item.path === 'iceServers.1.credential')!.isSet, false);
		});

		test('値そのものは保存できず、断る理由にも出ない', async () => {
			const before = await row();
			const res = await save('typed-as-it-is');
			assert.strictEqual(castAsError(res.body as unknown as Record<string, unknown>).error.code, 'INVALID_CONFIG');
			assert.ok(!JSON.stringify(res.body).includes('typed-as-it-is'));
			assert.strictEqual(await row(), before);
		});

		test('前の版で平文のまま保存した値は、一覧に出ず、起動の時に DB から消え、変数の名前を入れるまで使えない', async () => {
			await db.query('UPDATE "plugin_state" SET "config" = jsonb_set("config", \'{iceServers,1,credential}\', \'"stored-as-plain-text"\') WHERE "name" = \'mogomogo\'');
			assert.ok((await row()).includes('stored-as-plain-text'));
			assert.ok(!JSON.stringify(await listed()).includes('stored-as-plain-text'));

			// A second server over the same database, as a server that starts after an update
			const started = await startSecondServer(process.env.HONIPLUG_PLUGINS_DIR!);
			try {
				await vi.waitFor(() => assert.match(started.output(), /a value stored where a secret is read from the environment was removed/));
				assert.ok(!started.output().includes('stored-as-plain-text'));
			} finally {
				await started.stop();
			}
			assert.ok(!(await row()).includes('stored-as-plain-text'));
			const plugin = await listed();
			assert.ok(!JSON.stringify(plugin).includes('stored-as-plain-text'));
			assert.match(plugin.error!, /iceServers\.1\.credential must be/);
			assert.strictEqual(plugin.configured, false);
			assert.ok(!(await moderationLog()).includes('stored-as-plain-text'));

			assert.strictEqual((await save({ env: VARIABLE })).status, 204);
			await vi.waitFor(async () => assert.deepStrictEqual((await toBrowser())[1], turn(password())), { timeout: 30_000 });
		});
	});
});
