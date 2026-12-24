/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import ms from 'ms';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MogomogoNotAllowedError, MogomogoService, MogomogoNotMogomogoingError, MogomogoReplacedError } from '@/core/MogomogoService.js';
import { ApiError } from '@/server/api/error.js';

export const meta = {
	tags: ['mogomogo'],

	requireCredential: true,
	kind: 'write:mogomogo',

	description: 'Keep mogomogo-ing. Returns the number of listeners (who they are is never exposed). Fails when your mogomogo has stopped (NOT_MOGOMOGOING) or was started again elsewhere (MOGOMOGO_REPLACED).',

	// 数秒〜数十秒ごとに呼ばれる。別のタブや端末で同時に使っても足りるようにしておく
	limit: {
		duration: ms('1min'),
		max: 300,
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			listenersCount: { type: 'integer', optional: false, nullable: false },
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
		notMogomogoing: {
			message: 'The user is not mogomogo-ing.',
			code: 'NOT_MOGOMOGOING',
			id: 'bcadb055-a8ad-4d8a-ad2c-d96a0e42abe5',
		},
		replaced: {
			message: 'Your mogomogo was started again elsewhere.',
			code: 'MOGOMOGO_REPLACED',
			id: '4a9d2e61-7c3b-4f05-8e1a-b6c2d9f30a17',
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
				if (err instanceof MogomogoNotAllowedError) throw new ApiError(meta.errors.notAllowed);
				if (err instanceof MogomogoNotMogomogoingError) throw new ApiError(meta.errors.notMogomogoing);
				if (err instanceof MogomogoReplacedError) throw new ApiError(meta.errors.replaced);
				throw err;
			}
		});
	}
}
