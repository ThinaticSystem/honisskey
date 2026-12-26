/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { PluginHostService } from '@/core/plugin-host/PluginHostService.js';

export const meta = {
	tags: ['admin'],

	requireCredential: true,
	requireAdmin: true,
	kind: 'read:admin:meta',

	res: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'object',
			optional: false, nullable: false,
			properties: {
				// The same in every entry: it is about the server, not the plugin
				sidecar: {
					type: 'object',
					optional: false, nullable: false,
					description: 'What the executor binary of this server said of itself. The same in every entry. Whether a plugin runs is not decided by it',
					properties: {
						state: { type: 'string', optional: false, nullable: false, enum: ['notChecked', 'present', 'missing', 'versionMismatch', 'cannotStart'] },
						path: { type: 'string', optional: false, nullable: true },
						reason: { type: 'string', optional: false, nullable: true },
						wasmtime: { type: 'string', optional: false, nullable: true },
						target: { type: 'string', optional: false, nullable: true },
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
		private pluginHostService: PluginHostService,
	) {
		super(meta, paramDef, async () => await this.pluginHostService.list() as never);
	}
}
