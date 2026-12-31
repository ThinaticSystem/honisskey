/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { HoniPlugRunService } from '@/core/honiplug/HoniPlugRunService.js';
import { HoniPlugService } from '@/core/honiplug/HoniPlugService.js';

export const meta = {
	tags: ['admin'],

	requireCredential: true,
	requireAdmin: true,
	kind: 'read:admin:honiplug',

	res: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'object',
			optional: false, nullable: false,
			ref: 'HoniPlugForAdmin',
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
		private honiPlugService: HoniPlugService,
		private honiPlugRunService: HoniPlugRunService,
	) {
		super(meta, paramDef, async () => {
			return await this.honiPlugService.packListForAdmin(this.honiPlugRunService.getFailure);
		});
	}
}
