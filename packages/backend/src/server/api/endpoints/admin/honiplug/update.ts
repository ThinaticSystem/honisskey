/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { HoniPlugService } from '@/core/honiplug/HoniPlugService.js';
import { ApiError } from '../../../error.js';

export const meta = {
	tags: ['admin'],

	requireCredential: true,
	requireAdmin: true,
	kind: 'write:admin:honiplug',

	errors: {
		noSuchPlugin: {
			message: 'No such plugin.',
			code: 'NO_SUCH_PLUGIN',
			id: '6b7f2a36-2f0c-4d5e-9f1a-3f3b6a2c9d10',
		},

		digestMismatch: {
			message: 'The plugin is not the one that you reviewed.',
			code: 'DIGEST_MISMATCH',
			id: '8d1c4b52-3e9a-4f6b-a0d7-52e1c9b83f14',
		},

		invalidConfig: {
			message: 'Invalid config.',
			code: 'INVALID_CONFIG',
			id: 'c1a4e0d9-58a2-4a77-9a55-0b6f3c1d7e42',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		id: { type: 'string' },
		approvedDigest: { type: 'string', nullable: true, description: 'The `digest` that was reviewed. `null` takes the approval back' },
		enabled: { type: 'boolean' },
		config: { type: 'object', additionalProperties: true, description: 'Only what differs from the defaults' },
		order: { type: 'integer' },
	},
	required: ['id'],
	// Something to change
	minProperties: 2,
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private honiPlugService: HoniPlugService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const { id, approvedDigest, enabled, config, order } = ps;

			const plugin = this.honiPlugService.plugins.get(id);
			if (plugin == null) throw new ApiError(meta.errors.noSuchPlugin);
			if (approvedDigest != null && approvedDigest !== plugin.digest) throw new ApiError(meta.errors.digestMismatch);

			if (config != null) {
				const { isValid, error } = plugin.resolveConfig(config);
				if (!isValid) throw new ApiError(meta.errors.invalidConfig, { reason: error });
			}

			await this.honiPlugService.update(id, {
				approvedDigest,
				// Otherwise it would be on again as soon as it is approved again
				enabled: approvedDigest === null ? false : enabled,
				config,
				order,
			}, me);
		});
	}
}
