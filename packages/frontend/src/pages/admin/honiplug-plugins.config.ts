/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 宣言（manifest の config）から設定の欄を決める所と、欄の値から送る値を作る所。描くのは honiplug-plugins.settings.vue
// 宣言は外から来る物なので、知らない形でも例外にせず、その項目を JSON の欄にする

import { deepEqual } from '../../utility/deep-equal.js';

/** admin/plugins/list の requirements の 1 件。env は秘密の項目だけ */
export type Requirement = Readonly<{ path: string; required: boolean; isSet: boolean; env: string | null; }>;

type FieldBase = Readonly<{ path: string; keys: readonly string[]; required: boolean; }>;

/** JSON の欄の中（配列の項目など）に在る秘密の項目。値の代わりに、環境変数の名前を書く */
export type SecretsInside = Readonly<{
	names: readonly string[];
	/** 値がプラグインのコードに渡る項目が在る */
	readable: boolean;
	/** 保存してある項目の 1 件ずつ */
	items: readonly Requirement[];
}>;

export type LeafField = FieldBase & (
	| Readonly<{ kind: 'boolean' | 'text' | 'lines'; fallback: unknown; }>
	| Readonly<{ kind: 'json'; fallback: unknown; secrets?: SecretsInside; }>
	| Readonly<{ kind: 'number'; fallback: unknown; integer: boolean; min: number | undefined; max: number | undefined; }>
	| Readonly<{ kind: 'select'; fallback: unknown; options: readonly (string | number)[]; }>
);

export type ConfigField =
	| LeafField
	| FieldBase & Readonly<{ kind: 'group'; fields: readonly ConfigField[]; }>
	| FieldBase & Readonly<{ kind: 'secret'; env: string | null; isSet: boolean; readable: boolean; }>;

/** 欄に入っている値。useForm が JSON で写すので、undefined は使わない */
export type EditorValue = boolean | string | number | null;
export type EditorValues = Record<string, EditorValue>;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** 宣言の config の欄。設定の無い宣言は空 */
export function configFieldsOf(schema: unknown, requirements: readonly Requirement[] | null | undefined): ConfigField[] {
	return fieldsOf(schema, [], Array.isArray(requirements) ? requirements : []);
}

function fieldsOf(schema: unknown, parents: readonly string[], requirements: readonly Requirement[]): ConfigField[] {
	if (!isRecord(schema) || !isRecord(schema.properties)) return [];
	const required: unknown[] = Array.isArray(schema.required) ? schema.required : [];
	return Object.entries(schema.properties).map(([key, field]) => fieldOf(field, [...parents, key], required.includes(key), requirements));
}

function secretsBelow(schema: unknown, name: string): { name: string; readable: boolean; }[] {
	if (!isRecord(schema)) return [];
	if (schema.secret === true) return name === '' ? [] : [{ name, readable: schema.readable === true }];
	if (schema.items !== undefined) return secretsBelow(schema.items, name);
	return Object.entries(isRecord(schema.properties) ? schema.properties : {}).flatMap(([key, field]) => secretsBelow(field, name === '' ? key : `${name}.${key}`));
}

function secretsInside(schema: unknown, path: string, requirements: readonly Requirement[]): { secrets?: SecretsInside; } {
	const found = secretsBelow(schema, '');
	if (found.length === 0) return {};
	return {
		secrets: {
			names: found.map(x => x.name),
			readable: found.some(x => x.readable),
			items: requirements.filter(x => x.path.startsWith(`${path}.`) && found.some(secret => x.path.endsWith(`.${secret.name}`))),
		},
	};
}

function fieldOf(schema: unknown, keys: readonly string[], required: boolean, requirements: readonly Requirement[]): ConfigField {
	const path = keys.join('.');
	const requirement = requirements.find(x => x.path === path);
	const base = { path, keys, required: required || requirement?.required === true };
	const node = isRecord(schema) ? schema : {};
	const fallback = node.default;
	const json = { ...base, kind: 'json', fallback, ...secretsInside(node, path, requirements) } as const;
	if (node.nullable === true || node.anyOf !== undefined) return json;

	switch (node.type) {
		case 'object': {
			if (node.secret === true) {
				const declared = isRecord(fallback) && typeof fallback.env === 'string' ? fallback.env : null;
				// requirements に在れば、その env のまま（null は、そのプラグイン用の変数を指していない）
				return { ...base, kind: 'secret', env: requirement === undefined ? declared : requirement.env, isSet: requirement?.isSet === true, readable: node.readable === true };
			}
			const fields = fieldsOf(node, keys, requirements);
			return fields.length > 0 ? { ...base, kind: 'group', fields } : json;
		}
		case 'boolean': return { ...base, kind: 'boolean', fallback };
		case 'string':
		case 'integer':
		case 'number': {
			if (Array.isArray(node.enum) && node.enum.length > 0) {
				const wanted = node.type === 'string' ? 'string' : 'number';
				const options = node.enum.filter((x): x is string | number => typeof x === wanted);
				return options.length === node.enum.length ? { ...base, kind: 'select', fallback, options } : json;
			}
			if (node.type === 'string') return { ...base, kind: 'text', fallback };
			return { ...base, kind: 'number', fallback, integer: node.type === 'integer', min: typeof node.minimum === 'number' ? node.minimum : undefined, max: typeof node.maximum === 'number' ? node.maximum : undefined };
		}
		case 'array': {
			const items = node.items;
			return isRecord(items) && items.type === 'string' && items.nullable !== true && items.anyOf === undefined ? { ...base, kind: 'lines', fallback } : json;
		}
		default: return json;
	}
}

/** 入力のある欄（組の中も）。秘密の項目は入らない */
export function leafFieldsOf(fields: readonly ConfigField[]): LeafField[] {
	return fields.flatMap(field => field.kind === 'group' ? leafFieldsOf(field.fields) : field.kind === 'secret' ? [] : [field]);
}

const valueAt = (stored: unknown, keys: readonly string[]): unknown => keys.reduce<unknown>((value, key) => isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined, stored);

/** 保存してある値（無ければ undefined で、既定値）を、欄の値にする */
function editorValueOf(field: LeafField, stored: unknown): EditorValue {
	const value = stored === undefined ? field.fallback : stored;
	switch (field.kind) {
		case 'boolean': return value === true;
		case 'text': return typeof value === 'string' ? value : '';
		case 'number': return typeof value === 'number' ? value : null;
		case 'select': return field.options.find(x => x === value) ?? null;
		case 'lines': return Array.isArray(value) ? value.filter(x => typeof x === 'string').join('\n') : '';
		case 'json': return value === undefined ? '' : JSON.stringify(value, null, '\t');
	}
}

export function editorValuesOf(fields: readonly ConfigField[], stored: unknown): EditorValues {
	return Object.fromEntries(leafFieldsOf(fields).map(field => [field.path, editorValueOf(field, valueAt(stored, field.keys))]));
}

/** 欄の値を、送る値にする。undefined は「管理人の値は無い」。壊れた JSON は例外（保存の前に problemOf で止める） */
function sentValueOf(field: LeafField, value: EditorValue): unknown {
	switch (field.kind) {
		case 'lines': return String(value).split('\n').map(x => x.trim()).filter(x => x !== '');
		case 'json': return String(value).trim() === '' ? undefined : JSON.parse(String(value));
		case 'number':
		case 'select': return value ?? undefined;
		default: return value;
	}
}

/** 画面でも分かる、欄の値の誤り。ほかの決まりは、サーバーが見る */
export type FieldProblem = Readonly<{ kind: 'json' | 'integer'; }> | Readonly<{ kind: 'min' | 'max'; limit: number; }>;

export function problemOf(field: LeafField, value: EditorValue): FieldProblem | null {
	if (field.kind === 'json') {
		try {
			sentValueOf(field, value);
			return null;
		} catch {
			return { kind: 'json' };
		}
	}
	// 空の数の欄は、鍵を消すので、誤りではない
	if (field.kind !== 'number' || typeof value !== 'number') return null;
	if (field.integer && !Number.isInteger(value)) return { kind: 'integer' };
	if (field.min !== undefined && value < field.min) return { kind: 'min', limit: field.min };
	if (field.max !== undefined && value > field.max) return { kind: 'max', limit: field.max };
	return null;
}

/** 誤りのある欄の道筋（在る間は、保存できない） */
export function brokenPathsOf(fields: readonly ConfigField[], values: EditorValues): string[] {
	return leafFieldsOf(fields).filter(field => problemOf(field, values[field.path]) != null).map(field => field.path);
}

/** 欄の値が、既定値と違うか */
function differsFromDefault(field: LeafField, value: EditorValue): boolean {
	if (field.kind !== 'json') return value !== editorValueOf(field, undefined);
	return brokenPathsOf([field], { [field.path]: value }).length > 0 || !deepEqual(sentValueOf(field, value) as never, field.fallback as never);
}

export const defaultValueOf = (field: LeafField): EditorValue => editorValueOf(field, undefined);

/** 「既定値に戻す」を出すか。必須で、既定値が空の欄は、戻すと足りなくなるだけなので、出さない */
export function offersReset(field: LeafField, value: EditorValue): boolean {
	const initial = defaultValueOf(field);
	return differsFromDefault(field, value) && !(field.required && (initial === '' || initial === null));
}

/**
 * update に送る config（管理人の値の丸ごと置き換え）。
 * 変えていない欄は、保存してある値だけを残す（既定値は足さない）。変えた欄が既定値と同じなら、鍵を消す。宣言に無い古い値は落とす
 */
export function configToSend(fields: readonly ConfigField[], stored: unknown, saved: EditorValues, current: EditorValues): Record<string, unknown> {
	const entries: [string, unknown][] = [];
	for (const field of fields) {
		const key = field.keys[field.keys.length - 1];
		const kept = valueAt(stored, [key]);
		if (field.kind === 'group') {
			const inner = configToSend(field.fields, kept, saved, current);
			if (Object.keys(inner).length > 0) entries.push([key, inner]);
		} else if (field.kind !== 'secret' && saved[field.path] !== current[field.path]) {
			const next = sentValueOf(field, current[field.path]);
			if (next !== undefined && !deepEqual(next as never, field.fallback as never)) entries.push([key, next]);
		} else if (kept !== undefined) {
			entries.push([key, kept]);
		}
	}
	return Object.fromEntries(entries);
}
