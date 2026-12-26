/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { PluginHostService } from '@/core/plugin-host/PluginHostService.js';
import { SIDECAR_STATES } from '@/core/plugin-host/sidecar/binary.js';

export const meta = {
	tags: ['admin'],

	requireCredential: true,
	requireAdmin: true,
	kind: 'read:admin:meta',

	res: {
		type: 'object',
		optional: false, nullable: false,
		description: 'What the executor binary of this server said of itself. Whether a plugin runs is not decided by it',
		properties: {
			state: { type: 'string', optional: false, nullable: false, enum: [...SIDECAR_STATES] },
			path: { type: 'string', optional: false, nullable: true },
			reason: { type: 'string', optional: false, nullable: true },
			wasmtime: { type: 'string', optional: false, nullable: true },
			target: { type: 'string', optional: false, nullable: true },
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
		super(meta, paramDef, async () => this.pluginHostService.executor());
	}
}
