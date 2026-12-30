/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { HoniPlugService } from '@/core/honiplug/HoniPlugService.js';
import { PluginStateService } from '@/core/honiplug/PluginStateService.js';
import { PluginUserSettingService } from '@/core/honiplug/PluginUserSettingService.js';

export const meta = {
	tags: ['account'],

	requireCredential: true,
	kind: 'read:account',

	res: {
		type: 'object',
		optional: false, nullable: false,
		description: 'The values of the settings the plugin declares for a user',
		additionalProperties: true,
	},

	errors: {
		noSuchPlugin: {
			message: 'No such plugin.',
			code: 'NO_SUCH_PLUGIN',
			id: '6b7f2a36-2f0c-4d5e-9f1a-3f3b6a2c9d10',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		name: { type: 'string' },
	},
	required: ['name'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private honiplugService: HoniPlugService,
		private pluginStateService: PluginStateService,
		private pluginUserSettingService: PluginUserSettingService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const manifest = this.honiplugService.manifest(ps.name);
			if (manifest?.userSettings == null || !(await this.pluginStateService.status(manifest)).active) throw new ApiError(meta.errors.noSuchPlugin);
			return await this.pluginUserSettingService.get(me.id, manifest);
		});
	}
}
