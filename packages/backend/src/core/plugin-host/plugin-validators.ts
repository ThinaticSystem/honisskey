/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The compiled checks of a manifest's schemas. Compiling takes far longer than checking, so each manifest is
// compiled once: when it is approved, when the server starts, or when a process first learns of an approval.
// Never for every request or save. The declaration budget bounds how long one compilation takes.

import _Ajv, { type ValidateFunction } from 'ajv';
import type { PluginManifest } from './plugin-registry.js';
import type { ValueSchema } from './plugin-schema.js';

const Ajv = _Ajv.default;

export type PluginValidators = {
	/** Of each endpoint's `params`, with the options of the API's own validator */
	params: ReadonlyMap<string, ValidateFunction>;
	config: ValidateFunction;
	/** null: the manifest declares none */
	userSettings: ValidateFunction | null;
	/** Of each property of `userSettings` */
	userSettingFields: ReadonlyMap<string, ValidateFunction>;
};

export type BuiltValidators = { ok: true; validators: PluginValidators } | { ok: false; error: string };

// NOTE: a manifest's schemas cannot have an `$id` (see `plugin-schema.ts`), so two plugins cannot meet in these
const paramsAjv = new Ajv({ useDefaults: true });
paramsAjv.addFormat('misskey:id', /^[a-zA-Z0-9]+$/);
const valuesAjv = new Ajv({ strict: false });

export const validationErrors = (validate: ValidateFunction): string => valuesAjv.errorsText(validate.errors);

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
		const userSettings = manifest.userSettings == null ? null : compile(valuesAjv, manifest.userSettings);
		const fields = Object.entries((manifest.userSettings as ValueSchema | undefined)?.properties ?? {});
		const userSettingFields = new Map(fields.map(([key, field]) => [key, compile(valuesAjv, field)] as const));
		for (const [key, field] of fields) {
			if (field.default !== undefined && !userSettingFields.get(key)!(structuredClone(field.default))) {
				return { ok: false, error: `userSettings "${key}": default does not match its schema` };
			}
		}
		return { ok: true, validators: { params, config, userSettings, userSettingFields } };
	} catch (err) {
		return { ok: false, error: `${where}: ${err instanceof Error ? err.message : String(err)}` };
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
