/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The `config` of a manifest: field definitions and defaults, with the admin's values layered on top.
// Secret fields (`"secret": true`) only ever hold a reference to an environment variable.

import _Ajv from 'ajv';
import { hasUndeclared, isObject, pickDeclared, type ValueSchema } from './plugin-schema.js';
import { isPlainHttpUrl, type PluginManifest } from './plugin-registry.js';

const Ajv = _Ajv.default;

type Schema = ValueSchema;

export type ResolvedConfig =
	| {
		ok: true;
		value: Record<string, unknown>;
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

function secretPaths(schema: Schema, prefix = ''): string[] {
	return Object.entries(schema.properties ?? {}).flatMap(([key, field]) =>
		field.secret ? [`${prefix}${key}`] : secretPaths(field, `${prefix}${key}.`));
}

const valueAt = (object: unknown, path: string): unknown =>
	path.split('.').reduce<unknown>((value, key) => isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined, object);

const schemaOf = (manifest: PluginManifest): Schema => (manifest.config ?? { type: 'object', properties: {} }) as Schema;

/** The manifest's defaults with the admin's values on top, declared fields only. Nothing is validated */
export function effectiveConfig(manifest: PluginManifest, adminValue: unknown): Record<string, unknown> {
	const schema = schemaOf(manifest);
	return pickDeclared(schema, merge(defaultsOf(schema), adminValue ?? {})) as Record<string, unknown> ?? {};
}

/** Whether an admin's value holds anything the manifest does not declare */
export const undeclaredConfig = (manifest: PluginManifest, adminValue: unknown): boolean => hasUndeclared(schemaOf(manifest), adminValue);

const ajv = new Ajv({ strict: false });
// PERF: compiling a schema costs milliseconds and this runs for every plugin request
const validators = new WeakMap<Schema, ReturnType<typeof ajv.compile>>();

function validatorOf(schema: Schema) {
	let validate = validators.get(schema);
	if (validate == null) {
		// NOTE: two manifests may use the same `$id`, so nothing is kept in the shared instance
		validate = new Ajv({ strict: false }).compile(schema as Record<string, unknown>);
		validators.set(schema, validate);
	}
	return validate;
}

export function resolvePluginConfig(manifest: PluginManifest, adminValue: unknown, env: NodeJS.ProcessEnv = process.env): ResolvedConfig {
	const schema = schemaOf(manifest);
	// What was stored for an earlier version of the manifest is left out, not handed to the plugin
	const value = effectiveConfig(manifest, adminValue);
	try {
		const validate = validatorOf(schema);
		if (!validate(value)) return { ok: false, error: `invalid config: ${ajv.errorsText(validate.errors)}` };
	} catch (err) {
		return { ok: false, error: `invalid config definition: ${err instanceof Error ? err.message : String(err)}` };
	}

	// NOTE: a reference may only name variables reserved for this plugin, so that no other secret of the
	// server can be sent to the plugin's upstream
	// The double underscore ends the id, so plugin `a` cannot name a variable of plugin `a-b`
	const reserved = `PLUGIN_${manifest.id.toUpperCase().replaceAll('-', '_')}__`;
	const secrets = new Set(secretPaths(schema));
	for (const path of secrets) {
		const reference = valueAt(value, path);
		if (reference === undefined) continue;
		if (!isObject(reference) || typeof reference.env !== 'string' || Object.keys(reference).length !== 1 || !reference.env.startsWith(reserved)) {
			return { ok: false, error: `invalid config: ${path} must be {"env": "${reserved}..."}` };
		}
	}

	for (const { name, baseUrlConfig } of manifest.upstreams ?? []) {
		const url = baseUrlConfig == null ? undefined : valueAt(value, baseUrlConfig);
		if (typeof url === 'string' && url !== '' && !isPlainHttpUrl(url)) return { ok: false, error: `invalid config: the URL of upstream "${name}" is not a plain http(s) URL` };
	}

	const secret = (path: string): string | null => {
		if (!secrets.has(path)) return null;
		const reference = valueAt(value, path) as { env: string } | undefined;
		return (reference && env[reference.env]) || null;
	};
	const isSet = (path: string): boolean => {
		const found = secrets.has(path) ? secret(path) : valueAt(value, path);
		return found !== undefined && found !== null && found !== '';
	};

	return { ok: true, value, isSet, secret, missing: (manifest.requires ?? []).filter(path => !isSet(path)) };
}
