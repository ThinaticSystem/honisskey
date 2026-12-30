/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { describeGrantablePluginPermissions } from '@/core/honiplug/permissions.js';
import { HoniPlugStateService } from '@/core/honiplug/HoniPlugStateService.js';

export const meta = {
	tags: ['meta'],

	requireCredential: false,

	description: 'The permissions of server plugins that a token can be given now',

	res: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'object',
			optional: false, nullable: false,
			properties: {
				permission: { type: 'string', optional: false, nullable: false },
				pluginId: { type: 'string', optional: false, nullable: false },
				pluginName: { type: 'string', optional: false, nullable: false, description: 'Text of the plugin: show it as plain text' },
				description: { type: 'string', optional: false, nullable: true, description: 'Text of the plugin: show it as plain text' },
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		lang: { type: 'string', maxLength: 16, default: 'en-US' },
	},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private honiPlugStateService: HoniPlugStateService,
	) {
		super(meta, paramDef, async ps => describeGrantablePluginPermissions(this.honiPlugStateService, ps.lang));
	}
}
