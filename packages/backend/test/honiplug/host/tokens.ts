/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { createHash, randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import pkceChallenge from 'pkce-challenge';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { findMetaContent, parseUntrustedHtml } from '@/misc/parse-untrusted-html.js';
import { port, signup } from '../../utils.js';
import { approvePlugin, call, updatePlugin } from '../../resources/honiplug/api.js';
import type * as misskey from 'misskey-js';

const host = `http://127.0.0.1:${port}`;
const clientPort = port + 1;
const clientId = `http://127.0.0.1:${clientPort}/`;
const redirectUri = `${clientId}redirect`;

const READ = 'read:honiplug:probe';
const WRITE = 'write:honiplug:probe';

describe('HoniPlug: tokens of other apps', () => {
	let root: misskey.entities.SignupResponse;
	let client: FastifyInstance;

	beforeAll(async () => {
		client = Fastify();
		client.get('/', async (_request, reply) => reply.type('text/html').send('<!DOCTYPE html><link rel="redirect_uri" href="/redirect" /><div class="h-app"><a href="/" class="u-url p-name">app</a></div>'));
		await client.listen({ port: clientPort });
		root = await signup({ username: 'root' });
	}, 1000 * 60 * 2);

	afterAll(async () => {
		await client.close();
	});

	const use = async (token: string, path = 'probe/run'): Promise<string> => {
		const { status, body } = await call(path, { op: 'hello', target: root.id }, { token, bearer: true });
		return status === 200 ? 'ran' : body.error.code;
	};

	const revoke = () => updatePlugin(root, 'probe', { approvedDigest: null });

	const miauth = async (permission: string[]) => (await call('miauth/gen-token', { session: randomUUID(), permission }, root)).body.token as string;

	/** 利用者が許可した所まで進める。返る関数は、コードをトークンに引き換える */
	const consentByOAuth = async (permission: string[]) => {
		const { code_challenge, code_verifier } = await pkceChallenge(128);
		const form = (params: Record<string, string>) => ({ method: 'post', redirect: 'manual' as const, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });

		const page = await fetch(`${host}/oauth/authorize?${new URLSearchParams({
			response_type: 'code', client_id: clientId, redirect_uri: redirectUri, scope: permission.join(' '), state: 'state', code_challenge, code_challenge_method: 'S256',
		})}`, { redirect: 'manual' });
		const transactionId = findMetaContent(parseUntrustedHtml(await page.text()), 'name', 'misskey:oauth:transaction-id')!;
		const decision = await fetch(`${host}/oauth/decision`, form({ transaction_id: transactionId, login_token: root.token }));
		const code = new URL(decision.headers.get('location')!).searchParams.get('code')!;

		return async () => {
			const res = await fetch(`${host}/oauth/token`, form({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: redirectUri, code_verifier }));
			return await res.json() as { access_token: string; scope: string };
		};
	};
	const oauth = async (permission: string[]) => (await (await consentByOAuth(permission))()).access_token;

	/** app/create で登録したアプリ。返る関数で、利用者が許可してトークンができる */
	const registerApp = async (permission: string[]) => {
		const { secret } = (await call('app/create', { name: 'app', description: '', permission })).body;
		return async () => {
			const { token } = (await call('auth/session/generate', { appSecret: secret })).body;
			assert.strictEqual((await call('auth/accept', { token }, root)).status, 204);
			const { accessToken } = (await call('auth/session/userkey', { appSecret: secret, token })).body;
			return createHash('sha256').update(accessToken + secret).digest('hex');
		};
	};
	const app = async (permission: string[]) => await (await registerApp(permission))();

	const ways = [['MiAuth', miauth], ['OAuth', oauth], ['app/create', app]] as const;

	test.each(ways)('%s: 使えないプラグインの権限は、付かない', async (_, getToken) => {
		assert.deepStrictEqual((await call('honiplug/permissions', {})).body, []);
		const token = await getToken(['read:account', WRITE]);

		await approvePlugin(root, 'probe');
		assert.strictEqual(await use(token), 'PERMISSION_DENIED');
		await revoke();
	});

	test.each(ways)('%s: 許可した権限の API だけを呼べる', async (_, getToken) => {
		await approvePlugin(root, 'probe');
		const token = await getToken(['read:account', WRITE]);
		assert.strictEqual(await use(token), 'ran');
		assert.strictEqual(await use(token, 'probe/about'), 'PERMISSION_DENIED');
		assert.strictEqual(await use(await getToken(['read:account'])), 'PERMISSION_DENIED');
	});

	test.each(ways)('%s: 取り消しの後に承認し直すと、前のトークンでは使えない。取り消しをはさまなければ使える', async (_, getToken) => {
		await approvePlugin(root, 'probe');
		const token = await getToken(['read:account', WRITE]);
		await approvePlugin(root, 'probe');
		assert.strictEqual(await use(token), 'ran');

		await revoke();
		await approvePlugin(root, 'probe');
		assert.strictEqual(await use(token), 'PERMISSION_DENIED');
		assert.strictEqual((await call('i', {}, { token, bearer: true })).status, 200);

		const again = await getToken([WRITE]);
		await call('admin/honiplug/delete-data', { id: 'probe' }, root);
		await approvePlugin(root, 'probe');
		assert.strictEqual(await use(again), 'PERMISSION_DENIED');
	});

	test('許可の後、引き換えの前に取り消されたら、OAuth のトークンに付かない', async () => {
		await approvePlugin(root, 'probe');
		const exchange = await consentByOAuth(['read:account', READ]);
		await revoke();
		assert.strictEqual((await exchange()).scope, 'read:account');
	});

	test('使えるプラグインの権限は、プラグインの言葉で説明される', async () => {
		await approvePlugin(root, 'probe');
		const { body } = await call('honiplug/permissions', { lang: 'ja-JP' });
		assert.deepStrictEqual(body.find(({ permission }: { permission: string }) => permission === READ), { permission: READ, pluginId: 'probe', pluginName: '探り', description: '読む' });
		assert.deepStrictEqual(body.map(({ permission }: { permission: string }) => permission).sort(), [READ, 'write:admin:honiplug:probe', WRITE]);
	});
});
