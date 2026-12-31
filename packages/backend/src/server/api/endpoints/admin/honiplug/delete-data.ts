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
			id: '2f9d6a10-7c4b-4e38-9b15-8a0d3e6c4f72',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		id: { type: 'string' },
	},
	required: ['id'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private honiPlugService: HoniPlugService,
	) {
		super(meta, paramDef, async (ps, me) => {
			if (!await this.honiPlugService.deleteData(ps.id, me)) throw new ApiError(meta.errors.noSuchPlugin);
		});
	}
}
