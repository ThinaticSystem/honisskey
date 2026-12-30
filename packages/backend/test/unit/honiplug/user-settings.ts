/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// How often a user may save the settings of a plugin, and who is told of a save

import * as assert from 'node:assert';
import { describe, test } from 'vitest';
import { BUDGET } from '@/core/honiplug/misc/budget.js';
import UpdateUserSettings from '@/server/api/endpoints/i/plugin-settings/update.js';

const LIMIT = BUDGET.rate.userSettingsSavesPerHour;

/* eslint-disable @typescript-eslint/no-explicit-any */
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
			{ status: async () => ({ active: true }) },
			{ update: async (_: string, plugin: string) => { saved.push(plugin); } },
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
		for (let i = 0; i < LIMIT; i++) assert.strictEqual(await save('one'), 'saved');
		assert.strictEqual(await save('one'), 'RATE_LIMIT_EXCEEDED');
		assert.strictEqual(await save('two'), 'saved');
		assert.strictEqual(saved.length, LIMIT + 1);
	});

	test('a save refused for the limit tells nobody', async () => {
		const { save, told } = endpoint();
		for (let i = 0; i < LIMIT; i++) assert.strictEqual(await save('one'), 'saved');
		assert.deepStrictEqual(told, Array.from({ length: LIMIT }, () => ['me', 'meUpdated']));
		assert.strictEqual(await save('one'), 'RATE_LIMIT_EXCEEDED');
		assert.strictEqual(told.length, LIMIT);
	});

	test('a plugin that is not installed is not counted, and a role without a limit has none', async () => {
		const unknown = endpoint();
		assert.strictEqual(await unknown.save('none'), 'NO_SUCH_PLUGIN');
		assert.strictEqual(unknown.used.size, 0);
		const unlimited = endpoint(0);
		for (let i = 0; i < LIMIT + 1; i++) assert.strictEqual(await unlimited.save('one'), 'saved');
	});
});
