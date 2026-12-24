/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import ms from 'ms';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MogomogoNotAllowedError, MogomogoService, MogomogoUnavailableError } from '@/core/MogomogoService.js';
import { ApiError } from '@/server/api/error.js';

export const meta = {
	tags: ['mogomogo'],

	requireCredential: true,
	kind: 'write:mogomogo',

	description: 'Start mogomogo-ing (sharing your sound in real time). Your existing mogomogo elsewhere is stopped.',

	// 回線が切り替わってつなぎ直すときにも呼ばれる
	limit: {
		duration: ms('1min'),
		max: 20,
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			sessionId: { type: 'string', optional: false, nullable: false },
			sessionDescription: {
				type: 'object',
				optional: false, nullable: false,
				properties: {
					type: { type: 'string', optional: false, nullable: false, enum: ['offer', 'answer'] },
					sdp: { type: 'string', optional: false, nullable: false },
				},
			},
		},
	},

	errors: {
		notAllowed: {
			message: 'You are not allowed to mogomogo.',
			code: 'MOGOMOGO_NOT_ALLOWED',
			id: '793f7b3a-2166-4cbe-b76a-ef261bf364fd',
		},
		mogomogoDisabled: {
			message: 'Mogomogo is not enabled on this server.',
			code: 'MOGOMOGO_DISABLED',
			id: '7d01988f-1de9-47cf-9ae7-276b7bdf6ad5',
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
		sdp: { type: 'string', minLength: 1, maxLength: 65536 },
		tracks: {
			type: 'array',
			minItems: 1,
			maxItems: 4,
			items: {
				type: 'object',
				properties: {
					trackName: { type: 'string', minLength: 1, maxLength: 256 },
					mid: { type: 'string', minLength: 1, maxLength: 64 },
				},
				required: ['trackName', 'mid'],
			},
		},
	},
	required: ['sdp', 'tracks'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private mogomogoService: MogomogoService,
	) {
		super(meta, paramDef, async (ps, me) => {
			if (!this.mogomogoService.isEnabled) throw new ApiError(meta.errors.mogomogoDisabled);

			try {
				return await this.mogomogoService.start(me, { sdp: ps.sdp, tracks: ps.tracks });
			} catch (err) {
				if (err instanceof MogomogoNotAllowedError) throw new ApiError(meta.errors.notAllowed);
				if (err instanceof MogomogoUnavailableError) throw new ApiError(meta.errors.mogomogoUnavailable);
				throw err;
			}
		});
	}
}
