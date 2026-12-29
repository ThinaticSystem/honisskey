/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { HoniPlugService } from '@/core/honiplug/HoniPlugService.js';

export const meta = {
	tags: ['admin'],

	requireCredential: true,
	requireAdmin: true,
	kind: 'read:admin:plugins',

	res: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'object',
			optional: false, nullable: false,
			properties: {
				name: { type: 'string', optional: false, nullable: false },
				installed: { type: 'boolean', optional: false, nullable: false, description: 'False: its files are not there, only stored data is left of it' },
				version: { type: 'string', optional: false, nullable: true },
				description: { type: 'string', optional: false, nullable: true },
				icon: { type: 'string', optional: false, nullable: true },
				client: {
					type: 'object',
					optional: false, nullable: true,
					description: 'The screen side, as it is approved',
					properties: {
						entry: { type: 'string', optional: false, nullable: false },
						load: {
							type: 'object', optional: true, nullable: false,
							description: 'When a client loads the code. Left out, and each of the two, means `start`',
							properties: {
								signedIn: { type: 'string', optional: true, nullable: false, enum: ['start', 'shown', 'opened'] },
								signedOut: { type: 'string', optional: true, nullable: false, enum: ['start', 'shown', 'opened', 'never'] },
							},
						},
						pages: {
							type: 'array', optional: false, nullable: false,
							items: {
								type: 'object', optional: false, nullable: false,
								properties: {
									path: { type: 'string', optional: false, nullable: false },
									replace: { type: 'boolean', optional: true, nullable: false },
									alternatives: { type: 'array', optional: true, nullable: false, items: { type: 'string', optional: false, nullable: false }, description: 'Other paths the page can be opened at' },
									titles: { type: 'array', optional: true, nullable: false, items: { type: 'string', optional: false, nullable: false }, description: 'Keys of `_manifest.names` in `texts`, the default first' },
									navigation: {
										type: 'object', optional: true, nullable: false,
										description: 'The page has an item in the navigation bar',
										properties: {
											before: { type: 'string', optional: true, nullable: false },
											policies: { type: 'array', optional: true, nullable: false, items: { type: 'string', optional: false, nullable: false } },
										},
									},
								},
							},
						},
						widgets: {
							type: 'array', optional: true, nullable: false,
							description: 'Left out for a plugin that declares none',
							items: {
								type: 'object', optional: false, nullable: false,
								properties: {
									name: { type: 'string', optional: false, nullable: false },
									titles: { type: 'array', optional: true, nullable: false, items: { type: 'string', optional: false, nullable: false } },
									page: { type: 'string', optional: true, nullable: false },
									policies: { type: 'array', optional: true, nullable: false, items: { type: 'string', optional: false, nullable: false } },
								},
							},
						},
						timelineButton: {
							type: 'object', optional: true, nullable: false,
							description: 'A button in the header of the timeline. Left out for a plugin that declares none',
							properties: {
								policies: { type: 'array', optional: true, nullable: false, items: { type: 'string', optional: false, nullable: false } },
							},
						},
						uses: { type: 'array', optional: false, nullable: false, items: { type: 'string', optional: false, nullable: false } },
						coreApi: { type: 'array', optional: false, nullable: false, items: { type: 'string', optional: false, nullable: false } },
						files: {
							type: 'array', optional: false, nullable: false,
							items: {
								type: 'object', optional: false, nullable: false,
								properties: {
									name: { type: 'string', optional: false, nullable: false },
									size: { type: 'integer', optional: false, nullable: false },
									sha256: { type: 'string', optional: false, nullable: false },
								},
							},
						},
						fileCount: { type: 'integer', optional: false, nullable: false },
						totalBytes: { type: 'integer', optional: false, nullable: false },
					},
				},
				problems: {
					type: 'array', optional: false, nullable: false,
					description: 'Something about this server that keeps a part of the plugin from working',
					items: {
						type: 'object', optional: false, nullable: false,
						properties: {
							kind: { type: 'string', optional: false, nullable: false, enum: ['clientCodeNotAllowed', 'pagePathTaken'] },
							path: { type: 'string', optional: true, nullable: false },
							by: { type: 'string', optional: true, nullable: false },
							as: { type: 'string', optional: true, nullable: false },
							free: { type: 'array', optional: true, nullable: false, items: { type: 'string', optional: false, nullable: false } },
						},
					},
				},
				texts: {
					type: 'object',
					optional: false, nullable: true,
					description: 'By language, the `_manifest` group of each locale file',
					additionalProperties: { type: 'object', additionalProperties: true },
				},
				changedFiles: { type: 'array', optional: false, nullable: false, items: { type: 'string', optional: false, nullable: false } },
				error: { type: 'string', optional: false, nullable: true },
				enabled: { type: 'boolean', optional: false, nullable: false },
				configured: { type: 'boolean', optional: false, nullable: false },
				usable: { type: 'boolean', optional: false, nullable: false },
				approval: {
					type: 'object',
					optional: false, nullable: true,
					properties: {
						status: { type: 'string', optional: false, nullable: false, enum: ['none', 'approved', 'changed'] },
						changed: { type: 'array', optional: false, nullable: false, items: { type: 'string', optional: false, nullable: false } },
					},
				},
				declaration: {
					type: 'object',
					optional: false, nullable: true,
					description: 'What an admin approves. The other fields are a summary of `manifest` for reading',
					properties: {
						manifest: { type: 'object', optional: false, nullable: false, additionalProperties: true },
						componentSha256: { type: 'string', optional: true, nullable: false },
						files: { type: 'object', optional: true, nullable: false, additionalProperties: { type: 'string' } },
						upstreams: {
							type: 'array', optional: false, nullable: false,
							items: {
								type: 'object', optional: false, nullable: false,
								properties: {
									name: { type: 'string', optional: false, nullable: false },
									baseUrl: { type: 'string', optional: false, nullable: false },
									defaultBaseUrl: { type: 'string', optional: false, nullable: false },
									baseUrlConfig: { type: 'string', optional: false, nullable: true },
									secretHeader: {
										type: 'object', optional: false, nullable: true,
										properties: {
											name: { type: 'string', optional: false, nullable: false },
											value: { type: 'string', optional: false, nullable: false },
										},
									},
									timeoutMs: { type: 'number', optional: false, nullable: false },
								},
							},
						},
						secrets: {
							type: 'array', optional: false, nullable: false,
							items: {
								type: 'object', optional: false, nullable: false,
								properties: {
									path: { type: 'string', optional: false, nullable: false },
									// As the manifest has it: of any type
									default: { optional: true, nullable: true },
									readable: { type: 'boolean', optional: true, nullable: false, description: 'The code of the plugin is given the value' },
								},
							},
						},
						permissions: { type: 'array', optional: false, nullable: false, items: { type: 'string', optional: false, nullable: false } },
						endpoints: {
							type: 'array', optional: false, nullable: false,
							items: {
								type: 'object', optional: false, nullable: false,
								properties: {
									name: { type: 'string', optional: false, nullable: false },
									requireCredential: { type: 'boolean', optional: false, nullable: false },
									requireModerator: { type: 'boolean', optional: false, nullable: false },
									requireAdmin: { type: 'boolean', optional: false, nullable: false },
									permission: { type: 'string', optional: false, nullable: true },
									whenDisabled: { type: 'string', optional: false, nullable: false },
									reachableForSec: { type: 'number', optional: false, nullable: true },
								},
							},
						},
						channels: {
							type: 'array', optional: false, nullable: false,
							items: {
								type: 'object', optional: false, nullable: false,
								properties: {
									name: { type: 'string', optional: false, nullable: false },
									requireCredential: { type: 'boolean', optional: false, nullable: false },
									events: {
										type: 'array', optional: false, nullable: false,
										items: {
											type: 'object', optional: false, nullable: false,
											properties: {
												name: { type: 'string', optional: false, nullable: false },
												filter: { type: 'string', optional: false, nullable: false },
												toOne: { type: 'boolean', optional: true, nullable: false },
											},
										},
									},
								},
							},
						},
						userEvents: {
							type: 'array', optional: false, nullable: false,
							items: {
								type: 'object', optional: false, nullable: false,
								properties: {
									name: { type: 'string', optional: false, nullable: false },
									to: { type: 'array', optional: false, nullable: false, items: { type: 'string', optional: false, nullable: false } },
								},
							},
						},
						policies: {
							type: 'array', optional: false, nullable: false,
							items: {
								type: 'object', optional: false, nullable: false,
								properties: {
									name: { type: 'string', optional: false, nullable: false },
									type: { type: 'string', optional: false, nullable: false },
									default: { optional: false, nullable: false, oneOf: [{ type: 'boolean' }, { type: 'number' }] },
									aggregate: { type: 'string', optional: false, nullable: false },
								},
							},
						},
						moderationLogTypes: { type: 'array', optional: false, nullable: false, items: { type: 'string', optional: false, nullable: false } },
						achievements: { type: 'array', optional: true, nullable: false, items: { type: 'string', optional: false, nullable: false } },
						timers: {
							type: 'array', optional: false, nullable: false,
							items: {
								type: 'object', optional: false, nullable: false,
								properties: {
									name: { type: 'string', optional: false, nullable: false },
									intervalSec: { type: 'number', optional: false, nullable: false },
								},
							},
						},
						subscribes: { type: 'array', optional: false, nullable: false, items: { type: 'string', optional: false, nullable: false } },
						userSettings: { type: 'object', optional: false, nullable: true, additionalProperties: true },
					},
				},
				declarationDigest: { type: 'string', optional: false, nullable: true },
				coreEvents: {
					type: 'array', optional: false, nullable: true,
					items: {
						type: 'object', optional: false, nullable: false,
						properties: {
							name: { type: 'string', optional: false, nullable: false },
							receives: { type: 'string', optional: false, nullable: false },
							whileTurnedOff: { type: 'boolean', optional: false, nullable: false },
						},
					},
				},
				outbound: {
					type: 'array', optional: false, nullable: true,
					items: {
						type: 'object', optional: false, nullable: false,
						properties: {
							upstream: { type: 'string', optional: false, nullable: false },
							sendsTo: { type: 'string', optional: false, nullable: false },
							setting: { type: 'string', optional: false, nullable: true },
							whenSettingIsEmpty: { type: 'string', optional: false, nullable: false },
							secretHeader: { type: 'string', optional: false, nullable: true },
							secretsSentThere: { type: 'array', optional: false, nullable: false, items: { type: 'string', optional: false, nullable: false } },
						},
					},
				},
				runs: { type: 'string', optional: false, nullable: false, enum: ['all', 'cleanup', 'nothing'] },
				afterTurnOff: {
					type: 'object',
					optional: false, nullable: true,
					properties: {
						endpoints: {
							type: 'array', optional: false, nullable: false,
							items: {
								type: 'object', optional: false, nullable: false,
								properties: {
									name: { type: 'string', optional: false, nullable: false },
									whenDisabled: { type: 'string', optional: false, nullable: false },
								},
							},
						},
						timers: {
							type: 'array', optional: false, nullable: false,
							items: {
								type: 'object', optional: false, nullable: false,
								properties: {
									name: { type: 'string', optional: false, nullable: false },
									intervalSec: { type: 'number', optional: false, nullable: false },
								},
							},
						},
						events: { type: 'array', optional: false, nullable: false, items: { type: 'string', optional: false, nullable: false } },
					},
				},
				configSchema: { type: 'object', optional: false, nullable: true, additionalProperties: true },
				config: { type: 'object', optional: false, nullable: true, additionalProperties: true, description: 'Only the values an admin changed' },
				requirements: {
					type: 'array', optional: false, nullable: true,
					items: {
						type: 'object', optional: false, nullable: false,
						properties: {
							path: { type: 'string', optional: false, nullable: false },
							required: { type: 'boolean', optional: false, nullable: false },
							isSet: { type: 'boolean', optional: false, nullable: false },
							env: { type: 'string', optional: false, nullable: true },
						},
					},
				},
				configDigest: { type: 'string', optional: false, nullable: true },
				placement: {
					type: 'object', optional: false, nullable: true,
					description: 'What an admin chose among what the manifest offers. Everything else is the default',
					properties: {
						pages: { type: 'object', optional: true, nullable: false, additionalProperties: { type: 'string' } },
						titles: { type: 'object', optional: true, nullable: false, additionalProperties: { type: 'string' } },
						order: { type: 'integer', optional: true, nullable: false, description: 'Where the plugin was put among those with navigation items or a timeline button, from 0' },
					},
				},
				placementDigest: { type: 'string', optional: false, nullable: true },
				orderDigest: { type: 'string', optional: false, nullable: false, description: 'Of the order of the approved plugins with navigation items or a timeline button: for `admin/plugins/reorder`. The same in every entry' },
				runtime: {
					type: 'object',
					optional: false, nullable: false,
					description: 'How the running of the plugin stands, as the process that answers sees it',
					properties: {
						// Not an `enum`: more states may be added, and a client shows the reason of one it does not know
						state: { type: 'string', optional: false, nullable: false, description: '`off`, `starting`, `running`, `retrying`, `unavailable`, `halted`, or another one added later' },
						since: { type: 'string', optional: false, nullable: true, format: 'date-time' },
						reason: { type: 'string', optional: false, nullable: true },
					},
				},
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private honiplugService: HoniPlugService,
	) {
		super(meta, paramDef, async () => await this.honiplugService.list());
	}
}
