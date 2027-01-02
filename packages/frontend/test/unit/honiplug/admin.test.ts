/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type * as Misskey from 'misskey-js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import { configOf, formOf, valuesOf } from '@/pages/admin/honiplug.config.js';
import XPlugin from '@/pages/admin/honiplug.plugin.vue';
import { reviewOf } from '@/pages/admin/honiplug.review.js';
import { themeManager } from '@/theme.js';

vi.mock('@/os.js', async original => ({ ...await original<typeof os>(), apiWithDialog: vi.fn(async () => {}), confirm: vi.fn(async () => ({ canceled: false })) }));

beforeEach(() => { vi.spyOn(themeManager, 'currentCompiledTheme', 'get').mockReturnValue({ panel: '#fff' } as never); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const plugin = (changes: object = {}) => ({
	id: 'mine',
	state: 'unapproved',
	reason: null,
	digest: 'shown-digest',
	enabled: false,
	order: 0,
	texts: { 'en-US': { title: 'Mine', config: { 'server.url': { title: 'Address' } }, policies: { canListen: 'Can listen' } } },
	config: {},
	manifest: {
		id: 'mine',
		version: '1.0.0',
		server: {
			component: 'plugin.component.wasm',
			endpoints: { list: { permission: 'read' }, stop: { requireModerator: true, requireCredential: true, permission: 'write', runsWhenDisabled: true } },
			subscribes: ['noteCreated'],
		},
		requiredConfig: ['server.url'],
		config: {
			type: 'object',
			properties: {
				server: { type: 'object', properties: { url: { type: 'string' }, key: { type: 'object', secret: true, readable: true, properties: { env: { type: 'string' } } } } },
				limit: { type: 'integer', default: 5 },
				names: { type: 'array', items: { type: 'string' }, default: [] },
			},
		},
		policies: { canListen: { type: 'boolean', default: false } },
		client: { entry: 'client/index.js', coreApi: ['users/show'], uses: ['microphone'] },
	},
	...changes,
}) as unknown as Misskey.entities.HoniPlugForAdmin;

describe('settings of a plugin', () => {
	test('each value is a field, and what was typed is stored without the defaults', () => {
		const given = plugin({ config: { server: { url: 'http://a', key: { env: 'KEY' } } } });
		expect(formOf(given)).toMatchObject({
			'server.url': { type: 'string', label: 'Address', required: true },
			'server.key': { type: 'string', label: 'server.key' },
			'limit': { type: 'number' },
			'names': { type: 'string', multiline: true },
		});

		const values = valuesOf(given);
		expect(values).toEqual({ 'server.url': 'http://a', 'server.key': 'KEY', 'limit': 5, 'names': '[]' });
		expect(configOf(given, values)).toEqual({ config: given.config, error: null });
		expect(configOf(given, { ...values, 'server.key': '', 'limit': 6, 'names': '["a"]' }).config).toEqual({ server: { url: 'http://a' }, limit: 6, names: ['a'] });
	});

	test('what is not JSON is told by the name of the field', () => {
		expect(configOf(plugin(), { ...valuesOf(plugin()), names: '[' }).error).toMatch(/^names: /);
	});
});

test('the review lists what the manifest asks for', () => {
	const { _review, _callers } = i18n.ts._honiplug;
	const review = Object.fromEntries(reviewOf(plugin()).map(({ label, lines }) => [label, lines]));

	expect(review).toMatchObject({
		[_review.secrets]: ['server.key'],
		[_review.endpoints]: [`list: ${_callers.anyone}`, `stop: ${_callers.moderator}`],
		[_review.permissions]: ['read:honiplug:mine', 'write:honiplug:mine'],
		[_review.runsWhenDisabled]: ['stop'],
		[_review.policies]: ['Can listen (canListen)'],
		[_review.receives]: ['noteCreated'],
		[_review.coreApi]: ['users/show'],
		[_review.uses]: ['microphone'],
		[_review.digest]: ['shown-digest'],
	});
});

describe('an admin', () => {
	const open = (given: ReturnType<typeof plugin>) => render(XPlugin, { props: { plugin: given }, global: { components, directives } });
	const { _honiplug } = i18n.ts;

	test('is warned about the code of the screen, and approves the files that are shown', async () => {
		const { getByText, getByRole, emitted } = open(plugin());
		getByText(_honiplug.screenCodeNote);
		await fireEvent.click(getByRole('button', { name: _honiplug.approve }));

		expect(os.apiWithDialog).toHaveBeenCalledWith('admin/honiplug/update', { id: 'mine', approvedDigest: 'shown-digest', enabled: true }, undefined, expect.anything());
		await waitFor(() => expect(emitted('changed')).toHaveLength(1));
	});

	test('deletes the data of a plugin whose files are gone', async () => {
		const { findByRole, getByRole, queryByRole } = open(plugin({ state: 'missing', manifest: null, digest: null, texts: {} }));
		await fireEvent.click(getByRole('button', { name: /mine/ }));
		await fireEvent.click(await findByRole('button', { name: _honiplug.deleteData }));

		expect(queryByRole('button', { name: _honiplug.approve })).toBeNull();
		expect(os.confirm).toHaveBeenCalledOnce();
		await waitFor(() => expect(os.apiWithDialog).toHaveBeenCalledWith('admin/honiplug/delete-data', { id: 'mine' }));
	});
});
