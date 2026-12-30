/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The compiled checks of a manifest's schemas. Compiling takes far longer than checking, so each manifest is
// compiled once: when it is approved, when the server starts, or when a process first learns of an approval.
// Never for every request or save. The declaration budget bounds how long one compilation takes.

import _Ajv, { type ValidateFunction } from 'ajv';
import { messageOf } from '../misc/error.js';
import type { PluginManifest } from './manifest.js';
import type { ValueSchema } from './value-schema.js';

const Ajv = _Ajv.default;

export type PluginValidators = {
	/** Of each endpoint's `params`, with the options of the API's own validator */
	params: ReadonlyMap<string, ValidateFunction>;
	config: ValidateFunction;
	/** Whether a whole value of `userSettings` fits */
	userSettings: (value: Record<string, unknown>) => boolean;
	/** Whether one stored property of `userSettings` still fits */
	userSettingField: (key: string, value: unknown) => boolean;
};

export type BuiltValidators = { ok: true; validators: PluginValidators } | { ok: false; error: string };

// NOTE: a manifest's schemas cannot have an `$id` (see `manifest/value-schema.ts`), so two plugins cannot meet in these
const paramsAjv = new Ajv({ useDefaults: true });
paramsAjv.addFormat('misskey:id', /^[a-zA-Z0-9]+$/);
const valuesAjv = new Ajv({ strict: false });

export const validationErrors = (validate: ValidateFunction): string => valuesAjv.errorsText(validate.errors);

/**
 * The first compilation of each instance also compiles the schema of schemas, which takes longer than most
 * manifests. Done when the server starts, so that the first approval does not wait for it.
 */
export function prepareValidators(): void {
	paramsAjv.compile({ type: 'object' });
	valuesAjv.compile({ type: 'object' });
}

const built = new WeakMap<PluginManifest, BuiltValidators>();

function build(manifest: PluginManifest): BuiltValidators {
	let where = '';
	const compile = (ajv: InstanceType<typeof Ajv>, schema: unknown) => ajv.compile(structuredClone(schema) as Record<string, unknown>);

	try {
		const params = new Map(Object.entries(manifest.endpoints ?? {}).map(([name, endpoint]) => {
			where = `endpoint "${name}": invalid params`;
			return [name, compile(paramsAjv, endpoint.params)] as const;
		}));

		where = 'config: invalid schema';
		const config = compile(valuesAjv, manifest.config ?? { type: 'object', properties: {} });

		where = 'userSettings: invalid schema';
		// One compilation, without the root's `required`, serves a whole value and one property at a time
		const { required = [], ...settings } = (manifest.userSettings ?? { type: 'object', properties: {} }) as ValueSchema;
		const settingsFit = compile(valuesAjv, settings);
		const userSettings = (value: Record<string, unknown>) => settingsFit(value) && required.every(key => Object.hasOwn(value, key));
		const userSettingField = (key: string, value: unknown) => settingsFit({ [key]: value });

		for (const [key, field] of Object.entries(settings.properties ?? {})) {
			if (field.default !== undefined && !userSettingField(key, structuredClone(field.default))) {
				return { ok: false, error: `userSettings "${key}": default does not match its schema` };
			}
		}

		return { ok: true, validators: { params, config, userSettings, userSettingField } };
	} catch (err) {
		return { ok: false, error: `${where}: ${messageOf(err)}` };
	}
}

export function validatorsOf(manifest: PluginManifest): BuiltValidators {
	let result = built.get(manifest);
	if (result == null) {
		result = build(manifest);
		built.set(manifest, result);
	}
	return result;
}
