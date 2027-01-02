/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const shownTo = {
	type: 'array',
	optional: true,
	description: 'Names of policies of the plugin. Shown only to who has one of them',
	items: { type: 'string' },
} as const;

/** A file of the plugin */
const pictureSchema = {
	type: 'object',
	required: ['type', 'src'],
	additionalProperties: false,
	properties: {
		type: { type: 'string', enum: ['image'] },
		src: { type: 'string', pattern: '^client/[\\w./-]+\\.(svg|png|webp)$' },
	},
} as const;

export const packedHoniPlugIconSchema = {
	type: 'object',
	oneOf: [{
		type: 'object',
		required: ['type', 'name'],
		additionalProperties: false,
		properties: {
			type: { type: 'string', enum: ['ti'] },
			name: { type: 'string', pattern: '^[a-z0-9-]+$', description: 'Of Tabler Icons, without `ti-`' },
		},
	}, pictureSchema],
} as const;

export const packedHoniPlugClientSchema = {
	type: 'object',
	required: ['entry'],
	additionalProperties: false,
	properties: {
		entry: { type: 'string', pattern: '^client/[\\w./-]+\\.js$' },
		pages: {
			type: 'array',
			optional: true,
			items: {
				type: 'object',
				required: ['path'],
				additionalProperties: false,
				properties: {
					path: { type: 'string', pattern: '^(/[\\w:-]+)+$', description: '`/<id>` or below it' },
					navigation: {
						type: 'object',
						optional: true,
						description: 'Has an item in the navigation bar',
						additionalProperties: false,
						properties: {
							before: { type: 'string', optional: true, description: 'The item of the client that it comes before' },
							policies: shownTo,
						},
					},
				},
			},
		},
		widgets: {
			type: 'array',
			optional: true,
			items: {
				type: 'object',
				required: ['name'],
				additionalProperties: false,
				properties: {
					name: { type: 'string', pattern: '^[\\w-]+$' },
					page: { type: 'string', optional: true, description: 'The page that its header leads to' },
					policies: shownTo,
				},
			},
		},
		timelineButton: {
			type: 'object',
			optional: true,
			description: 'Has a button in the header of the timeline',
			additionalProperties: false,
			properties: { policies: shownTo },
		},
		userSettings: { type: 'object', optional: true, description: 'JSON schema of the settings of a user, which the client keeps', additionalProperties: true },
		uses: {
			type: 'array',
			optional: true,
			description: 'What the code says it uses, for the admin who approves it. Not enforced',
			items: { type: 'string' },
		},
		coreApi: {
			type: 'array',
			optional: true,
			description: 'Endpoints of core that the code says it calls. Not enforced',
			items: { type: 'string' },
		},
	},
} as const;

export const packedHoniPlugAchievementSchema = {
	type: 'object',
	required: ['name', 'icon', 'frame'],
	additionalProperties: false,
	properties: {
		name: { type: 'string', pattern: '^\\w+$', description: 'Its type is `<id>:<name>`' },
		icon: {
			type: 'object',
			oneOf: [{
				type: 'object',
				required: ['type', 'emoji'],
				additionalProperties: false,
				properties: {
					type: { type: 'string', enum: ['emoji'] },
					emoji: { type: 'string', minLength: 1, maxLength: 16 },
				},
			}, pictureSchema],
		},
		background: { type: 'array', optional: true, items: { type: 'string', pattern: '^#[0-9a-f]{6}$' } },
		frame: { type: 'string', enum: ['bronze', 'silver', 'gold', 'platinum'] },
	},
} as const;

export const packedHoniPlugServerSchema = {
	type: 'object',
	required: ['component'],
	additionalProperties: false,
	properties: {
		component: { type: 'string', pattern: '^[\\w.-]+\\.wasm$', description: 'Handles the endpoints, the core events and the timers. `honiplug/wit/`' },
		endpoints: {
			type: 'object',
			optional: true,
			description: 'By name, which is `<id>/...` or `admin/<id>/...`',
			additionalProperties: {
				type: 'object',
				required: ['params'],
				additionalProperties: false,
				properties: {
					params: { type: 'object', additionalProperties: true },
					requireCredential: { type: 'boolean', optional: true },
					requireModerator: { type: 'boolean', optional: true },
					requireAdmin: { type: 'boolean', optional: true },
					permission: { type: 'string', optional: true, enum: ['read', 'write', 'write:admin'], description: 'What the access token of an app needs, as `kind` of the other endpoints: `read` is `read:honiplug:<id>`' },
					limit: {
						type: 'object',
						optional: true,
						required: ['duration', 'max'],
						properties: {
							duration: { type: 'integer', minimum: 1 },
							max: { type: 'integer', minimum: 1 },
						},
					},
					errors: {
						type: 'object',
						optional: true,
						additionalProperties: {
							type: 'object',
							required: ['id', 'message'],
							properties: {
								id: { type: 'string' },
								message: { type: 'string' },
							},
						},
					},
					unavailableError: { type: 'string', optional: true, description: 'Which of `errors` to answer while the plugin is off' },
					whenDisabled: { type: 'string', optional: true, enum: ['reject', 'run-if-configured', 'run'], description: 'While the plugin is approved, but off or without its settings' },
					reachableForSec: { type: 'integer', optional: true, minimum: 1, maximum: 3600, description: 'How long the plugin can send events to who called this' },
				},
			},
		},
		channels: {
			type: 'object',
			optional: true,
			description: 'Streaming channels `<id>:<name>`',
			additionalProperties: {
				type: 'object',
				required: ['events'],
				additionalProperties: false,
				properties: {
					requireCredential: { type: 'boolean', optional: true },
					events: {
						type: 'object',
						additionalProperties: {
							type: 'object',
							required: ['filter'],
							additionalProperties: false,
							properties: {
								filter: { type: 'string', enum: ['none', 'subject'], description: '`subject`: blocks and mutes of the user that the event is about are respected' },
								toOne: { type: 'boolean', optional: true, description: 'Can be sent to a single user' },
							},
						},
					},
				},
			},
		},
		userEvents: {
			type: 'object',
			optional: true,
			description: 'Events `<id>:<name>` on the main channel of a user',
			additionalProperties: {
				type: 'object',
				required: ['to'],
				additionalProperties: false,
				properties: {
					to: { type: 'array', items: { type: 'string', enum: ['caller', 'reachable'] } },
				},
			},
		},
		subscribes: { type: 'array', optional: true, items: { type: 'string', enum: ['userSuspended', 'userDeleted', 'blockingDeleted'] } },
		timers: {
			type: 'object',
			optional: true,
			additionalProperties: {
				type: 'object',
				required: ['intervalSec'],
				additionalProperties: false,
				properties: {
					intervalSec: { type: 'integer', minimum: 1, maximum: 86400 },
				},
			},
		},
		upstreams: {
			type: 'array',
			optional: true,
			description: 'Where the plugin sends requests. `{path}` stands for a value of `config`',
			items: {
				type: 'object',
				required: ['baseUrl', 'timeoutMs'],
				additionalProperties: false,
				properties: {
					baseUrl: { type: 'string' },
					timeoutMs: { type: 'integer', minimum: 1, maximum: 30000 },
					headers: { type: 'object', optional: true, additionalProperties: { type: 'string' } },
				},
			},
		},
		moderationLogTypes: { type: 'array', optional: true, items: { type: 'string' } },
	},
} as const;

/** `manifest.json` of a plugin. Files are checked against this as well, so `required` is written next to `optional` */
export const packedHoniPlugManifestSchema = {
	type: 'object',
	required: ['apiVersion', 'id', 'version'],
	additionalProperties: false,
	properties: {
		apiVersion: { type: 'integer', minimum: 1, maximum: 1 },
		id: { type: 'string', maxLength: 32, pattern: '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' },
		version: { type: 'string' },
		icon: { ...packedHoniPlugIconSchema, optional: true },
		server: { ...packedHoniPlugServerSchema, optional: true },
		client: { ...packedHoniPlugClientSchema, optional: true },
		config: {
			type: 'object',
			optional: true,
			description: 'JSON schema of the settings of the admin. A field with `secret: true` holds `{ env: "<name of a variable>" }`; the plugin gets the value only with `readable: true`',
			additionalProperties: true,
		},
		requiredConfig: {
			type: 'array',
			optional: true,
			description: 'Paths of `config` that need a value',
			items: { type: 'string' },
		},
		policies: {
			type: 'object',
			optional: true,
			description: 'Role policies `<id>:<name>`',
			additionalProperties: {
				type: 'object',
				required: ['default', 'aggregate'],
				additionalProperties: false,
				properties: {
					default: { anyOf: [{ type: 'boolean' }, { type: 'integer' }] },
					aggregate: { type: 'string', enum: ['any', 'all', 'max', 'min'] },
				},
			},
		},
		achievements: { type: 'array', optional: true, items: packedHoniPlugAchievementSchema },
	},
} as const;

export const packedHoniPlugForAdminSchema = {
	type: 'object',
	properties: {
		id: { type: 'string', optional: false, nullable: false },
		state: {
			type: 'string', optional: false, nullable: false,
			enum: ['active', 'disabled', 'unapproved', 'changed', 'unconfigured', 'failed', 'invalid', 'missing'],
			description: '`changed`: the files are not the approved ones. `missing`: only stored data is left',
		},
		reason: { type: 'string', optional: false, nullable: true },
		manifest: { type: 'object', optional: false, nullable: true, ref: 'HoniPlugManifest' },
		digest: { type: 'string', optional: false, nullable: true },
		texts: {
			type: 'object', optional: false, nullable: false,
			description: '`_manifest` of each locale file, by language',
			additionalProperties: { type: 'object', additionalProperties: true },
		},
		enabled: { type: 'boolean', optional: false, nullable: false },
		config: { type: 'object', optional: false, nullable: false, additionalProperties: true },
		order: { type: 'integer', optional: false, nullable: false },
	},
} as const;
