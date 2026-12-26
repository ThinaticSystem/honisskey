/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * Achievements a plugin declares, on a running server. Run with MISSKEY_PLUGINS_DIR naming an empty directory,
 * which this fills, and MISSKEY_PLUGIN_ALLOW_CLIENT_CODE=1.
 */
process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import * as fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { beforeAll, describe, test } from 'vitest';
import { api, relativeFetch, sendEnvResetRequest, signup } from '../utils.js';
import { install, write, type Change } from '../resources/plugin-package.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (path: string, params: any, me?: any) => api(path as never, params as never, me) as Promise<{ status: number; body: any }>;

const emoji = (name: string, changes: Record<string, unknown> = {}) => ({ name, image: '/fluent-emoji/1f399.png', frame: 'bronze', ...changes });

const DECLARED = [
	{ name: 'first', image: '/fluent-emoji/1f399.png', background: ['#ffa8fc', '#90e0ff'], frame: 'bronze' },
	{ name: 'second', image: 'client/medal.png', frame: 'platinum' },
	{ name: 'Third-1', image: '/fluent-emoji/1f399.png', frame: 'silver' },
];

const declaring = (achievements: unknown): Change => (dir, manifest) => {
	manifest.achievements = achievements;
	write(dir, 'client/medal.png', 'not read by the server');
};

/** `[id, how to make it from the sample, what the list says]` */
const REFUSED: [string, Change, RegExp][] = [
	['twice', declaring([emoji('a'), emoji('a')]), /achievements: "a" is declared twice/],
	['unknown-field', declaring([emoji('a', { title: 'x' })]), /\/achievements\/0 must NOT have additional properties/],
	['bad-name', declaring([emoji('a:b')]), /\/achievements\/0\/name must match pattern/],
	['bad-color', declaring([emoji('a', { background: ['red', '#000000'] })]), /\/achievements\/0\/background\/0 must match pattern/],
	['one-color', declaring([emoji('a', { background: ['#000000'] })]), /\/achievements\/0\/background must NOT have fewer than 2 items/],
	['bad-frame', declaring([emoji('a', { frame: 'wood' })]), /\/achievements\/0\/frame must be equal to one of the allowed values/],
	['no-frame', declaring([{ name: 'a', image: '/fluent-emoji/1f399.png' }]), /\/achievements\/0 must have required property 'frame'/],
	['no-emoji', declaring([emoji('a', { image: '/fluent-emoji/0.png' })]), /achievements: "a": there is no image "\/fluent-emoji\/0\.png"/],
	['no-file', declaring([emoji('a', { image: 'client/none.png' })]), /achievements: "a": there is no image "client\/none\.png"/],
	['not-image', declaring([emoji('a', { image: 'client/index.js' })]), /achievements: "a": there is no image "client\/index\.js"/],
	['elsewhere', declaring([emoji('a', { image: '/fluent-emoji/../x.png' })]), /achievements: "a": there is no image/],
	['too-many', declaring(Array.from({ length: 65 }, (_, i) => emoji(`a${i}`))), /\/achievements must NOT have more than 64 items/],
	['no-screen', (dir, manifest) => {
		manifest.achievements = [emoji('a')];
		manifest.component = 'plugin.component.wasm';
		write(dir, 'plugin.component.wasm', 'not run by these tests');
		delete manifest.client;
		fs.rmSync(`${dir}/client`, { recursive: true });
	}, /"achievements" need a "client"/],
];

describe('plugin host: achievements of a plugin', () => {
	const root = process.env.MISSKEY_PLUGINS_DIR!;
	let admin: any;
	let user: any;

	beforeAll(async () => {
		assert.deepStrictEqual(fs.readdirSync(root), [], 'give an empty directory');
		assert.strictEqual(process.env.MISSKEY_PLUGIN_ALLOW_CLIENT_CODE, '1', 'run with the switch open');
		for (const [id, change] of REFUSED) install(root, id, change);
		const withoutPages: Change = (_, manifest) => delete manifest.client.pages;
		install(root, 'medals', (dir, manifest, outside) => {
			withoutPages(dir, manifest, outside);
			declaring(DECLARED)(dir, manifest, outside);
		});
		install(root, 'other', (dir, manifest, outside) => {
			withoutPages(dir, manifest, outside);
			declaring([emoji('rare')])(dir, manifest, outside);
		});
		install(root, 'unapproved', (dir, manifest, outside) => {
			withoutPages(dir, manifest, outside);
			declaring([emoji('first')])(dir, manifest, outside);
		});
		install(root, 'plain', withoutPages);
		await sendEnvResetRequest();
		admin = await signup({ username: 'root' });
		user = await signup({ username: 'medal_user' });
	}, 1000 * 60 * 2);

	const listed = async (name: string) => {
		const res = await call('admin/plugins/list', {}, admin);
		assert.strictEqual(res.status, 200, JSON.stringify(res.body));
		return (res.body as any[]).find(plugin => plugin.name === name);
	};
	const update = async (name: string, params: Record<string, unknown>) => (await call('admin/plugins/update', { name, ...params }, admin)).status;
	const approve = async (name: string) => update(name, { enabled: true, declarationDigest: (await listed(name)).declarationDigest });
	const claim = async (name: string) => (await call('i/claim-achievement', { name }, user)).status;
	const earned = async (): Promise<string[]> => {
		const res = await call('users/achievements', { userId: user.id }, user);
		assert.strictEqual(res.status, 200, JSON.stringify(res.body));
		return res.body.map((achievement: any) => achievement.name);
	};
	/** The names the notifications tell of. A notification is written after the request is answered */
	const notified = async (atLeast: number): Promise<string[]> => {
		for (let left = 50; ; left--) {
			const res = await call('i/notifications', { markAsRead: false }, user);
			assert.strictEqual(res.status, 200, JSON.stringify(res.body));
			const names = res.body.filter((n: any) => n.type === 'achievementEarned').map((n: any) => n.achievement).reverse();
			if (names.length >= atLeast || left === 0) return names;
			await sleep(100);
		}
	};
	/** What the server has recorded and told of, once nothing more is on its way */
	const record = async () => {
		await sleep(500);
		return { earned: await earned(), notified: await notified(0) };
	};

	test('a declaration that does not fit is refused with its reason', async () => {
		for (const [id, , reason] of REFUSED) {
			const plugin = await listed(id);
			assert.match(plugin.error ?? 'loaded', reason, id);
			assert.strictEqual(await update(id, { enabled: true }), 400, id);
		}
		for (const id of ['medals', 'other', 'unapproved', 'plain']) assert.strictEqual((await listed(id)).error, null, id);
	});

	test('before an approval a claim of its name gives nothing', async () => {
		assert.strictEqual(await claim('medals:first'), 204);
		assert.deepStrictEqual(await record(), { earned: [], notified: [] });
	});

	test('the admin list and the meta name what is declared, and only of plugins that declare any', async () => {
		assert.strictEqual(await approve('medals'), 204);
		assert.strictEqual(await approve('other'), 204);
		assert.strictEqual(await approve('plain'), 204);
		const clients = (await call('meta', { detail: true })).body.pluginClients as any[];
		assert.deepStrictEqual(clients.find(entry => entry.id === 'medals').achievements, DECLARED);
		assert.strictEqual('achievements' in clients.find(entry => entry.id === 'plain'), false);
		assert.deepStrictEqual((await listed('medals')).declaration.achievements, ['first', 'second', 'Third-1']);
		assert.strictEqual('achievements' in (await listed('plain')).declaration, false);
	});

	test('a claim of a declared name is recorded and told once', async () => {
		assert.strictEqual(await claim('medals:first'), 204);
		assert.deepStrictEqual(await notified(1), ['medals:first']);
		assert.deepStrictEqual(await earned(), ['medals:first']);
		assert.strictEqual(await claim('medals:first'), 204);
		assert.deepStrictEqual(await record(), { earned: ['medals:first'], notified: ['medals:first'] });
		assert.deepStrictEqual((await call('i', {}, user)).body.achievements.map((a: any) => a.name), ['medals:first']);
	});

	test('a name of the right shape that no active plugin declares gives nothing', async () => {
		for (const name of ['medals:nope', 'medals:rare', 'unapproved:first', 'absent:first', 'plain:first', 'unknown-field:a']) {
			assert.strictEqual(await claim(name), 204, name);
		}
		assert.deepStrictEqual(await record(), { earned: ['medals:first'], notified: ['medals:first'] });
	});

	test('a name of another shape is refused, and so is a visitor', async () => {
		for (const name of ['nope', 'medals:', ':first', 'Medals:first', 'medals:first:more', 'medals:1st', `${'a'.repeat(33)}:first`, `medals:a${'a'.repeat(64)}`]) {
			assert.strictEqual(await claim(name), 400, name);
		}
		assert.strictEqual((await call('i/claim-achievement', { name: 'medals:second' })).status, 401);
	});

	test('an achievement of core is given as before', async () => {
		assert.strictEqual(await claim('viewAchievements3min'), 204);
		assert.deepStrictEqual(await notified(2), ['medals:first', 'viewAchievements3min']);
		assert.deepStrictEqual(await earned(), ['medals:first', 'viewAchievements3min']);
	});

	test('turned off and revoked: a claim gives nothing, and what was earned stays readable', async () => {
		const kept = { earned: ['medals:first', 'viewAchievements3min'], notified: ['medals:first', 'viewAchievements3min'] };
		assert.strictEqual(await update('medals', { enabled: false }), 204);
		assert.strictEqual(await claim('medals:second'), 204);
		assert.deepStrictEqual(await record(), kept);
		assert.strictEqual((await call('i', {}, user)).status, 200);
		assert.strictEqual(await approve('medals'), 204);
		assert.strictEqual(await update('medals', { revoke: true }), 204);
		assert.strictEqual(await claim('medals:second'), 204);
		assert.deepStrictEqual(await record(), kept);
		assert.strictEqual((await call('i', {}, user)).status, 200);
		assert.strictEqual(await approve('medals'), 204);
		assert.strictEqual(await claim('medals:second'), 204);
		assert.deepStrictEqual(await notified(3), [...kept.notified, 'medals:second']);
	});

	test('the API document has both shapes of a name', async () => {
		const document = await (await relativeFetch('/api.json')).json() as any;
		const shapes = (schema: any) => schema.anyOf.map((shape: any) => shape.enum?.includes('viewAchievements3min') ?? shape.pattern.includes(':'));
		assert.deepStrictEqual(shapes(document.components.schemas.AchievementName), [true, true]);
		assert.deepStrictEqual(shapes(document.paths['/i/claim-achievement'].post.requestBody.content['application/json'].schema.properties.name), [true, true]);
	});
});
