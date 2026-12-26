/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * A save of a user's plugin settings is told to that user's own screens, as `i/update` tells of its saves.
 * Needs MISSKEY_PLUGINS_DIR holding the built `probe` plugin (the directory of zz-plugin-host.ts).
 */
process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { afterAll, beforeAll, beforeEach, describe, test } from 'vitest';
import { api, connectStream, createAppToken, signup } from '../utils.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (path: string, params: any, me?: any) => api(path as never, params as never, me) as Promise<{ status: number; body: any }>;

describe('plugin host: a save of user settings is told', () => {
	let root: any;
	let alice: any;
	let bob: any;
	/** The bodies of `meUpdated` on each open connection to `main` */
	let told: { aliceOne: any[]; aliceTwo: any[]; bob: any[] };
	let sockets: { close: () => void }[] = [];

	const save = (value: unknown, me: any, name = 'probe') => call('i/plugin-settings/update', { name, value }, me);

	/** Waits for the connection to have as many as `count`; what was sent before them is there by then */
	const until = async (list: any[], count: number) => {
		for (let i = 0; i < 300 && list.length < count; i++) await new Promise(resolve => setTimeout(resolve, 10));
		assert.ok(list.length >= count, `${list.length} of ${count} meUpdated arrived`);
	};

	const open = async (user: any) => {
		const list: any[] = [];
		sockets.push(await connectStream(user, 'main', message => {
			if (message.type === 'meUpdated') list.push(message.body);
		}));
		return list;
	};

	beforeAll(async () => {
		root = await signup({ username: 'root' });
		alice = await signup({ username: 'settings_alice' });
		bob = await signup({ username: 'settings_bob' });
		const declarationDigest = (await call('admin/plugins/list', {}, root)).body.find((p: any) => p.name === 'probe').declarationDigest;
		assert.strictEqual((await call('admin/plugins/update', { name: 'probe', enabled: true, declarationDigest }, root)).status, 204);
	}, 1000 * 60 * 2);

	beforeEach(async () => {
		told = { aliceOne: await open(alice), aliceTwo: await open(alice), bob: await open(bob) };
		return () => {
			for (const socket of sockets) socket.close();
			sockets = [];
		};
	});

	afterAll(() => {
		for (const socket of sockets) socket.close();
	});

	test('both connections of the person take the new value, and another person\'s does not', async () => {
		assert.strictEqual((await save({ color: 'red' }, alice)).status, 204);
		await until(told.aliceOne, 1);
		await until(told.aliceTwo, 1);
		assert.strictEqual((await save({ color: 'green' }, bob)).status, 204);
		await until(told.bob, 1);
		for (const list of [told.aliceOne, told.aliceTwo]) {
			assert.deepStrictEqual(list.map(me => [me.id, me.pluginSettings.probe]), [[alice.id, { color: 'red' }]]);
		}
		assert.deepStrictEqual(told.bob.map(me => [me.id, me.pluginSettings.probe]), [[bob.id, { color: 'green' }]]);
	});

	test('a refused save tells nobody', async () => {
		assert.strictEqual((await save({ junk: 'x' }, alice)).body.error.code, 'INVALID_SETTINGS');
		assert.strictEqual((await save({ color: 1 }, alice)).body.error.code, 'INVALID_SETTINGS');
		assert.strictEqual((await save({ color: 'red' }, alice, 'not-installed')).body.error.code, 'NO_SUCH_PLUGIN');
		// The one that is kept comes after whatever the refused ones would have sent
		assert.strictEqual((await save({ color: 'yellow' }, alice)).status, 204);
		await until(told.aliceOne, 1);
		assert.deepStrictEqual(told.aliceOne.map(me => me.pluginSettings.probe), [{ color: 'yellow' }]);
	});

	test('what is told has the shape of what `i/update` tells', async () => {
		assert.strictEqual((await call('i/update', { name: 'Alice' }, alice)).status, 200);
		await until(told.aliceOne, 1);
		assert.strictEqual((await save({ color: 'white' }, alice)).status, 204);
		await until(told.aliceOne, 2);
		const [byUpdate, bySettings] = told.aliceOne;
		assert.deepStrictEqual(Object.keys(bySettings).sort(), Object.keys(byUpdate).sort());
		assert.ok('email' in bySettings);
		assert.deepStrictEqual(bySettings.pluginSettings.probe, { color: 'white' });
	});

	test('a save by an app\'s token sends no secrets, as `i/update` does not', async () => {
		const app = { token: await createAppToken(alice, ['write:account']), bearer: true };
		assert.strictEqual((await save({ color: 'black' }, app)).status, 204);
		await until(told.aliceOne, 1);
		assert.strictEqual(told.aliceOne[0].id, alice.id);
		assert.ok(!('email' in told.aliceOne[0]));
		assert.ok(!('securityKeysList' in told.aliceOne[0]));
	});
});
