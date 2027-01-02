/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The settings of a plugin as a form: a field for each value that is not in another object, by its dotted path

import type * as Misskey from 'misskey-js';
import type { Form } from '@/utility/form.js';
import { wordOf } from './honiplug.words.js';
import { i18n } from '@/i18n.js';

type Plugin = Misskey.entities.HoniPlugForAdmin;
type Config = Record<string, any>;

type Schema = {
	type?: string;
	default?: unknown;
	enum?: string[];
	properties?: Record<string, Schema>;
	/** Holds the name of an environment variable */
	secret?: boolean;
	/** The code of the plugin gets the value of the variable */
	readable?: boolean;
};

const isObject = (value: unknown): value is Config => typeof value === 'object' && value != null && !Array.isArray(value);

export function fieldsOf(plugin: Plugin): { path: string; schema: Schema; label: string | null; }[] {
	const visit = (schema: Schema, path: string): { path: string; schema: Schema; }[] => schema.properties == null || schema.secret
		? [{ path, schema }]
		: Object.entries(schema.properties).flatMap(([key, child]) => visit(child, path === '' ? key : `${path}.${key}`));

	const root = (plugin.manifest?.config ?? {}) as Schema;
	return (root.properties == null ? [] : visit(root, '')).map(field => ({ ...field, label: wordOf(plugin, 'config', field.path, 'title') }));
}

/** What a form cannot draw by itself is written as JSON */
const isJson = ({ type, secret }: Schema) => !secret && !['string', 'number', 'integer', 'boolean'].includes(type ?? '');

export function formOf(plugin: Plugin): Form {
	return Object.fromEntries(fieldsOf(plugin).map(({ path, schema, label }) => {
		const notes = [
			wordOf(plugin, 'config', path, 'description'),
			schema.secret ? i18n.ts._honiplug.secretNote : null,
			schema.readable ? i18n.ts._honiplug.secretReadableNote : null,
			isJson(schema) ? 'JSON' : null,
		];
		const item = { label: label ?? path, description: notes.filter(note => note != null).join('\n'), required: plugin.manifest?.requiredConfig?.includes(path) };

		if (schema.type === 'boolean') return [path, { ...item, type: 'boolean' }];
		if (schema.type === 'number' || schema.type === 'integer') return [path, { ...item, type: 'number' }];
		if (schema.enum != null) return [path, { ...item, type: 'enum', enum: schema.enum }];
		return [path, { ...item, type: 'string', multiline: isJson(schema) }];
	})) as Form;
}

const valueAt = (config: Config, path: string): unknown => path.split('.').reduce<unknown>((parent, key) => isObject(parent) ? parent[key] : undefined, config);

/** The value of a field as it is typed */
export function valuesOf(plugin: Plugin): Config {
	return Object.fromEntries(fieldsOf(plugin).map(({ path, schema }) => {
		const value = valueAt(plugin.config, path) ?? schema.default;
		if (schema.secret) return [path, (value as { env?: string; } | undefined)?.env ?? ''];
		return [path, isJson(schema) ? JSON.stringify(value ?? null, null, 2) : value ?? null];
	}));
}

/** What to store: only what differs from the defaults, so that a later version can change them */
export function configOf(plugin: Plugin, values: Config): { config: Config; error: string | null; } {
	const config: Config = {};

	for (const { path, schema, label } of fieldsOf(plugin)) {
		let value = values[path];
		if (value == null || (value === '' && schema.default == null)) continue;

		if (schema.secret) {
			value = { env: value };
		} else if (isJson(schema)) {
			try {
				value = JSON.parse(value);
			} catch (err) {
				return { config, error: `${label ?? path}: ${(err as Error).message}` };
			}
		}
		if (JSON.stringify(value) === JSON.stringify(schema.default)) continue;

		const keys = path.split('.');
		const last = keys.pop()!;
		const parent = keys.reduce((object, key) => object[key] ??= {}, config);
		parent[last] = value;
	}

	return { config, error: null };
}
