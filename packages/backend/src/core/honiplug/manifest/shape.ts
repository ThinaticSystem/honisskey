/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The shape of a manifest.json: which fields there are, and of which kinds. What a manifest of this shape may still have
// wrong is in manifest/consistency.ts. Checking one runs at boot for plugins nobody has approved, so it takes time linear
// in its size: no schema that it holds is compiled and no value is validated against one (see `manifest/validators.ts`)

import _Ajv from 'ajv';
import { CORE_EVENTS } from '../core-events.js';
import { BUDGET } from '../misc/budget.js';
import { declarationProblem } from '../misc/measure.js';
import { CLIENT_USES, MAX_ID_LENGTH, PLUGIN_ID } from './manifest.js';
import { rangesFor } from './user-ranges.js';

const Ajv = _Ajv.default;

const localName = '^[A-Za-z][A-Za-z0-9-]{0,63}$';
/** Longest time one request can keep its caller reachable */
const MAX_REACHABLE_SEC = 60 * 60;

const objectOf = (additionalProperties: unknown, maxProperties: number = BUDGET.manifest.named) => ({
	type: 'object',
	maxProperties,
	propertyNames: { pattern: localName },
	additionalProperties,
});

const pagePath = { type: 'string', maxLength: 128, pattern: '^/' };
/** Keys of `_manifest.names` */
const titleKeys = {
	type: 'array',
	minItems: 1,
	maxItems: BUDGET.client.titles,
	uniqueItems: true,
	items: { type: 'string', pattern: '^[A-Za-z][A-Za-z0-9._-]{0,63}$' },
};

/** Which values there are is checked in manifest/consistency.ts, which can say them */
const loadTime = { type: 'string', maxLength: 16 };
const policyNames = {
	type: 'array',
	minItems: 1,
	maxItems: BUDGET.client.policies,
	uniqueItems: true,
	items: { type: 'string', pattern: localName },
};

const manifestSchema = {
	type: 'object',
	additionalProperties: false,
	required: ['apiVersion', 'id', 'version'],
	properties: {
		apiVersion: { const: 1 },
		// No `_`, `:` or `--`: the id becomes a prefix of names, keys and environment variables
		id: { type: 'string', maxLength: MAX_ID_LENGTH, pattern: PLUGIN_ID.source },
		version: { type: 'string', maxLength: 32 },
		description: { type: 'string', maxLength: 512 },
		icon: { type: 'string', maxLength: 64 },

		component: { type: 'string', pattern: '^[A-Za-z0-9._-]+\\.wasm$' },
		client: {
			type: 'object',
			additionalProperties: false,
			required: ['apiVersion', 'entry'],
			properties: {
				apiVersion: { const: 1 },
				entry: { type: 'string' },
				load: { type: 'object', additionalProperties: false, properties: { signedIn: loadTime, signedOut: loadTime } },

				pages: {
					type: 'array',
					maxItems: BUDGET.client.pages,
					items: {
						type: 'object',
						additionalProperties: false,
						required: ['path'],
						properties: {
							path: pagePath,
							replace: { type: 'boolean' },
							alternatives: { type: 'array', maxItems: BUDGET.client.alternatives, items: pagePath },
							titles: titleKeys,
							navigation: {
								type: 'object',
								additionalProperties: false,
								properties: {
									before: { type: 'string', maxLength: BUDGET.client.navKeyChars, pattern: '^[A-Za-z][A-Za-z0-9_-]*$' },
									policies: policyNames,
								},
							},
						},
					},
				},

				widgets: {
					type: 'array',
					maxItems: BUDGET.client.widgets,
					items: {
						type: 'object',
						additionalProperties: false,
						required: ['name'],
						// What the client takes as the name of a widget
						properties: { name: { type: 'string', pattern: '^[A-Za-z0-9_.-]{1,64}$' }, titles: titleKeys, page: pagePath, policies: policyNames },
					},
				},

				timelineButton: { type: 'object', additionalProperties: false, properties: { policies: policyNames } },
				uses: { type: 'array', maxItems: CLIENT_USES.length, uniqueItems: true, items: { enum: CLIENT_USES } },
				coreApi: { type: 'array', maxItems: BUDGET.client.coreApi, items: { type: 'string', maxLength: 128, pattern: '^[A-Za-z0-9/_-]+$' } },
			},
		},

		config: { type: 'object' },
		requires: { type: 'array', maxItems: BUDGET.manifest.requires, items: { type: 'string' } },

		upstreams: {
			type: 'array',
			maxItems: BUDGET.manifest.upstreams,
			items: {
				type: 'object',
				additionalProperties: false,
				required: ['name', 'defaultBaseUrl', 'timeoutMs'],
				properties: {
					name: { type: 'string' },
					baseUrlConfig: { type: 'string' },
					defaultBaseUrl: { type: 'string' },
					secretHeader: {
						type: 'object',
						additionalProperties: false,
						required: ['name', 'value'],
						properties: { name: { type: 'string' }, value: { type: 'string' } },
					},
					timeoutMs: { type: 'integer', minimum: 100, maximum: 30000 },
				},
			},
		},

		endpoints: {
			type: 'object',
			maxProperties: BUDGET.manifest.endpoints,
			additionalProperties: {
				type: 'object',
				additionalProperties: false,
				required: ['params'],
				properties: {
					requireCredential: { type: 'boolean' },
					requireModerator: { type: 'boolean' },
					requireAdmin: { type: 'boolean' },
					permission: { enum: ['read', 'write', 'write:admin'] },
					limit: {
						type: 'object',
						required: ['durationMs', 'max'],
						properties: { durationMs: { type: 'integer', minimum: 1 }, max: { type: 'integer', minimum: 1 } },
					},
					params: { type: 'object' },
					errors: {
						type: 'object',
						propertyNames: { pattern: '^[A-Z][A-Z0-9_]{0,63}$' },
						additionalProperties: {
							type: 'object',
							required: ['id', 'message'],
							properties: { id: { type: 'string' }, message: { type: 'string' } },
						},
					},
					unavailableError: { type: 'string' },
					whenDisabled: { enum: ['reject', 'run-if-configured', 'run'] },
					reachableForSec: { type: 'integer', minimum: 1, maximum: MAX_REACHABLE_SEC },
				},
			},
		},

		channels: objectOf({
			type: 'object',
			required: ['events'],
			properties: {
				requireCredential: { type: 'boolean' },
				events: objectOf({
					type: 'object',
					required: ['filter'],
					properties: { filter: { enum: ['none', 'subject'] }, toOne: { type: 'boolean' } },
				}),
			},
		}),
		userEvents: objectOf({
			type: 'object',
			required: ['to'],
			properties: { to: { type: 'array', items: { enum: rangesFor('address') } } },
		}),

		policies: objectOf({
			type: 'object',
			required: ['type', 'default', 'aggregate'],
			properties: { type: { enum: ['boolean', 'integer'] }, default: {}, aggregate: { enum: ['any', 'all', 'max', 'min'] } },
		}),
		moderationLogTypes: { type: 'array', maxItems: BUDGET.manifest.moderationLogTypes, items: { type: 'string', pattern: localName } },
		achievements: {
			type: 'array',
			maxItems: BUDGET.manifest.achievements,
			items: {
				type: 'object',
				additionalProperties: false,
				required: ['name', 'image', 'frame'],
				properties: {
					name: { type: 'string', pattern: localName },
					image: { type: 'string', maxLength: 256 },
					background: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' } },
					frame: { enum: ['bronze', 'silver', 'gold', 'platinum'] },
				},
			},
		},

		// NOTE: an interval beyond 2^31 ms would make `setInterval` fire continuously
		timers: objectOf({
			type: 'object',
			required: ['intervalSec'],
			properties: { intervalSec: { type: 'integer', minimum: 1, maximum: 86400 } },
		}, BUDGET.manifest.timers),
		subscribes: { type: 'array', maxItems: Object.keys(CORE_EVENTS).length, items: { enum: Object.keys(CORE_EVENTS) } },
		userSettings: { type: 'object' },
	},
};

const validateManifest = new Ajv({ strict: false }).compile(manifestSchema);

/** Why a parsed manifest.json has not the shape of a manifest, or null. Runs before anything else reads it */
export function shapeProblem(manifest: unknown): string | null {
	const oversized = declarationProblem(manifest);
	if (oversized != null) return oversized;
	if (validateManifest(manifest)) return null;
	const first = validateManifest.errors?.[0];
	return `${first?.instancePath} ${first?.message}`;
}
