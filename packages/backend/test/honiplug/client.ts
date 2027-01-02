/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { beforeAll, describe, test } from 'vitest';
import { port, signup } from '../utils.js';
import { approvePlugin, call, listedPlugin, updatePlugin } from '../resources/honiplug/api.js';
import type * as misskey from 'misskey-js';

describe('HoniPlug: what clients get', () => {
	let root: misskey.entities.SignupResponse;
	let digest: string;

	beforeAll(async () => {
		root = await signup({ username: 'root' });
		digest = (await listedPlugin(root, 'panel')).digest;
	}, 1000 * 60 * 2);

	const get = (path: string, headers: Record<string, string> = {}) => fetch(`http://127.0.0.1:${port}/honiplug-assets/${path}`, { headers });
	const clients = async () => (await call('meta', {})).body.honiPlugClients;

	test('承認した中身だけを、有効な間だけ配る', async () => {
		const path = `panel/${digest}/client/index.js`;
		assert.strictEqual((await get(path)).status, 404);

		await approvePlugin(root, 'panel');
		const res = await get(path);
		assert.ok((await res.text()).endsWith('export function launch() {}\n'));
		assert.match(res.headers.get('content-type')!, /^text\/javascript/);
		assert.strictEqual(res.headers.get('x-content-type-options'), 'nosniff');
		assert.deepStrictEqual(await (await get(`panel/${digest}/locale.en-US.json`)).json(), { _manifest: { title: 'Panel' }, hello: 'Hello' });

		for (const refused of [
			`panel/${'0'.repeat(64)}/client/index.js`,
			`panel/${digest}/manifest.json`,
			`panel/${digest}/client/none.js`,
			`panel/${digest}/client/..%2fmanifest.json`,
			`none/${digest}/client/index.js`,
		]) {
			assert.strictEqual((await get(refused)).status, 404, refused);
		}

		await updatePlugin(root, 'panel', { enabled: false });
		assert.strictEqual((await get(path)).status, 404);
		await updatePlugin(root, 'panel', { enabled: true });
	});

	test('スクリプトの入った絵は囲いの中で開かれ、Service Worker としては読めない', async () => {
		const svg = await get(`panel/${digest}/client/badge.svg`);
		assert.strictEqual(svg.headers.get('content-security-policy'), 'default-src \'none\'; sandbox');
		assert.strictEqual((await get(`panel/${digest}/client/index.js`, { 'service-worker': 'script' })).status, 404);
	});

	test('meta には、画面のある使えるプラグインが、管理者の決めた順に出る', async () => {
		assert.deepStrictEqual(await clients(), [{
			id: 'panel',
			version: '0.1.0',
			digest,
			order: 0,
			icon: { type: 'ti', name: 'layout' },
			languages: ['en-US'],
			client: { entry: 'client/index.js', pages: [{ path: '/panel', navigation: {} }], userSettings: { type: 'object', properties: { color: { type: 'string' } } } },
			achievements: [{ name: 'opened', icon: { type: 'image', src: 'client/badge.svg' }, frame: 'bronze' }],
		}]);

		await approvePlugin(root, 'second', { order: 1 });
		assert.deepStrictEqual((await clients()).map((client: { id: string }) => client.id), ['panel', 'second']);
		await updatePlugin(root, 'panel', { order: 2 });
		assert.deepStrictEqual((await clients()).map((client: { id: string }) => client.id), ['second', 'panel']);
	});

	test('宣言した実績だけを獲得できる', async () => {
		assert.strictEqual((await call('i/claim-achievement', { name: 'panel:opened' }, root)).status, 204);
		assert.strictEqual((await call('i/claim-achievement', { name: 'panel:other' }, root)).status, 400);
		const { achievements } = (await call('i', {}, root)).body;
		assert.ok(achievements.some((achievement: { name: string }) => achievement.name === 'panel:opened'));
	});
});
