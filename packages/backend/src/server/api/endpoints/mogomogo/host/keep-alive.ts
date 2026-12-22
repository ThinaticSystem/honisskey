/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MogomogoService, MogomogoNoSuchRoomError } from '@/core/MogomogoService.js';
import { ApiError } from '../../../error.js';

export const meta = {
	tags: ['mogomogo'],

	requireCredential: true,
	kind: 'write:account',

	description: 'Keep your Mogomogo room open. Returns the number of listeners (who they are is never exposed). Fails when the room has been closed or opened again elsewhere.',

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
		noSuchRoom: {
			message: 'No such room.',
			code: 'NO_SUCH_ROOM',
			id: 'bcadb055-a8ad-4d8a-ad2c-d96a0e42abe5',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		hostSessionId: { type: 'string', minLength: 1, maxLength: 128 },
	},
	required: ['hostSessionId'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private mogomogoService: MogomogoService,
	) {
		super(meta, paramDef, async (ps, me) => {
			if (!this.mogomogoService.isEnabled) throw new ApiError(meta.errors.mogomogoDisabled);

			try {
				return await this.mogomogoService.keepRoomAlive(me, ps.hostSessionId);
			} catch (err) {
				if (err instanceof MogomogoNoSuchRoomError) throw new ApiError(meta.errors.noSuchRoom);
				throw err;
			}
		});
	}
}
