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

	description: 'Get the state of the Mogomogo room of a user. Only the number of listeners is exposed.',

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			isOpen: { type: 'boolean', optional: false, nullable: false },
			listenersCount: { type: 'integer', optional: false, nullable: false },
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		userId: { type: 'string', format: 'misskey:id' },
	},
	required: ['userId'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private mogomogoService: MogomogoService,
	) {
		super(meta, paramDef, async (ps, me) => {
			return await this.mogomogoService.getRoom(ps.userId, me?.id ?? null);
		});
	}
}
