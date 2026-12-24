/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import ms from 'ms';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MogomogoNotAllowedError, MogomogoService, MogomogoNotMogomogoingError, MogomogoUnavailableError } from '@/core/MogomogoService.js';
import { ApiError } from '@/server/api/error.js';

export const meta = {
	tags: ['mogomogo'],

	requireCredential: true,
	kind: 'write:mogomogo',

	description: 'Start listening to a user who is mogomogo-ing. Nobody is told who is listening, and the listener is not recorded.',

	// 回線が切り替わってつなぎ直すときにも呼ばれる
	limit: {
		duration: ms('1min'),
		max: 60,
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			sessionId: { type: 'string', optional: false, nullable: false },
			tracks: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'object',
					optional: false, nullable: false,
					properties: {
						mid: { type: 'string', optional: false, nullable: false },
					},
				},
			},
			requiresImmediateRenegotiation: { type: 'boolean', optional: false, nullable: false },
			sessionDescription: {
				type: 'object',
				optional: false, nullable: true,
				properties: {
					type: { type: 'string', optional: false, nullable: false, enum: ['offer', 'answer'] },
					sdp: { type: 'string', optional: false, nullable: false },
				},
			},
		},
	},

	errors: {
		notAllowed: {
			message: 'You are not allowed to listen to mogomogo.',
			code: 'MOGOMOGO_LISTEN_NOT_ALLOWED',
			id: 'dcd93b87-9b35-46f6-9885-8b72127824a9',
		},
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
		mogomogoUnavailable: {
			message: 'The call server of mogomogo is not available now.',
			code: 'MOGOMOGO_UNAVAILABLE',
			id: 'e5f0c7a2-3b1d-4c8e-9f6a-2d7b4a1c9e30',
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
			if (!this.mogomogoService.isEnabled) throw new ApiError(meta.errors.mogomogoDisabled);

			try {
				return await this.mogomogoService.startListening(me, ps.userId);
			} catch (err) {
				if (err instanceof MogomogoNotAllowedError) throw new ApiError(meta.errors.notAllowed);
				if (err instanceof MogomogoNotMogomogoingError) throw new ApiError(meta.errors.notMogomogoing);
				if (err instanceof MogomogoUnavailableError) throw new ApiError(meta.errors.mogomogoUnavailable);
				throw err;
			}
		});
	}
}
