/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MogomogoService } from '@/core/MogomogoService.js';

export const meta = {
	tags: ['mogomogo'],

	requireCredential: false,
	allowGet: true,
	cacheSec: 60,

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			enabled: { type: 'boolean', optional: false, nullable: false },
			iceServers: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'object',
					optional: false, nullable: false,
					properties: {
						urls: {
							type: 'array',
							optional: false, nullable: false,
							items: { type: 'string', optional: false, nullable: false },
						},
						username: { type: 'string', optional: true, nullable: false },
						credential: { type: 'string', optional: true, nullable: false },
					},
				},
			},
			maxBitrate: { type: 'number', optional: false, nullable: false },
			keepAliveIntervalSec: { type: 'number', optional: false, nullable: false },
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
		private mogomogoService: MogomogoService,
	) {
		super(meta, paramDef, async (ps, me) => {
			return this.mogomogoService.getClientConfig();
		});
	}
}
