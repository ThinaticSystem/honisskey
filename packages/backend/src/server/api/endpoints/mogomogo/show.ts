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

	// 一覧（mogomogo/users）に出ない人（ミュートしている人）でも、プロフィールからは聞けるようにするため
	description: 'Show whether a user is mogomogo-ing, also when the user is left out of mogomogo/users because you mute the user.',

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			isMogomogoing: { type: 'boolean', optional: false, nullable: false },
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
			return { isMogomogoing: await this.mogomogoService.isMogomogoing(ps.userId, me) };
		});
	}
}
