/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The `config` of a manifest: field definitions and defaults, with the admin's values layered on top.
// Secret fields (`"secret": true`), also in the items of lists, only ever hold a reference to an environment
// variable. The code of a plugin is given the value of one only where the manifest also says `"readable": true`.

import { digestOf } from '../misc/digest.js';
import { canonicalJson, isObject, valueAt } from '../misc/json.js';
import { inputProblem, unstorableProblem } from '../misc/measure.js';
import { isPlainHttpUrl, type PluginManifest } from './manifest.js';
import { validationErrors, validatorsOf } from './validators.js';
import { hasUndeclared, mapSecrets, pickDeclared, secretFields, type ValueSchema } from './value-schema.js';

type Schema = ValueSchema;

export type ResolvedConfig =
	| {
		ok: true;
		value: Record<string, unknown>;
		/** `value` with the values of the `readable` secrets in place of their references, for the plugin's code */
		forPlugin: () => Record<string, unknown>;
		isSet: (path: string) => boolean;
		secret: (path: string) => string | null;
		missing: string[];
	}
	| { ok: false; error: string };

function merge(base: unknown, over: unknown): unknown {
	if (over === undefined) return base;
	if (!isObject(base) || !isObject(over)) return over;
	const merged: Record<string, unknown> = { ...base };
	for (const [key, value] of Object.entries(over)) merged[key] = merge(base[key], value);
	return merged;
}

function defaultsOf(schema: Schema): unknown {
	if (!schema.properties) return schema.default === undefined ? undefined : structuredClone(schema.default);
	const entries = Object.entries(schema.properties)
		.map(([key, field]) => [key, defaultsOf(field)] as const)
		.filter(([, value]) => value !== undefined);
	return Object.fromEntries(entries);
}

const schemaOf = (manifest: PluginManifest): Schema => (manifest.config ?? { type: 'object', properties: {} }) as Schema;

// NOTE: a reference may only name variables reserved for this plugin, so that no other secret of the server can
// be sent to the plugin's upstream. The double underscore ends the id, so plugin `a` cannot name one of `a-b`
const variablePrefix = (manifest: PluginManifest): string => `HONIPLUG_PLUGIN_${manifest.id.toUpperCase().replaceAll('-', '_')}__`;

/** The variable a secret field names, or null when the value is not a reference to one of this plugin's */
const variableOf = (manifest: PluginManifest, reference: unknown): string | null =>
	isObject(reference) && typeof reference.env === 'string' && Object.keys(reference).length === 1 && reference.env.startsWith(variablePrefix(manifest))
		? reference.env
		: null;

const hasValue = (value: unknown): boolean => value !== undefined && value !== null && value !== '';

export type Requirement = { path: string; required: boolean; isSet: boolean; env: string | null };

/**
 * The admin's values without what is typed where a secret field is: an earlier version of a manifest may have had
 * a plain value there. It becomes `{"env": ""}`, which is refused until the admin names a variable.
 */
export function withoutSecretValues(manifest: PluginManifest, adminValue: Record<string, unknown>): Record<string, unknown> {
	return mapSecrets(schemaOf(manifest), adminValue, value => {
		if (value === null || value === '') return undefined;
		return isObject(value) && typeof value.env === 'string' && Object.keys(value).length === 1 ? value : { env: '' };
	}) as Record<string, unknown>;
}

/**
 * What an admin has to fill in: the fields of `requires` and every secret, in the order the config declares
 * them; of the secrets in lists, those that the items name. Nothing is compiled or validated, so this also
 * answers for a plugin nobody has approved. Of a secret it says which variable is read and whether that has a
 * value, never the value.
 */
export function requirementsOf(manifest: PluginManifest, adminValue: unknown, env: NodeJS.ProcessEnv = process.env): Requirement[] {
	const value = effectiveConfig(manifest, adminValue);
	const required = new Set(manifest.requires ?? []);

	const secretAt = (path: string, reference: unknown): Requirement => {
		const variable = variableOf(manifest, reference);
		return { path, required: required.has(path), isSet: hasValue(variable == null ? null : env[variable]), env: variable };
	};

	const walk = (schema: Schema, prefix: string): Requirement[] => Object.entries(schema.properties ?? {}).flatMap(([key, field]) => {
		const path = `${prefix}${key}`;
		if (field.secret) return [secretAt(path, valueAt(value, path))];

		const own = required.has(path) ? [{ path, required: true, isSet: hasValue(valueAt(value, path)), env: null }] : [];
		const inItems: Requirement[] = [];
		if (field.items) mapSecrets(field, valueAt(value, path), (reference, at) => inItems.push(secretAt(at, reference)), path);
		return [...own, ...walk(field, `${path}.`), ...inItems];
	});

	return walk(schemaOf(manifest), '');
}

/** The mark of the stored admin values: a save that carries another one was made over something else */
export const configDigestOf = (adminValue: unknown): string => digestOf(adminValue ?? {});

/** The names of the admin values that differ between two stored configs, in the order declared. Never values */
export function changedConfigPaths(manifest: PluginManifest, before: unknown, after: unknown): string[] {
	const walk = (schema: Schema | undefined, from: unknown, to: unknown, prefix: string): string[] => {
		const sides = [from, to].map(side => isObject(side) ? side : {});
		const keys = new Set([schema?.properties ?? {}, ...sides].flatMap(Object.keys));

		return [...keys].flatMap(key => {
			const field = schema?.properties && Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;
			const [old, next] = sides.map(side => Object.hasOwn(side, key) ? side[key] : undefined);

			// A group is compared field by field
			if (field?.properties && [old, next].every(side => side === undefined || isObject(side))) return walk(field, old, next, `${prefix}${key}.`);
			return canonicalJson(old) === canonicalJson(next) ? [] : [`${prefix}${key}`];
		});
	};

	return walk(schemaOf(manifest), before, after, '');
}

/**
 * The manifest's defaults with the admin's values on top, declared fields only. Nothing is validated. Values
 * over the input budget (stored before there was one) are not read.
 */
export function effectiveConfig(manifest: PluginManifest, adminValue: unknown): Record<string, unknown> {
	const schema = schemaOf(manifest);
	const stored = inputProblem(adminValue) == null ? adminValue : null;
	return pickDeclared(schema, merge(defaultsOf(schema), stored ?? {})) as Record<string, unknown> ?? {};
}

/** Why the values an admin typed cannot be stored for the plugin, or null */
export function configProblem(manifest: PluginManifest, adminValue: Record<string, unknown>): string | null {
	const problem = inputProblem(adminValue) ?? unstorableProblem(adminValue);
	if (problem != null) return problem;
	if (hasUndeclared(schemaOf(manifest), adminValue)) return 'the manifest does not declare some of these values';
	const resolved = resolvePluginConfig(manifest, adminValue);
	return resolved.ok ? null : resolved.error;
}

export function resolvePluginConfig(manifest: PluginManifest, adminValue: unknown, env: NodeJS.ProcessEnv = process.env): ResolvedConfig {
	const schema = schemaOf(manifest);
	const tooMuch = inputProblem(adminValue);
	if (tooMuch != null) return { ok: false, error: `invalid config: ${tooMuch}` };

	// What was stored for an earlier version of the manifest is left out, not handed to the plugin
	const value = effectiveConfig(manifest, adminValue);

	const built = validatorsOf(manifest);
	if (!built.ok) return { ok: false, error: `invalid config definition: ${built.error}` };

	const validate = built.validators.config;
	if (!validate(value)) return { ok: false, error: `invalid config: ${validationErrors(validate)}` };

	const secrets = new Set(secretFields(schema).map(field => field.path));
	const notReferences: string[] = [];
	mapSecrets(schema, value, (reference, path) => {
		if (variableOf(manifest, reference) == null) notReferences.push(path);
		return reference;
	});
	if (notReferences.length > 0) return { ok: false, error: `invalid config: ${notReferences[0]} must be {"env": "${variablePrefix(manifest)}..."}` };

	for (const { name, baseUrlConfig } of manifest.upstreams ?? []) {
		const url = baseUrlConfig == null ? undefined : valueAt(value, baseUrlConfig);
		if (typeof url === 'string' && url !== '' && !isPlainHttpUrl(url)) return { ok: false, error: `invalid config: the URL of upstream "${name}" is not a plain http(s) URL` };
	}

	const secret = (path: string): string | null => {
		if (!secrets.has(path)) return null;
		const reference = valueAt(value, path) as { env: string } | undefined;
		return (reference && env[reference.env]) || null;
	};
	const isSet = (path: string): boolean => hasValue(secrets.has(path) ? secret(path) : valueAt(value, path));

	const forPlugin = (): Record<string, unknown> => mapSecrets(schema, value, (reference, _, field) => {
		if (field.readable !== true) return reference;
		return env[variableOf(manifest, reference)!] || undefined;
	}) as Record<string, unknown>;

	return { ok: true, value, forPlugin, isSet, secret, missing: (manifest.requires ?? []).filter(path => !isSet(path)) };
}
