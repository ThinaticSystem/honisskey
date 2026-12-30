/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { HoniPlugService } from '@/core/honiplug/HoniPlugService.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import type { ModerationLogPayloads } from '@/types.js';

export const meta = {
	tags: ['admin'],

	requireCredential: true,
	requireAdmin: true,
	kind: 'write:admin:plugins',

	errors: {
		noSuchPlugin: {
			message: 'No such plugin.',
			code: 'NO_SUCH_PLUGIN',
			id: '2f9d6a10-7c4b-4e38-9b15-8a0d3e6c4f72',
		},

		pluginEnabled: {
			message: 'Turn the plugin off before deleting its data.',
			code: 'PLUGIN_ENABLED',
			id: 'c73e1b58-0a94-4d2f-8c66-41f5b2d9e3a0',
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
		private moderationLogService: ModerationLogService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const version = this.honiplugService.manifest(ps.name)?.version ?? null;
			const changes: ModerationLogPayloads['updatePlugin']['changes'] = [];

			try {
				const result = await this.honiplugService.deleteData(ps.name, before => {
					if (before.enabled || before.approvedDigest != null) changes.push('revoke');
				});
				if (result === 'unknown') throw new ApiError(meta.errors.noSuchPlugin);
				if (result === 'enabled') throw new ApiError(meta.errors.pluginEnabled);
				changes.push('deleteData');
			} finally {
				if (changes.length > 0) await this.moderationLogService.log(me, 'updatePlugin', { pluginName: ps.name, version, changes });
			}
		});
	}
}
