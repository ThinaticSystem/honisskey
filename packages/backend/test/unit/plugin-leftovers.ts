/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Two limits: a manifest holding what the database cannot store is not loaded, and the saves of one plugin's
// user settings take nothing from another's

import * as assert from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, test, vi } from 'vitest';
import UpdateUserSettings from '@/server/api/endpoints/i/plugin-settings/update.js';
import { reloadInstalledPlugins } from '@/core/honiplug/plugin-registry.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe('plugin manifest: what the database cannot store', () => {
	let root: string;
	beforeAll(() => {
		root = mkdtempSync(join(tmpdir(), 'plugin-text-'));
		vi.stubEnv('HONIPLUG_PLUGINS_DIR', root);
	});
	afterAll(() => {
		vi.unstubAllEnvs();
		rmSync(root, { recursive: true, force: true });
	});

	const load = (id: string, extra: Record<string, unknown>) => {
		const dir = join(root, id);
		mkdirSync(join(dir, 'client'), { recursive: true });
		writeFileSync(join(dir, 'client/index.js'), '');
		writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ apiVersion: 1, id, version: '1.0.0', client: { apiVersion: 1, entry: 'client/index.js' }, ...extra }));
		return reloadInstalledPlugins().find(plugin => plugin.id === id)!;
	};

	const refused: [string, Record<string, unknown>][] = [
		['nul-version', { version: '1\u0000' }],
		['nul-description', { description: 'a\u0000b' }],
		['high-half', { userSettings: { type: 'object', properties: { a: { type: 'string', default: '\ud83d' } } } }],
		['low-half', { userSettings: { type: 'object', properties: { a: { type: 'string', enum: ['\udd00'] } } } }],
		['half-in-a-name', { userSettings: { type: 'object', properties: { ['a\ud800']: { type: 'string' } } } }],
		['nul-in-a-name', { userSettings: { type: 'object', properties: { ['a\u0000']: { type: 'string' } } } }],
	];
	for (const [id, extra] of refused) {
		test(`${id} is not loaded, with the reason`, () => {
			const found = load(id, extra);
			assert.match(found.error ?? 'loaded', /^invalid manifest: a key or a text holds NUL or half of a surrogate pair$/);
		});
	}

	test('a whole surrogate pair is loaded', () => {
		assert.strictEqual(load('whole-pair', { description: 'a \ud83d\udd0a' }).error, null);
	});
});

describe('plugin user settings: the limit of saves', () => {
	const settings = { type: 'object', properties: { a: { type: 'string' } } };

	/** The endpoint over stand-ins, with a limiter that counts by key as the one of the server does */
	const endpoint = (factor = 1) => {
		const used = new Map<string, number>();
		const saved: string[] = [];
		const told: [string, string][] = [];
		const manifests = new Map(['one', 'two'].map(id => [id, { id, userSettings: settings }]));
		const made = new (UpdateUserSettings as any)(
			{ manifest: (id: string) => manifests.get(id) ?? null },
			{ status: async () => ({ active: true }), updateUserSettings: async (_: string, plugin: string) => { saved.push(plugin); } },
			{ limit: async ({ key, max }: { key: string; max: number }, actor: string, by: number) => {
				const counted = (used.get(`${actor}:${key}`) ?? 0) + 1;
				used.set(`${actor}:${key}`, counted);
				return counted > max / by ? { code: 'RATE_LIMIT_EXCEEDED', info: { reset: 0 } } : null;
			} },
			{ getUserPolicies: async () => ({ rateLimitFactor: factor }) },
			{ pack: async (id: string) => ({ id }) },
			{ publishMainStream: (userId: string, type: string) => { told.push([userId, type]); } },
		);
		const save = (name: string) => made.exec({ name, value: { a: 'x' } }, { id: 'me' }, null).then(() => 'saved', (err: { code: string }) => err.code);
		return { save, used, saved, told };
	};

	test('saving the settings of one plugin takes nothing from another', async () => {
		const { save, saved } = endpoint();
		for (let i = 0; i < 20; i++) assert.strictEqual(await save('one'), 'saved');
		assert.strictEqual(await save('one'), 'RATE_LIMIT_EXCEEDED');
		assert.strictEqual(await save('two'), 'saved');
		assert.strictEqual(saved.length, 21);
	});

	test('a save refused for the limit tells nobody', async () => {
		const { save, told } = endpoint();
		for (let i = 0; i < 20; i++) assert.strictEqual(await save('one'), 'saved');
		assert.deepStrictEqual(told, Array.from({ length: 20 }, () => ['me', 'meUpdated']));
		assert.strictEqual(await save('one'), 'RATE_LIMIT_EXCEEDED');
		assert.strictEqual(told.length, 20);
	});

	test('a plugin that is not installed is not counted, and a role without a limit has none', async () => {
		const unknown = endpoint();
		assert.strictEqual(await unknown.save('none'), 'NO_SUCH_PLUGIN');
		assert.strictEqual(unknown.used.size, 0);
		const unlimited = endpoint(0);
		for (let i = 0; i < 25; i++) assert.strictEqual(await unlimited.save('one'), 'saved');
	});
});
