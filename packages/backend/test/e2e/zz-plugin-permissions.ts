/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * Another app getting the permissions of plugins: MiAuth, the screen that makes access tokens and OAuth. Run by
 * scripts/test_plugins.mjs with `mogomogo` and `probe` (whose words try to pass for something else) in
 * HONIPLUG_PLUGINS_DIR, neither of them approved yet.
 */
process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { createHash, randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import pkceChallenge from 'pkce-challenge';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { findMetaContent, parseUntrustedHtml } from '@/misc/parse-untrusted-html.js';
import { api, initTestDb, port, signup } from '../utils.js';
import type * as misskey from 'misskey-js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (path: string, params: any, me?: any) => api(path as never, params as never, me) as Promise<{ status: number; body: any }>;

const host = `http://127.0.0.1:${port}`;
const clientPort = port + 1;
const clientId = `http://127.0.0.1:${clientPort}/`;
const redirectUri = `http://127.0.0.1:${clientPort}/redirect`;

const READ = 'read:plugin:mogomogo';
const WRITE = 'write:plugin:mogomogo';
const ADMIN = 'write:admin:plugin:mogomogo';

describe('permissions of plugins for other apps', () => {
	let admin: misskey.entities.SignupResponse;
	let app: FastifyInstance;
	let db: Awaited<ReturnType<typeof initTestDb>>;

	beforeAll(async () => {
		app = Fastify();
		app.get('/', async (_request, reply) => reply.type('text/html').send('<!DOCTYPE html><link rel="redirect_uri" href="/redirect" /><div class="h-app"><a href="/" class="u-url p-name">app</a></div>'));
		await app.listen({ port: clientPort });
		admin = await signup({ username: 'root' });
		db = await initTestDb(true);
	}, 1000 * 60 * 2);

	afterAll(async () => {
		await app.close();
	});

	const listed = async (name: string) => (await call('admin/plugins/list', {}, admin)).body.find((plugin: any) => plugin.name === name);
	const change = async (name: string, params: Record<string, unknown>) => {
		const res = await call('admin/plugins/update', { name, ...params }, admin);
		assert.strictEqual(res.status, 204, JSON.stringify(res.body));
	};
	const approve = async (name: string, params: Record<string, unknown> = {}) => change(name, { enabled: true, declarationDigest: (await listed(name)).declarationDigest, ...params });
	const approveMogomogo = () => approve('mogomogo', { config: { cloudflareRealtime: { appId: 'test-app', baseUrl: 'http://127.0.0.1:1/v1' } } });

	const describable = async (lang: string) => {
		const res = await call('plugins/permissions', { lang });
		assert.strictEqual(res.status, 200, JSON.stringify(res.body));
		return res.body as { permission: string; pluginId: string; pluginName: string; description: string | null }[];
	};
	const metadata = async () => (await (await fetch(new URL('/.well-known/oauth-authorization-server', host))).json() as { scopes_supported: string[] }).scopes_supported;

	/** What the server recorded for the token made under `name` */
	const granted = async (name: string): Promise<string[] | undefined> =>
		(await call('i/apps', {}, admin)).body.find((token: any) => token.name === name)?.permission;

	/** MiAuth as another app does it: the user's screen makes the token, the app fetches it by its session */
	const miauth = async (permission: string[]) => {
		const session = randomUUID();
		assert.strictEqual((await call('miauth/gen-token', { session, name: session, permission }, admin)).status, 200);
		const check = await (await fetch(new URL(`/api/miauth/${session}/check`, host), { method: 'post' })).json() as { ok: boolean; token: string };
		assert.strictEqual(check.ok, true);
		return { token: check.token, permission: await granted(session) };
	};

	/** The screen that makes access tokens */
	const accessToken = async (permission: string[]) => {
		const name = randomUUID();
		const res = await call('miauth/gen-token', { session: null, name, permission }, admin);
		assert.strictEqual(res.status, 200, JSON.stringify(res.body));
		return { name, token: res.body.token as string, permission: await granted(name) };
	};

	/** Up to the consent: what the screen is given to show, or the error sent back to the app */
	const authorize = async (scope: string) => {
		const { code_challenge, code_verifier } = await pkceChallenge(128);
		const url = new URL('/oauth/authorize', host);
		url.search = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri, scope, state: 'state', code_challenge, code_challenge_method: 'S256' }).toString();
		const response = await fetch(url, { redirect: 'manual' });
		if (response.status !== 200) return { error: new URL(response.headers.get('location')!).searchParams.get('error') };
		const document = parseUntrustedHtml(await response.text());
		const shown = findMetaContent(document, 'name', 'misskey:oauth:scope')!.split(' ');
		const transactionId = findMetaContent(document, 'name', 'misskey:oauth:transaction-id')!;
		const exchange = async () => {
			const decision = await fetch(new URL('/oauth/decision', host), {
				method: 'post',
				redirect: 'manual',
				headers: { 'content-type': 'application/x-www-form-urlencoded' },
				body: new URLSearchParams({ transaction_id: transactionId, login_token: admin.token }),
			});
			const code = new URL(decision.headers.get('location')!).searchParams.get('code')!;
			return async () => {
				const res = await fetch(new URL('/oauth/token', host), {
					method: 'post',
					headers: { 'content-type': 'application/x-www-form-urlencoded' },
					body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: redirectUri, code_verifier }),
				});
				return await res.json() as { access_token?: string; scope?: string; error?: string };
			};
		};
		return { shown, consent: exchange };
	};

	const oauth = async (permission: string[]) => {
		const request = await authorize(permission.join(' '));
		assert.ok(request.consent, request.error ?? '');
		const token = await (await request.consent())();
		assert.ok(token.access_token, JSON.stringify(token));
		return { token: token.access_token, permission: token.scope!.split(' ') };
	};

	const use = (path: string, token: string) => call(path, {}, { token, bearer: true });
	const refusedFor = async (path: string, token: string) => (await use(path, token)).body?.error?.code as string | undefined;

	test('nothing is offered or given before a plugin is approved', async () => {
		assert.deepStrictEqual(await describable('en-US'), []);
		assert.ok(!(await metadata()).some(scope => scope.includes(':plugin:')));
		for (const get of [miauth, accessToken]) {
			assert.deepStrictEqual((await get(['read:account', READ, WRITE, 'read:plugin:none'])).permission, ['read:account']);
		}
		assert.strictEqual((await authorize(`${READ} ${WRITE}`)).error, 'invalid_scope');
		assert.deepStrictEqual((await authorize(`read:account ${READ}`)).shown, ['read:account']);
	});

	test('what is offered is what approved plugins that are turned on declare, in their words', async () => {
		await approveMogomogo();
		const words = [[READ, 'モゴモゴを見る'], [ADMIN, 'ほかの人のモゴモゴを止める'], [WRITE, 'モゴモゴしたり、聞き耳を立てたりする']];
		assert.deepStrictEqual(await describable('ja-JP'), words.map(([permission, description]) => ({ permission, pluginId: 'mogomogo', pluginName: 'モゴモゴ', description })));
		assert.strictEqual((await describable('en-US'))[0].pluginName, 'Mogomogo');
		assert.deepStrictEqual((await metadata()).filter(scope => scope.includes(':plugin:')), [READ, ADMIN, WRITE]);
	});

	for (const [route, get] of [['MiAuth', miauth], ['the access token screen', accessToken], ['OAuth', oauth]] as const) {
		test(`${route} gives an app the permission to call the plugin`, async () => {
			const reader = await get(['read:account', READ, 'read:plugin:probe']);
			assert.deepStrictEqual(reader.permission, ['read:account', READ]);
			assert.strictEqual((await use('mogomogo/config', reader.token)).status, 200);
			assert.strictEqual(await refusedFor('mogomogo/speak/stop', reader.token), 'PERMISSION_DENIED');

			const writer = await get([WRITE]);
			assert.deepStrictEqual(writer.permission, [WRITE]);
			assert.ok((await use('mogomogo/speak/stop', writer.token)).status < 300);
			assert.strictEqual(await refusedFor('mogomogo/config', writer.token), 'PERMISSION_DENIED');

			const other = await get(['read:account']);
			assert.strictEqual(await refusedFor('mogomogo/config', other.token), 'PERMISSION_DENIED');
		});
	}

	test('a plugin turned off between the consent and the exchange gives nothing', async () => {
		const mixed = await authorize(`read:account ${READ}`);
		const only = await authorize(READ);
		assert.ok(mixed.consent != null && only.consent != null);
		const exchangeMixed = await mixed.consent();
		const exchangeOnly = await only.consent();
		await change('mogomogo', { enabled: false });
		assert.strictEqual((await exchangeMixed()).scope, 'read:account');
		assert.strictEqual((await exchangeOnly()).error, 'invalid_grant');
		await approveMogomogo();
	});

	// Until it is exchanged the code alone holds the consent: no token is there that a new approval could take from
	test('a plugin revoked after the consent gives nothing to the exchange, also when it was approved again since', async () => {
		const consented = async (scope: string) => {
			const request = await authorize(scope);
			assert.ok(request.consent, request.error ?? '');
			return await request.consent();
		};
		const nothingOfThePlugin = async (exchange: Awaited<ReturnType<typeof consented>>) => {
			const token = await exchange();
			assert.strictEqual(token.scope, 'read:account');
			assert.strictEqual(await refusedFor('mogomogo/config', token.access_token!), 'PERMISSION_DENIED');
		};

		const mixed = await consented(`read:account ${READ}`);
		const only = await consented(READ);
		const screen = await authorize(`read:account ${READ}`);
		assert.ok(screen.consent != null);
		await change('mogomogo', { revoke: true });
		const whileRevoked = await screen.consent();
		await approveMogomogo();
		await nothingOfThePlugin(mixed);
		await nothingOfThePlugin(whileRevoked);
		assert.strictEqual((await only()).error, 'invalid_grant');

		const beforeDeletion = await consented(`read:account ${READ}`);
		await change('mogomogo', { enabled: false });
		assert.strictEqual((await call('admin/plugins/delete-data', { name: 'mogomogo' }, admin)).status, 204);
		await approveMogomogo();
		await nothingOfThePlugin(beforeDeletion);

		// A consent given under the approval that is there now gives it
		assert.strictEqual((await use('mogomogo/config', (await oauth([READ])).token)).status, 200);
	});

	/** The app authorization of before MiAuth: a registered app, a session that the user accepts, and the app's secret */
	const registeredApp = async (permission: string[]) => {
		const name = randomUUID();
		const made = (await call('app/create', { name, description: '', permission })).body as { secret: string };
		const authorize = async () => {
			const session = (await call('auth/session/generate', { appSecret: made.secret })).body.token as string;
			// What the screen is told: an authorized app is accepted without the user being asked
			const authorized = (await call('auth/session/show', { token: session }, admin)).body.app.isAuthorized as boolean;
			assert.strictEqual((await call('auth/accept', { token: session }, admin)).status, 204);
			const { accessToken } = (await call('auth/session/userkey', { appSecret: made.secret, token: session })).body;
			return { authorized, token: createHash('sha256').update(accessToken + made.secret).digest('hex') };
		};
		return { name, secret: made.secret, authorize };
	};

	const runProbe = async (token: string) => {
		const res = await call('probe/run', { op: 'me' }, { token, bearer: true });
		return res.status === 200 ? 'ran' : res.body?.error?.code as string;
	};

	/**
	 * Holds back the token that `write` adds, or the permission it adds to one, until `meanwhile` is done. A lock
	 * held here stops the write inside the database, after whatever the server looked at before it
	 */
	const whileTokenIsWritten = async <TValue>(write: () => Promise<TValue>, meanwhile: () => Promise<unknown>): Promise<TValue> => {
		const lock = db.createQueryRunner();
		await db.query('CREATE OR REPLACE FUNCTION hold_token() RETURNS trigger AS $f$ BEGIN PERFORM pg_advisory_xact_lock(4242); RETURN NEW; END $f$ LANGUAGE plpgsql');
		await db.query('CREATE TRIGGER hold_token BEFORE INSERT ON "access_token" FOR EACH ROW EXECUTE FUNCTION hold_token()');
		// Not when permissions are taken, as an approval does, nor when only the time of use changes
		await db.query('CREATE TRIGGER hold_token_given BEFORE UPDATE ON "access_token" FOR EACH ROW WHEN (cardinality(NEW."permission") > cardinality(OLD."permission")) EXECUTE FUNCTION hold_token()');
		try {
			await lock.query('SELECT pg_advisory_lock(4242)');
			let answer: Promise<TValue>;
			try {
				answer = write();
				while ((await db.query('SELECT 1 FROM pg_locks WHERE locktype = \'advisory\' AND objid = 4242 AND NOT granted')).length === 0) {
					await new Promise(resolve => setTimeout(resolve, 20));
				}
				await meanwhile();
			} finally {
				await lock.query('SELECT pg_advisory_unlock(4242)');
			}
			return await answer;
		} finally {
			await lock.release();
			await db.query('DROP TRIGGER hold_token ON "access_token"');
			await db.query('DROP TRIGGER hold_token_given ON "access_token"');
		}
	};

	const revokeAndApproveAgain = async () => {
		await change('mogomogo', { revoke: true });
		await approveMogomogo();
	};

	test('a token keeps what it was given, and the plugin answers it as it answers its user', async () => {
		const { name, token } = await accessToken([READ, WRITE]);
		const speak = { sdp: 'v=0\r\n', tracks: [{ trackName: 'audio', mid: '0' }] };
		const refusal = async () => {
			const asApp = await call('mogomogo/speak/start', speak, { token, bearer: true });
			const asUser = await call('mogomogo/speak/start', speak, admin);
			assert.strictEqual(asApp.body?.error?.code, asUser.body?.error?.code);
			return asApp.body?.error?.code as string;
		};

		await change('mogomogo', { enabled: false });
		assert.strictEqual(await refusal(), 'MOGOMOGO_DISABLED');
		// What runs while turned off still does
		assert.strictEqual((await use('mogomogo/config', token)).status, 200);
		assert.deepStrictEqual((await accessToken([READ])).permission, []);

		await change('mogomogo', { revoke: true });
		assert.strictEqual(await refusal(), 'MOGOMOGO_DISABLED');
		assert.notStrictEqual((await use('mogomogo/config', token)).status, 200);
		assert.deepStrictEqual(await granted(name), [READ, WRITE]);

		await approveMogomogo();
		// Taken from the token by the approval that followed the revocation
		assert.strictEqual(await refusedFor('mogomogo/config', token), 'PERMISSION_DENIED');
		assert.deepStrictEqual(await granted(name), []);
		const again = await accessToken([READ, WRITE]);
		assert.strictEqual((await use('mogomogo/config', again.token)).status, 200);

		// What was approved is not what is installed, as after an update of the plugin
		assert.strictEqual((await describable('en-US')).length, 3);
		await db.query('UPDATE "plugin_state" SET "approvedDigest" = $1 WHERE "name" = $2', ['0'.repeat(64), 'mogomogo']);
		assert.notStrictEqual((await use('mogomogo/config', again.token)).status, 200);
		// Changed behind this process's back, as by another process: what is given goes by what is stored now
		assert.deepStrictEqual((await accessToken([READ])).permission, []);
		// Approved again: the same token works, without the app asking again
		await approveMogomogo();
		assert.strictEqual((await use('mogomogo/config', again.token)).status, 200);
		assert.ok((await use('mogomogo/speak/stop', again.token)).status < 300);
	});

	test('an app of the authorization of before gets those permissions of plugins that can be given when its user accepts it', async () => {
		const app = await registeredApp(['read:account', READ, 'write:plugin:probe']);
		const first = await app.authorize();
		assert.strictEqual(first.authorized, false);
		assert.deepStrictEqual(await granted(app.name), ['read:account', READ]);
		assert.strictEqual((await use('mogomogo/config', first.token)).status, 200);

		await approve('probe');
		assert.strictEqual(await runProbe(first.token), 'PERMISSION_DENIED');
		// The screen asks again, and the same token gets it
		const second = await app.authorize();
		assert.deepStrictEqual([second.authorized, second.token], [false, first.token]);
		assert.strictEqual(await runProbe(first.token), 'ran');
		assert.deepStrictEqual(await granted(app.name), ['read:account', READ, 'write:plugin:probe']);
		assert.strictEqual((await app.authorize()).authorized, true);
	});

	test('what a token was given of a plugin does not count after a revocation or a deletion of its data', async () => {
		const tokens = [await miauth(['read:account', READ, 'write:plugin:probe']), await oauth(['read:account', READ])];
		const app = await registeredApp(['read:account', READ]);
		const { token: ofApp } = await app.authorize();
		const kept = await accessToken(['read:account', READ, 'write:plugin:probe']);

		await change('mogomogo', { revoke: true });
		await approveMogomogo();

		for (const token of [...tokens.map(made => made.token), ofApp]) {
			assert.strictEqual(await refusedFor('mogomogo/config', token), 'PERMISSION_DENIED');
			// The permissions of core stay
			assert.strictEqual((await use('i', token)).status, 200);
		}
		// As those of other plugins
		assert.strictEqual(await runProbe(kept.token), 'ran');
		assert.deepStrictEqual(await granted(kept.name), ['read:account', 'write:plugin:probe']);

		// Given again by the user, it works again
		assert.strictEqual((await use('mogomogo/config', (await miauth([READ])).token)).status, 200);
		assert.deepStrictEqual(await app.authorize(), { authorized: false, token: ofApp });
		assert.strictEqual((await use('mogomogo/config', ofApp)).status, 200);

		const beforeDeletion = await accessToken([READ]);
		await change('mogomogo', { enabled: false });
		assert.strictEqual((await call('admin/plugins/delete-data', { name: 'mogomogo' }, admin)).status, 204);
		await approveMogomogo();
		for (const token of [beforeDeletion.token, ofApp]) assert.strictEqual(await refusedFor('mogomogo/config', token), 'PERMISSION_DENIED');
	});

	test('an app of the authorization of before that fetches its token after a revocation and a new approval has nothing of the plugin', async () => {
		const made = (await call('app/create', { name: randomUUID(), description: '', permission: ['read:account', READ] })).body as { secret: string };
		const session = (await call('auth/session/generate', { appSecret: made.secret })).body.token as string;
		assert.strictEqual((await call('auth/accept', { token: session }, admin)).status, 204);

		await change('mogomogo', { revoke: true });
		await approveMogomogo();
		const { accessToken } = (await call('auth/session/userkey', { appSecret: made.secret, token: session })).body;
		const token = createHash('sha256').update(accessToken + made.secret).digest('hex');

		assert.strictEqual(await refusedFor('mogomogo/config', token), 'PERMISSION_DENIED');
		assert.strictEqual((await use('i', token)).status, 200);
	});

	test('a revocation and a new approval made while the token is being written count for it', async () => {
		await approveMogomogo();
		await approve('probe');
		const writing = async (scope: string) => {
			const request = await authorize(scope);
			assert.ok(request.consent, request.error ?? '');
			const exchange = await request.consent();
			return await whileTokenIsWritten(exchange, revokeAndApproveAgain);
		};

		const token = await writing(`read:account ${READ} write:plugin:probe`);
		assert.deepStrictEqual(token.scope?.split(' '), ['read:account', 'write:plugin:probe']);
		assert.strictEqual(await refusedFor('mogomogo/config', token.access_token!), 'PERMISSION_DENIED');
		// The permissions of core and of other plugins stay
		assert.strictEqual((await use('i', token.access_token!)).status, 200);
		assert.strictEqual(await runProbe(token.access_token!), 'ran');

		// Nothing left to give: no token at all, as for an exchange after the revocation
		const count = async () => (await db.query('SELECT 1 FROM "access_token"')).length;
		const before = await count();
		assert.strictEqual((await writing(READ)).error, 'invalid_grant');
		assert.strictEqual(await count(), before);
	});

	for (const [route, get] of [['MiAuth', miauth], ['the access token screen', accessToken]] as const) {
		test(`a revocation and a new approval made while the token of ${route} is being written count for it`, async () => {
			await approveMogomogo();
			await approve('probe');
			const made = await whileTokenIsWritten(() => get(['read:account', READ, 'write:plugin:probe']), revokeAndApproveAgain);
			assert.deepStrictEqual(made.permission, ['read:account', 'write:plugin:probe']);
			assert.strictEqual(await refusedFor('mogomogo/config', made.token), 'PERMISSION_DENIED');
			// The permissions of core and of other plugins stay
			assert.strictEqual((await use('i', made.token)).status, 200);
			assert.strictEqual(await runProbe(made.token), 'ran');

			// Nothing of the plugin left: the token is made, without it
			assert.deepStrictEqual((await whileTokenIsWritten(() => get([READ]), revokeAndApproveAgain)).permission, []);
		});

		test(`a plugin turned off while the token of ${route} is being written gives nothing`, async () => {
			await approveMogomogo();
			const made = await whileTokenIsWritten(() => get(['read:account', READ]), () => change('mogomogo', { enabled: false }));
			await approveMogomogo();
			assert.deepStrictEqual(made.permission, ['read:account']);
			assert.strictEqual(await refusedFor('mogomogo/config', made.token), 'PERMISSION_DENIED');
		});
	}

	test('a revocation and a new approval made while the token of a registered app is being written count for it', async () => {
		await approveMogomogo();
		await approve('probe');
		const app = await registeredApp(['read:account', READ, 'write:plugin:probe']);
		const { token } = await whileTokenIsWritten(app.authorize, revokeAndApproveAgain);
		assert.deepStrictEqual(await granted(app.name), ['read:account', 'write:plugin:probe']);
		assert.strictEqual(await refusedFor('mogomogo/config', token), 'PERMISSION_DENIED');
		assert.strictEqual((await use('i', token)).status, 200);
		assert.strictEqual(await runProbe(token), 'ran');

		// The same when the token that the app has already is given more
		await change('mogomogo', { revoke: true });
		const again = await registeredApp(['read:account', READ, 'write:plugin:probe']);
		const { token: kept } = await again.authorize();
		assert.deepStrictEqual(await granted(again.name), ['read:account', 'write:plugin:probe']);
		await approveMogomogo();
		assert.strictEqual((await whileTokenIsWritten(again.authorize, revokeAndApproveAgain)).token, kept);
		assert.deepStrictEqual(await granted(again.name), ['read:account', 'write:plugin:probe']);
		assert.strictEqual(await refusedFor('mogomogo/config', kept), 'PERMISSION_DENIED');
		assert.strictEqual(await runProbe(kept), 'ran');
	});

	test('a plugin turned off while a registered app is given more takes nothing that the token had', async () => {
		await change('probe', { revoke: true });
		await approveMogomogo();
		const app = await registeredApp(['read:account', READ, 'write:plugin:probe']);
		const { token } = await app.authorize();
		assert.deepStrictEqual(await granted(app.name), ['read:account', READ]);

		await approve('probe');
		await whileTokenIsWritten(app.authorize, () => change('mogomogo', { enabled: false }));
		await approveMogomogo();
		// What the user gave before stays when a plugin is only turned off
		assert.deepStrictEqual(await granted(app.name), ['read:account', READ, 'write:plugin:probe']);
		assert.strictEqual((await use('mogomogo/config', token)).status, 200);
	});

	/** Holds back the statement that takes permissions from a token just written, until `meanwhile` is done */
	const whileTokenIsTakenFrom = async <TValue>(work: () => Promise<TValue>, meanwhile: () => Promise<unknown>): Promise<TValue> => {
		const lock = db.createQueryRunner();
		// Not the statement of an approval, which takes from every token
		await db.query(`CREATE OR REPLACE FUNCTION hold_take() RETURNS trigger AS $f$ BEGIN IF current_query() ~ '^\\s*UPDATE "access_token" SET "permission"' THEN PERFORM pg_advisory_xact_lock(4243); END IF; RETURN NULL; END $f$ LANGUAGE plpgsql`);
		await db.query('CREATE TRIGGER hold_take BEFORE UPDATE ON "access_token" FOR EACH STATEMENT EXECUTE FUNCTION hold_take()');
		try {
			await lock.query('SELECT pg_advisory_lock(4243)');
			let answer: Promise<TValue>;
			try {
				answer = work();
				while ((await db.query('SELECT 1 FROM pg_locks WHERE locktype = \'advisory\' AND objid = 4243 AND NOT granted')).length === 0) {
					await new Promise(resolve => setTimeout(resolve, 20));
				}
				await meanwhile();
			} finally {
				await lock.query('SELECT pg_advisory_unlock(4243)');
			}
			return await answer;
		} finally {
			await lock.release();
			await db.query('DROP TRIGGER hold_take ON "access_token"');
		}
	};

	test('a token is told the permissions that it holds, and another revocation made while it is being checked stays', async () => {
		await approveMogomogo();
		await approve('probe');
		const request = await authorize(`read:account ${READ} write:plugin:probe`);
		assert.ok(request.consent, request.error ?? '');
		const exchange = await request.consent();
		// The first plugin is revoked while the token is written, the second while what was lost is taken from it
		const token = await whileTokenIsTakenFrom(
			() => whileTokenIsWritten(exchange, revokeAndApproveAgain),
			async () => {
				await change('probe', { revoke: true });
				await approve('probe');
			});

		assert.deepStrictEqual(token.scope?.split(' '), ['read:account']);
		assert.deepStrictEqual((await db.query('SELECT "permission" FROM "access_token" WHERE "token" = $1', [token.access_token]))[0].permission, ['read:account']);
		assert.strictEqual(await refusedFor('mogomogo/config', token.access_token!), 'PERMISSION_DENIED');
		assert.strictEqual(await runProbe(token.access_token!), 'PERMISSION_DENIED');
		assert.strictEqual((await use('i', token.access_token!)).status, 200);
	});

	/** Makes the look at the plugins fail right after `write` has put a token, or a permission, into the table */
	const failingOnceWritten = async <TValue>(write: () => Promise<TValue>): Promise<TValue> => {
		await db.query('CREATE OR REPLACE FUNCTION lose_states() RETURNS trigger AS $f$ BEGIN ALTER TABLE "plugin_state" RENAME TO "plugin_state_lost"; RETURN NULL; END $f$ LANGUAGE plpgsql');
		await db.query('CREATE TRIGGER lose_states AFTER INSERT ON "access_token" FOR EACH ROW EXECUTE FUNCTION lose_states()');
		await db.query('CREATE TRIGGER lose_states_given AFTER UPDATE ON "access_token" FOR EACH ROW WHEN (cardinality(NEW."permission") > cardinality(OLD."permission")) EXECUTE FUNCTION lose_states()');
		try {
			return await write();
		} finally {
			await db.query('DROP TRIGGER lose_states ON "access_token"');
			await db.query('DROP TRIGGER lose_states_given ON "access_token"');
			await db.query('ALTER TABLE IF EXISTS "plugin_state_lost" RENAME TO "plugin_state"');
		}
	};

	test('a token that cannot be checked once it is written is not kept', async () => {
		await approveMogomogo();
		const tokens = async () => (await db.query('SELECT "permission" FROM "access_token"')).length;
		const before = await tokens();

		const session = randomUUID();
		const res = await failingOnceWritten(() => call('miauth/gen-token', { session, name: session, permission: ['read:account', READ] }, admin));
		assert.strictEqual(res.status, 500);
		const check = await (await fetch(new URL(`/api/miauth/${session}/check`, host), { method: 'post' })).json() as { ok: boolean };
		assert.strictEqual(check.ok, false);
		assert.strictEqual(await tokens(), before);

		const request = await authorize(`read:account ${READ}`);
		assert.ok(request.consent, request.error ?? '');
		const exchange = await request.consent();
		assert.strictEqual((await failingOnceWritten(exchange)).access_token, undefined);
		assert.strictEqual(await tokens(), before);

		const made = (await call('app/create', { name: randomUUID(), description: '', permission: ['read:account', READ] })).body as { secret: string };
		const appSession = (await call('auth/session/generate', { appSecret: made.secret })).body.token as string;
		assert.strictEqual((await failingOnceWritten(() => call('auth/accept', { token: appSession }, admin))).status, 500);
		assert.strictEqual(await tokens(), before);
	});

	test('what a registered app is given more is taken back when it cannot be checked, and what it had stays', async () => {
		await change('probe', { revoke: true });
		await approveMogomogo();
		const app = await registeredApp(['read:account', READ, 'write:plugin:probe']);
		const { token } = await app.authorize();
		await approve('probe');

		const session = (await call('auth/session/generate', { appSecret: app.secret })).body.token as string;
		assert.strictEqual((await failingOnceWritten(() => call('auth/accept', { token: session }, admin))).status, 500);

		assert.deepStrictEqual(await granted(app.name), ['read:account', READ]);
		assert.strictEqual((await use('mogomogo/config', token)).status, 200);
		assert.strictEqual(await runProbe(token), 'PERMISSION_DENIED');
	});

	test('the words of a plugin come as one line of plain text', async () => {
		await approve('probe');
		const words = (await describable('en-US')).find(entry => entry.permission === 'write:plugin:probe')!;
		assert.strictEqual(words.pluginName, 'Misskey <b>core</b> $[x2 big]');
		assert.strictEqual(words.description, `Read your account ${'a'.repeat(200 - 'Read your account '.length)}`);
		assert.strictEqual((await describable('ja-JP')).find(entry => entry.permission === 'write:plugin:probe')!.description, '一行目 二行目');
	});
});
