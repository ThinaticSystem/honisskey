/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import _Ajv from 'ajv';
import type { Packed } from '@/misc/json-schema.js';
import type { DataValidationCxt } from 'ajv/dist/types/index.js';

const Ajv = _Ajv.default;

export type HoniPlugConfig = {
	/** With defaults, and with the values of secrets only where the manifest lets the plugin read them */
	value: Record<string, any>;
	/** The value at a dotted path, also of secrets */
	get: (path: string) => any;
	/** It fits the manifest, though something can be missing */
	isValid: boolean;
	/** Why the plugin cannot work with this, or null */
	error: string | null;
};

export function compileConfig(manifest: Packed<'HoniPlugManifest'>): (stored: Record<string, any>) => HoniPlugConfig {
	// Two underscores end the id, so that a plugin cannot name the variables of another one
	const variablePrefix = `HONIPLUG_PLUGIN_${manifest.id.toUpperCase().replaceAll('-', '_')}__`;
	let secrets: Map<string, string | undefined>;

	const ajv = new Ajv({ strict: false, useDefaults: true });
	ajv.addKeyword({
		keyword: 'secret',
		modifying: true,
		validate: (_: boolean, reference: any, field?: { readable?: boolean }, at?: DataValidationCxt) => {
			const variable = reference?.env;
			if (typeof variable !== 'string' || !variable.startsWith(variablePrefix)) return false;

			const value = process.env[variable] || undefined;
			secrets.set(at!.instancePath.slice(1).replaceAll('/', '.'), value);
			if (field?.readable) at!.parentData[at!.parentDataProperty] = value;
			return true;
		},
	});
	const validate = ajv.compile({ type: 'object', ...manifest.config });

	return stored => {
		const value = structuredClone(stored);
		secrets = new Map();
		const isValid = validate(value);
		const found = secrets;

		const get = (path: string) => found.has(path) ? found.get(path) : path.split('.').reduce<any>((parent, key) => parent?.[key], value);
		const missing = (manifest.requiredConfig ?? []).filter(path => get(path) == null || get(path) === '');

		return {
			value,
			get,
			isValid,
			error: !isValid ? ajv.errorsText(validate.errors, { dataVar: 'config' })
				: missing.length > 0 ? `Not set: ${missing.join(', ')}`
				: null,
		};
	};
}
