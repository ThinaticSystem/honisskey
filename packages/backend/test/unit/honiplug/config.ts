/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What the screen of plugins of an admin is told about settings, and what of a change is recorded

import * as assert from 'node:assert';
import { describe, test } from 'vitest';
import { changedConfigPaths, configDigestOf, requirementsOf, resolvePluginConfig, withoutSecretValues } from '@/core/honiplug/manifest/config.js';
import { schemaProblem, secretFields, type ValueSchema } from '@/core/honiplug/manifest/value-schema.js';
import type { PluginManifest } from '@/core/honiplug/manifest/manifest.js';

const secret = { type: 'object', secret: true };

const manifest = {
	id: 'two-parts',
	config: {
		type: 'object',
		properties: {
			title: { type: 'string', default: 'a title' },
			service: { type: 'object', properties: { key: secret, id: { type: 'string' } } },
			hosts: { type: 'array', items: { type: 'string' } },
			other: secret,
			count: { type: 'integer' },
		},
	},
	requires: ['count', 'service.id', 'title'],
} as unknown as PluginManifest;

const env = { HONIPLUG_PLUGIN_TWO_PARTS__KEY: 'the value', HONIPLUG_PLUGIN_TWO__KEY: 'of another plugin', PATH: '/bin' };

describe('plugin settings: what is asked for', () => {
	const of = (value: unknown) => requirementsOf(manifest, value, env);

	test('the required fields and every secret, once, in the order of the declaration', () => {
		assert.deepStrictEqual(of({}), [
			{ path: 'title', required: true, isSet: true, env: null },
			{ path: 'service.key', required: false, isSet: false, env: null },
			{ path: 'service.id', required: true, isSet: false, env: null },
			{ path: 'other', required: false, isSet: false, env: null },
			{ path: 'count', required: true, isSet: false, env: null },
		]);
	});

	test('a secret is set when the variable it names has a value, and 0 is a value', () => {
		const found = of({ service: { key: { env: 'HONIPLUG_PLUGIN_TWO_PARTS__KEY' }, id: 'x' }, other: { env: 'HONIPLUG_PLUGIN_TWO_PARTS__NONE' }, count: 0, title: '' });
		assert.deepStrictEqual(found.map(item => [item.path, item.isSet, item.env]), [
			['title', false, null],
			['service.key', true, 'HONIPLUG_PLUGIN_TWO_PARTS__KEY'],
			['service.id', true, null],
			['other', false, 'HONIPLUG_PLUGIN_TWO_PARTS__NONE'],
			['count', true, null],
		]);
		assert.ok(!JSON.stringify(found).includes('the value'));
	});

	test.each([
		[{ env: 'PATH' }],
		[{ env: 'HONIPLUG_PLUGIN_TWO__KEY' }],
		['typed as it is'],
		[{ env: 1 }],
	])('what is not a reference to a variable of the plugin is neither named nor read: %j', key => {
		const found = of({ service: { key } }).find(item => item.path === 'service.key');

		assert.deepStrictEqual(found, { path: 'service.key', required: false, isSet: false, env: null });
	});

	test('a manifest without a config asks for nothing', () => {
		assert.deepStrictEqual(requirementsOf({ id: 'none' } as PluginManifest, {}), []);
	});

	test('a check of the config agrees about what is set', () => {
		const resolved = resolvePluginConfig(manifest, { service: { key: { env: 'HONIPLUG_PLUGIN_TWO_PARTS__KEY' }, id: 'x' }, count: 0 }, env);
		assert.ok(resolved.ok);
		assert.deepStrictEqual([resolved.missing, resolved.isSet('service.key'), resolved.secret('service.key')], [[], true, 'the value']);
	});
});

describe('plugin settings: what changed', () => {
	const paths = (before: unknown, after: unknown) => changedConfigPaths(manifest, before, after);

	test('the names of the values that differ, in the order of the declaration', () => {
		assert.deepStrictEqual(paths({ count: 1, service: { id: 'a' } }, { service: { id: 'b', key: { env: 'HONIPLUG_PLUGIN_TWO_PARTS__KEY' } }, hosts: ['h'] }), ['service.key', 'service.id', 'hosts', 'count']);
	});

	test('the same values in another order, or an empty group, are no change', () => {
		assert.deepStrictEqual(paths({ count: 1, service: { id: 'a', key: { env: 'A' } } }, { service: { key: { env: 'A' }, id: 'a' }, count: 1 }), []);
		assert.deepStrictEqual(paths({}, { service: {} }), []);
	});

	test('a value of an earlier version of the manifest that is dropped is named', () => {
		assert.deepStrictEqual(paths({ gone: { deep: 1 }, service: { old: 2 } }, {}), ['service.old', 'gone']);
	});

	test('the mark of the stored values does not depend on their order', () => {
		assert.strictEqual(configDigestOf({ a: 1, b: { c: 2, d: 3 } }), configDigestOf({ b: { d: 3, c: 2 }, a: 1 }));
		assert.notStrictEqual(configDigestOf({}), configDigestOf({ a: 1 }));
		assert.match(configDigestOf({}), /^[0-9a-f]{64}$/);
	});
});

describe('plugin settings: secrets in the items of lists', () => {
	const readable = { type: 'object', secret: true, readable: true };
	const lists = {
		id: 'two-parts',
		config: {
			type: 'object',
			properties: {
				servers: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, password: readable } } },
				token: { type: 'object', secret: true, default: { env: 'HONIPLUG_PLUGIN_TWO_PARTS__KEY' } },
			},
		},
	} as unknown as PluginManifest;

	const reference = (name: string) => ({ env: `HONIPLUG_PLUGIN_TWO_PARTS__${name}` });
	const value = { servers: [{ name: 'a' }, { name: 'b', password: reference('KEY') }, { name: 'c', password: reference('NONE') }] };

	test('each item that names a secret is asked for by its place', () => {
		assert.deepStrictEqual(requirementsOf(lists, value, env), [
			{ path: 'servers.1.password', required: false, isSet: true, env: 'HONIPLUG_PLUGIN_TWO_PARTS__KEY' },
			{ path: 'servers.2.password', required: false, isSet: false, env: 'HONIPLUG_PLUGIN_TWO_PARTS__NONE' },
			{ path: 'token', required: false, isSet: true, env: 'HONIPLUG_PLUGIN_TWO_PARTS__KEY' },
		]);
	});

	test('the plugin is given the values of `readable` secrets only, and none that has no value', () => {
		const resolved = resolvePluginConfig(lists, value, env);
		assert.ok(resolved.ok);
		assert.deepStrictEqual(resolved.forPlugin(), {
			servers: [{ name: 'a' }, { name: 'b', password: 'the value' }, { name: 'c' }],
			token: reference('KEY'),
		});
		assert.deepStrictEqual(resolved.value.servers, value.servers);
		assert.strictEqual(resolved.secret('token'), 'the value');
	});

	test.each(['PATH', 'HONIPLUG_PLUGIN_TWO__KEY'])('a variable that is not of the plugin in an item is refused: %s', variable => {
		const resolved = resolvePluginConfig(lists, { servers: [{ password: { env: variable } }] }, env);

		assert.ok(!resolved.ok);
		assert.match(resolved.error, /servers\.0\.password must be/);
	});

	test('a plain value in an item is refused, without saying the value', () => {
		const typed = resolvePluginConfig(lists, { servers: [{ password: 'typed as it is' }] }, env);
		assert.ok(!typed.ok);
		assert.ok(!typed.error.includes('typed as it is'));
	});

	test('what was typed where a secret is now is taken out, and nothing else', () => {
		const stored = { servers: [{ name: 'a', password: 'typed' }, { name: 'b', password: '' }, { name: 'c', password: reference('KEY') }, { password: { env: 'x', more: 'typed' } }], gone: 'kept', token: 'typed' };
		assert.deepStrictEqual(withoutSecretValues(lists, stored), {
			servers: [{ name: 'a', password: { env: '' } }, { name: 'b' }, { name: 'c', password: reference('KEY') }, { password: { env: '' } }],
			gone: 'kept',
			token: { env: '' },
		});
		assert.ok(!resolvePluginConfig(lists, { servers: [{ password: { env: '' } }] }, env).ok);
	});

	test('the declaration names the secrets of lists with `[]`, and which of them are read', () => {
		assert.deepStrictEqual(secretFields(lists.config as ValueSchema), [
			{ path: 'servers[].password', default: null, readable: true },
			{ path: 'token', default: reference('KEY') },
		]);
	});

	test('`secret` is for config fields, in lists too', () => {
		assert.strictEqual(schemaProblem(lists.config, 'config'), null);
		assert.match(schemaProblem(lists.config, 'userSettings')!, /only for config fields/);
	});

	test.each([
		[{ type: 'object', readable: true }],
		[{ type: 'object', secret: true, readable: false }],
	])('`readable` is only `true`, and only on a secret: %j', field => {
		assert.match(schemaProblem({ type: 'object', properties: { a: field } }, 'config')!, /`readable`/);
	});
});
