/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Every budget of the plugin host, at its limit and one past it

import * as assert from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { admitOutput, BUDGET, declarationProblem, inputProblem } from '@/core/plugin-host/plugin-budget.js';
import { reloadInstalledPlugins, type PluginManifest } from '@/core/plugin-host/plugin-registry.js';
import { validatorsOf } from '@/core/plugin-host/plugin-validators.js';

const string = { type: 'string' };
const times = <T>(count: number, item: (i: number) => T): T[] => Array.from({ length: count }, (_, i) => item(i));
const object = (fields: unknown[]) => ({ type: 'object', properties: Object.fromEntries(fields.map((field, i) => [`p${i}`, field])) });

/** A manifest whose schemas together have `count` schema objects */
function withSchemas(count: number) {
	const groups = Math.ceil((count - 1) / 64);
	let left = count - 1 - groups;
	return { userSettings: object(times(groups, () => {
		const size = Math.min(63, left);
		left -= size;
		return object(times(size, () => string));
	})) };
}

const nested = (depth: number): Record<string, unknown> => depth === 1 ? string : { type: 'array', items: nested(depth - 1) };
const config = (field: unknown) => ({ config: object([field]) });
const defaults = (chars: number) => ({ userSettings: object(times(5, i => ({ type: 'string', default: 'x'.repeat(i < 4 ? 4000 : chars - 4 * 4002 - 2) }))) });

describe('plugin budget: declaration', () => {
	const limit = BUDGET.schema;
	const cases: [string, unknown, unknown, RegExp][] = [
		['schemas in a manifest', withSchemas(limit.nodes), withSchemas(limit.nodes + 1), /schemas in the manifest/],
		['properties of one object', config(object(times(limit.properties, () => string))), config(object(times(limit.properties + 1, () => string))), /properties/],
		['values of one enum', config({ type: 'string', enum: times(limit.enumValues, String) }), config({ type: 'string', enum: times(limit.enumValues + 1, String) }), /`enum` of more/],
		['enum values in all', { userSettings: object(times(16, () => ({ type: 'string', enum: times(64, String) }))) }, { userSettings: object([...times(16, () => ({ type: 'string', enum: times(64, String) })), { type: 'string', enum: ['a'] }]) }, /`enum` values in the manifest/],
		['nesting of schemas', { config: nested(limit.depth) }, { config: nested(limit.depth + 1) }, /schemas nested deeper/],
		['branches of anyOf', config({ anyOf: times(limit.branches, () => string) }), config({ anyOf: times(limit.branches + 1, () => string) }), /anyOf/],
		['maxItems', config({ type: 'array', items: string, maxItems: limit.arrayItems }), config({ type: 'array', items: string, maxItems: limit.arrayItems + 1 }), /maxItems/],
		['default values', defaults(limit.defaultChars), defaults(limit.defaultChars + 1), /`default` values/],
		['schemas of params', { endpoints: { 'a/b': { params: object(times(limit.properties, () => string)) } } }, { endpoints: { 'a/b': { params: object(times(limit.properties + 1, () => string)) } } }, /endpoint "a\/b" params/],
		['length of a string', { description: 'x'.repeat(BUDGET.manifest.stringChars) }, { description: 'x'.repeat(BUDGET.manifest.stringChars + 1) }, /a string longer/],
		['length of a key', { ['k'.repeat(BUDGET.manifest.keyChars)]: 1 }, { ['k'.repeat(BUDGET.manifest.keyChars + 1)]: 1 }, /is not allowed/],
		['entries in one place', { a: times(BUDGET.manifest.entries, () => 1) }, { a: times(BUDGET.manifest.entries + 1, () => 1) }, /entries in one place/],
	];
	for (const [what, at, past, message] of cases) {
		test(what, () => {
			assert.strictEqual(declarationProblem(at), null);
			assert.match(declarationProblem(past) ?? '', message);
		});
	}

	test('a manifest of any shape is measured without failing', () => {
		for (const manifest of [null, 1, 'x', [], { endpoints: 1 }, { endpoints: { a: null } }, { config: { properties: 1, items: 1, anyOf: 1, enum: 1 } }]) {
			assert.strictEqual(declarationProblem(manifest), null);
		}
	});
});

describe('plugin budget: loading', () => {
	let root: string;
	let before: string | undefined;

	beforeAll(() => {
		before = process.env.MISSKEY_PLUGINS_DIR;
		root = mkdtempSync(join(tmpdir(), 'plugin-budget-'));
		process.env.MISSKEY_PLUGINS_DIR = root;
	});

	afterAll(() => {
		if (before === undefined) delete process.env.MISSKEY_PLUGINS_DIR;
		else process.env.MISSKEY_PLUGINS_DIR = before;
		reloadInstalledPlugins();
		rmSync(root, { recursive: true });
	});

	const put = (id: string, rest: Record<string, unknown>, bytes?: number) => {
		mkdirSync(join(root, id));
		let text = JSON.stringify({ apiVersion: 1, id, version: '0', component: 'plugin.component.wasm', ...rest });
		if (bytes !== undefined) text += ' '.repeat(bytes - Buffer.byteLength(text));
		writeFileSync(join(root, id, 'manifest.json'), text);
		writeFileSync(join(root, id, 'plugin.component.wasm'), '');
	};
	const endpoints = (id: string, count: number) => ({ endpoints: Object.fromEntries(times(count, i => [`${id}/e${i}`, { params: { type: 'object' } }])) });
	const named = (count: number, value: unknown) => Object.fromEntries(times(count, i => [`n${i}`, value]));
	const upstreams = (count: number) => times(count, i => ({ name: `u${i}`, defaultBaseUrl: 'https://example.invalid/', timeoutMs: 1000 }));
	const limit = BUDGET.manifest;

	test('at the limit a manifest is loaded, one past it is listed with the reason', () => {
		put('bytes-at', {}, limit.bytes);
		put('bytes-past', {}, limit.bytes + 1);
		put('endpoints-at', endpoints('endpoints-at', limit.endpoints));
		put('endpoints-past', endpoints('endpoints-past', limit.endpoints + 1));
		put('upstreams-at', { upstreams: upstreams(limit.upstreams) });
		put('upstreams-past', { upstreams: upstreams(limit.upstreams + 1) });
		put('policies-at', { policies: named(limit.named, { type: 'boolean', default: true, aggregate: 'any' }) });
		put('policies-past', { policies: named(limit.named + 1, { type: 'boolean', default: true, aggregate: 'any' }) });
		put('timers-at', { timers: named(limit.timers, { intervalSec: 60 }) });
		put('timers-past', { timers: named(limit.timers + 1, { intervalSec: 60 }) });
		put('schemas-at', withSchemas(BUDGET.schema.nodes));
		put('schemas-past', withSchemas(BUDGET.schema.nodes + 1));
		const found = Object.fromEntries(reloadInstalledPlugins().map(plugin => [plugin.id, plugin.error]));
		for (const what of ['bytes', 'endpoints', 'upstreams', 'policies', 'timers', 'schemas']) {
			assert.strictEqual(found[`${what}-at`], null, what);
			assert.match(found[`${what}-past`] ?? '', /invalid manifest/, what);
		}
		assert.match(found['schemas-past']!, new RegExp(`more than ${BUDGET.schema.nodes} schemas`));
		assert.match(found['bytes-past']!, /larger than 65536 bytes/);
	});

	test('a manifest is compiled once', () => {
		const manifest = reloadInstalledPlugins().find(plugin => plugin.id === 'endpoints-at')!.manifest as PluginManifest;
		const first = validatorsOf(manifest);
		assert.ok(first.ok);
		assert.strictEqual(validatorsOf(manifest), first);
		assert.strictEqual(first.validators.params.size, limit.endpoints);
	});

	test('`userSettings`: a whole value needs what is required, one property is checked alone', () => {
		put('settings', { userSettings: { type: 'object', required: ['a'], properties: { a: { type: 'string' }, b: { type: 'integer', minimum: 1, default: 2 } } } });
		const built = validatorsOf(reloadInstalledPlugins().find(plugin => plugin.id === 'settings')!.manifest as PluginManifest);
		assert.ok(built.ok);
		const { userSettings, userSettingField } = built.validators;
		assert.strictEqual(userSettings({ a: 'x', b: 1 }), true);
		assert.strictEqual(userSettings({ b: 1 }), false);
		assert.strictEqual(userSettings({ a: 'x', b: 0 }), false);
		assert.strictEqual(userSettingField('b', 3), true);
		assert.strictEqual(userSettingField('b', 0), false);
		put('settings-default', { userSettings: { type: 'object', properties: { b: { type: 'integer', default: 'two' } } } });
		const wrong = validatorsOf(reloadInstalledPlugins().find(plugin => plugin.id === 'settings-default')!.manifest as PluginManifest);
		assert.deepStrictEqual(wrong, { ok: false, error: 'userSettings "b": default does not match its schema' });
	});
});

describe('plugin budget: input', () => {
	const limit = BUDGET.input;
	/** An object of arrays with `count` values in all, itself included */
	const values = (count: number) => {
		const out: Record<string, number[]> = {};
		for (let left = count - 1, i = 0; left > 0; i++) {
			const size = Math.min(limit.arrayItems, left - 1);
			out[`a${i}`] = times(size, () => 1);
			left -= size + 1;
		}
		return out;
	};
	const deep = (depth: number): unknown => depth === 0 ? 1 : [deep(depth - 1)];

	test('values', () => {
		assert.strictEqual(inputProblem(values(limit.values)), null);
		assert.match(inputProblem(values(limit.values + 1))!, /values/);
		assert.match(inputProblem(Object.fromEntries(times(100_000, i => [`k${i}`, 1])))!, /values/);
	});

	test('characters of strings and keys', () => {
		assert.strictEqual(inputProblem({ s: 'x'.repeat(limit.chars - 1) }), null);
		assert.match(inputProblem({ s: 'x'.repeat(limit.chars) })!, /characters/);
		assert.match(inputProblem({ ['k'.repeat(limit.chars + 1)]: 1 })!, /characters/);
	});

	test('nesting', () => {
		assert.strictEqual(inputProblem(deep(limit.depth)), null);
		assert.match(inputProblem(deep(limit.depth + 1))!, /nested/);
		assert.match(inputProblem(JSON.parse('['.repeat(200_000) + ']'.repeat(200_000)))!, /nested/);
	});

	test('items of an array, declared or not', () => {
		assert.strictEqual(inputProblem({ list: times(limit.arrayItems, () => 'a') }), null);
		assert.match(inputProblem({ list: times(limit.arrayItems + 1, () => 'a') })!, /array/);
		assert.strictEqual(inputProblem(undefined), null);
	});
});

describe('plugin budget: output', () => {
	const limit = BUDGET.output;
	const problem = (as: 'result' | 'message' | 'arguments', output: unknown): string | null => {
		const admitted = admitOutput(as, output);
		return admitted.ok ? null : admitted.problem;
	};
	const list = (count: number) => `[${times(count - 1, () => '1').join(',')}]`;

	for (const as of ['result', 'message'] as const) {
		test(`${as}: characters, values and nesting`, () => {
			const { chars, values } = limit[as];
			assert.strictEqual(problem(as, JSON.stringify('x'.repeat(chars - 2))), null);
			assert.match(problem(as, JSON.stringify('x'.repeat(chars - 1)))!, /characters/);
			assert.strictEqual(problem(as, list(values)), null);
			assert.match(problem(as, list(values + 1))!, /values/);
			assert.strictEqual(problem(as, '['.repeat(limit.depth) + ']'.repeat(limit.depth)), null);
			assert.match(problem(as, '['.repeat(limit.depth + 1) + ']'.repeat(limit.depth + 1))!, /nested/);
		});
	}

	test('what is inside a string is not counted', () => {
		assert.strictEqual(problem('message', JSON.stringify({ text: `${'['.repeat(100)}${','.repeat(5000)}"\\` })), null);
		assert.deepStrictEqual(admitOutput('message', '{ "a": [ ], "b": {} }'), { ok: true, value: { a: [], b: {} } });
	});

	test('what is not JSON is refused without quoting it', () => {
		assert.strictEqual(problem('result', 'secret text'), 'not JSON');
		assert.strictEqual(problem('result', 1), 'not a string');
	});

	test('arguments of a host call', () => {
		assert.strictEqual(problem('arguments', ['x'.repeat(limit.argumentChars), undefined, 1n]), null);
		assert.match(problem('arguments', ['x'.repeat(limit.argumentChars), 'y'])!, /characters/);
		assert.strictEqual(problem('arguments', [times(limit.listItems, () => 'a')]), null);
		assert.match(problem('arguments', [times(limit.listItems + 1, () => 'a')])!, /list/);
	});
});
