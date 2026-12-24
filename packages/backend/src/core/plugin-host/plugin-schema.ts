/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What a manifest may say about values (`params`, `config`, `userSettings`): a closed subset of JSON Schema.
// It is closed for two reasons. Checking a value takes time linear in its size (no regular expressions of
// the plugin, which can take exponential time, no `$ref`, no conditionals), and what is declared is exactly
// what can be picked out of a value, so that nothing undeclared reaches the plugin.

export type ValueSchema = {
	type?: 'object' | 'array' | 'string' | 'integer' | 'number' | 'boolean';
	anyOf?: ValueSchema[];
	properties?: Record<string, ValueSchema>;
	required?: string[];
	additionalProperties?: false;
	items?: ValueSchema;
	enum?: unknown[];
	format?: 'misskey:id';
	default?: unknown;
	nullable?: boolean;
	/** A config field that only ever holds a reference to an environment variable */
	secret?: boolean;
	minLength?: number;
	maxLength?: number;
	minItems?: number;
	maxItems?: number;
	minimum?: number;
	maximum?: number;
};

export type SchemaKind = 'params' | 'config' | 'userSettings';

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isScalar = (value: unknown): boolean => value === null || ['string', 'number', 'boolean'].includes(typeof value);

//#region Size of a manifest

const MAX_DEPTH = 24;
const MAX_NODES = 20_000;
/** Keys of one object, items of one array */
const MAX_ENTRIES = 256;
const MAX_STRING_LENGTH = 4096;
/** Names that would reach the prototype of an object built from the manifest */
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Bounds depth and counts before anything else reads a manifest. Iterative: the input may be very deep */
export function sizeProblem(manifest: unknown): string | null {
	const pending: [unknown, number][] = [[manifest, 0]];
	let nodes = 0;
	while (pending.length > 0) {
		const [value, depth] = pending.pop()!;
		if (++nodes > MAX_NODES) return `more than ${MAX_NODES} values`;
		if (depth > MAX_DEPTH) return `nested deeper than ${MAX_DEPTH}`;
		if (typeof value === 'string' && value.length > MAX_STRING_LENGTH) return `a string longer than ${MAX_STRING_LENGTH}`;
		if (typeof value !== 'object' || value === null) continue;
		const entries = Object.entries(value);
		if (entries.length > MAX_ENTRIES) return `more than ${MAX_ENTRIES} entries in one place`;
		for (const [key, item] of entries) {
			if (FORBIDDEN_KEYS.has(key) || key.length > 128) return `the key "${key.slice(0, 32)}" is not allowed`;
			pending.push([item, depth + 1]);
		}
	}
	return null;
}

//#endregion

//#region Shape of a schema

const KEYWORDS: Record<NonNullable<ValueSchema['type']>, string[]> = {
	object: ['properties', 'required', 'additionalProperties', 'secret'],
	array: ['items', 'minItems', 'maxItems'],
	string: ['enum', 'minLength', 'maxLength', 'format'],
	integer: ['enum', 'minimum', 'maximum'],
	number: ['enum', 'minimum', 'maximum'],
	boolean: ['enum'],
};
const COMMON_KEYWORDS = ['type', 'default', 'nullable'];
const COUNTS = ['minLength', 'maxLength', 'minItems', 'maxItems'];
const MAX_BRANCHES = 4;

type Place = {
	kind: SchemaKind;
	/** Inside the items of an array: a default there would be copied once per item of a request */
	inItems: boolean;
	/** Reached from the root through `properties` only, where a secret field may be */
	named: boolean;
};

function nodeProblem(schema: unknown, place: Place): string | null {
	if (!isObject(schema)) return 'a schema must be an object';
	if (schema.anyOf !== undefined) return anyOfProblem(schema, place);
	const type = schema.type as NonNullable<ValueSchema['type']>;
	if (!Object.hasOwn(KEYWORDS, type)) return 'every schema needs one `type` (or `anyOf`)';
	const unknown = Object.keys(schema).find(key => !COMMON_KEYWORDS.includes(key) && !KEYWORDS[type].includes(key));
	if (unknown !== undefined) return `the keyword "${unknown}" is not supported for type ${type}`;
	if (schema.nullable !== undefined && typeof schema.nullable !== 'boolean') return '`nullable` must be a boolean';
	if (schema.default !== undefined && place.inItems) return 'no `default` inside the items of an array';
	if (schema.enum !== undefined && !(Array.isArray(schema.enum) && schema.enum.length > 0 && schema.enum.every(isScalar))) return '`enum` must be a list of scalars';
	if (COUNTS.some(key => schema[key] !== undefined && !(Number.isSafeInteger(schema[key]) && (schema[key] as number) >= 0))) return 'lengths and counts must be non-negative integers';
	if (['minimum', 'maximum'].some(key => schema[key] !== undefined && !Number.isFinite(schema[key]))) return '`minimum` and `maximum` must be numbers';
	if (schema.format !== undefined) {
		if (schema.format !== 'misskey:id' || place.kind !== 'params') return 'the only `format` is "misskey:id", in params';
		// NOTE: an id in a param lets the plugin name that user, so the caller has to choose it, not the manifest
		if (schema.default !== undefined || schema.enum !== undefined) return 'a user id param cannot have a `default` or an `enum`';
	}
	if (type === 'array') return nodeProblem(schema.items, { ...place, inItems: true, named: false });
	if (type !== 'object') return null;
	if (schema.secret !== undefined) {
		if (schema.secret !== true || place.kind !== 'config' || !place.named) return '`secret` is only for config fields reached through `properties`';
		return ['properties', 'required', 'additionalProperties'].some(key => schema[key] !== undefined) ? 'a secret field has no properties' : null;
	}
	if (schema.additionalProperties !== undefined && (schema.additionalProperties !== false || place.kind === 'params')) return '`additionalProperties` can only be false, and not in params: undeclared values are dropped';
	const properties = schema.properties ?? {};
	if (!isObject(properties)) return '`properties` must be an object';
	if (schema.required !== undefined && !(Array.isArray(schema.required) && schema.required.every(key => typeof key === 'string' && Object.hasOwn(properties, key)))) return '`required` must name declared properties';
	for (const [key, field] of Object.entries(properties)) {
		const problem = nodeProblem(field, place);
		if (problem != null) return `${key}: ${problem}`;
	}
	return null;
}

/** `anyOf` chooses between scalars and lists of scalars only, so that picking declared values stays unambiguous */
function anyOfProblem(schema: Record<string, unknown>, place: Place): string | null {
	if (Object.keys(schema).some(key => key !== 'anyOf' && key !== 'default')) return '`anyOf` stands alone (with `default`)';
	if (schema.default !== undefined && place.inItems) return 'no `default` inside the items of an array';
	const branches = schema.anyOf;
	if (!Array.isArray(branches) || branches.length === 0 || branches.length > MAX_BRANCHES) return `\`anyOf\` takes 1 to ${MAX_BRANCHES} schemas`;
	const simple = (branch: unknown): boolean => isObject(branch) && ['string', 'integer', 'number', 'boolean'].includes(branch.type as string)
		&& branch.format === undefined && branch.default === undefined && nodeProblem(branch, place) == null;
	return branches.every(branch => simple(branch) || (isObject(branch) && branch.type === 'array' && simple(branch.items) && Object.keys(branch).every(key => ['type', 'items', 'minItems', 'maxItems'].includes(key))))
		? null : '`anyOf` can only choose between scalars and lists of scalars';
}

/** Why a schema of a manifest is outside the supported subset, or null. Takes time linear in its size */
export function schemaProblem(schema: unknown, kind: SchemaKind): string | null {
	if (!isObject(schema) || schema.type !== 'object' || schema.nullable !== undefined || schema.secret !== undefined) return 'must be an object schema';
	if (kind === 'params' && isObject(schema.properties) && Object.hasOwn(schema.properties, 'i')) return 'a param cannot be named "i": that is the field of the login token';
	return nodeProblem(schema, { kind, inItems: false, named: true });
}

//#endregion

/** The part of `value` that `schema` declares. Everything else is left out, at every depth */
export function pickDeclared(schema: ValueSchema, value: unknown): unknown {
	if (value === null || value === undefined) return value;
	if (schema.secret) return isObject(value) ? { env: value.env } : value;
	if (schema.anyOf != null) return Array.isArray(value) ? value.filter(isScalar) : isScalar(value) ? value : undefined;
	if (schema.type === 'array') return Array.isArray(value) && schema.items != null ? value.map(item => pickDeclared(schema.items!, item)) : undefined;
	if (schema.type === 'object') {
		if (!isObject(value)) return undefined;
		return Object.fromEntries(Object.entries(schema.properties ?? {})
			.filter(([key]) => Object.hasOwn(value, key))
			.map(([key, field]) => [key, pickDeclared(field, value[key])]));
	}
	return isScalar(value) ? value : undefined;
}

/** JSON with sorted keys, so that the order of keys does not matter */
export const canonicalJson = (value: unknown): string => JSON.stringify(value, (_, item) =>
	isObject(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : 1)) : item);

/** Whether `value` holds something (or something of a kind) that `schema` does not declare */
export const hasUndeclared = (schema: ValueSchema, value: unknown): boolean => canonicalJson(pickDeclared(schema, value)) !== canonicalJson(value);
