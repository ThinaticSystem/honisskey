/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { assert, describe, test } from 'vitest';
import { configFieldsOf, configToSend, editorValuesOf } from '@/pages/admin/honiplug-plugins.config.js';

const schema = {
	type: 'object',
	properties: {
		servers: { type: 'array', items: { type: 'object', properties: { urls: { type: 'string' }, password: { type: 'object', secret: true, readable: true } } } },
		token: { type: 'object', secret: true },
	},
};
const items = [{ path: 'servers.1.password', required: false, isSet: false, env: 'HONIPLUG_PLUGIN_A__TURN' }];
const requirements = [...items, { path: 'token', required: true, isSet: true, env: 'HONIPLUG_PLUGIN_A__TOKEN' }];

describe('plugin settings with secrets', () => {
	test('a list whose items have a secret says which, and how each stored item stands', () => {
		const [servers, token] = configFieldsOf(schema, requirements);
		assert.strictEqual(servers.kind, 'json');
		assert.deepStrictEqual(servers.kind === 'json' ? servers.secrets : null, { names: ['password'], readable: true, items });
		assert.deepStrictEqual(token, { path: 'token', keys: ['token'], required: true, kind: 'secret', env: 'HONIPLUG_PLUGIN_A__TOKEN', isSet: true, readable: false });
	});

	test('the reference typed in an item is sent as it is', () => {
		const fields = configFieldsOf(schema, requirements);
		const saved = editorValuesOf(fields, {});
		const typed = [{ urls: 'turn:x', password: { env: 'HONIPLUG_PLUGIN_A__TURN' } }];
		assert.deepStrictEqual(configToSend(fields, {}, saved, { ...saved, servers: JSON.stringify(typed) }), { servers: typed });
	});
});
