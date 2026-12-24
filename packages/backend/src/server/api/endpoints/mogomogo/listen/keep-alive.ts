/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import ms from 'ms';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MogomogoNotAllowedError, MogomogoService, MogomogoNoSuchListenSessionError } from '@/core/MogomogoService.js';
import { ApiError } from '@/server/api/error.js';

export const meta = {
	tags: ['mogomogo'],

	requireCredential: true,
	kind: 'write:mogomogo',

	description: 'Keep listening. Returns whether the user is still mogomogo-ing, and the number of listeners.',

	// 聞き耳ごとに数秒〜数十秒おきに呼ばれる。何人にも同時に聞き耳を立てても足りるようにしておく
	limit: {
		duration: ms('1min'),
		max: 600,
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			isMogomogoing: { type: 'boolean', optional: false, nullable: false },
			listenersCount: { type: 'integer', optional: false, nullable: false },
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
		noSuchListenSession: {
			message: 'No such listen session.',
			code: 'NO_SUCH_LISTEN_SESSION',
			id: 'c98a5ad8-3219-4260-98dd-db5a416921d2',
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
				return await this.mogomogoService.keepListeningAlive(me, ps.sessionId);
			} catch (err) {
				if (err instanceof MogomogoNotAllowedError) throw new ApiError(meta.errors.notAllowed);
				if (err instanceof MogomogoNoSuchListenSessionError) throw new ApiError(meta.errors.noSuchListenSession);
				throw err;
			}
		});
	}
}
