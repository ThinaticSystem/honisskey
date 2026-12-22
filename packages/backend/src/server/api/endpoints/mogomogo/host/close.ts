/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MogomogoService } from '@/core/MogomogoService.js';
import { ApiError } from '../../../error.js';

export const meta = {
	tags: ['mogomogo'],

	requireCredential: true,
	kind: 'write:account',

	description: 'Close your Mogomogo room. Without hostSessionId, the room is closed wherever it was opened.',

	errors: {
		mogomogoDisabled: {
			message: 'Mogomogo is not enabled on this server.',
			code: 'MOGOMOGO_DISABLED',
			id: '7d01988f-1de9-47cf-9ae7-276b7bdf6ad5',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		/** 省くと、どこで開いた部屋でも閉じる */
		hostSessionId: { type: 'string', minLength: 1, maxLength: 128 },
	},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private mogomogoService: MogomogoService,
	) {
		super(meta, paramDef, async (ps, me) => {
			if (!this.mogomogoService.isEnabled) throw new ApiError(meta.errors.mogomogoDisabled);

			await this.mogomogoService.closeRoom(me, ps.hostSessionId);
		});
	}
}
