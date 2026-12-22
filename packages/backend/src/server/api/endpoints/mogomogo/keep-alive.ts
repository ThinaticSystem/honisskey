/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MogomogoService, MogomogoNotMogomogoingError } from '@/core/MogomogoService.js';
import { ApiError } from '../../error.js';

export const meta = {
	tags: ['mogomogo'],

	requireCredential: true,
	kind: 'write:account',

	description: 'Keep mogomogo-ing. Returns the number of listeners (who they are is never exposed). Fails when your mogomogo has stopped or was started again elsewhere.',

	limit: {
		duration: 1000 * 60,
		max: 60,
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			listenersCount: { type: 'integer', optional: false, nullable: false },
		},
	},

	errors: {
		mogomogoDisabled: {
			message: 'Mogomogo is not enabled on this server.',
			code: 'MOGOMOGO_DISABLED',
			id: '7d01988f-1de9-47cf-9ae7-276b7bdf6ad5',
		},
		notMogomogoing: {
			message: 'The user is not mogomogo-ing.',
			code: 'NOT_MOGOMOGOING',
			id: 'bcadb055-a8ad-4d8a-ad2c-d96a0e42abe5',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		sessionId: { type: 'string', minLength: 1, maxLength: 128 },
	},
	required: ['sessionId'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private mogomogoService: MogomogoService,
	) {
		super(meta, paramDef, async (ps, me) => {
			if (!this.mogomogoService.isEnabled) throw new ApiError(meta.errors.mogomogoDisabled);

			try {
				return await this.mogomogoService.keepAlive(me, ps.sessionId);
			} catch (err) {
				if (err instanceof MogomogoNotMogomogoingError) throw new ApiError(meta.errors.notMogomogoing);
				throw err;
			}
		});
	}
}
