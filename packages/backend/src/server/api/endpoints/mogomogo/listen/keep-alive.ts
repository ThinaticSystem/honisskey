/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MogomogoService, MogomogoNoSuchListenerSessionError } from '@/core/MogomogoService.js';
import { ApiError } from '../../../error.js';

export const meta = {
	tags: ['mogomogo'],

	requireCredential: true,
	kind: 'write:account',

	description: 'Keep listening to a Mogomogo room.',

	limit: {
		duration: 1000 * 60,
		max: 60,
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			isRoomOpen: { type: 'boolean', optional: false, nullable: false },
			listenersCount: { type: 'integer', optional: false, nullable: false },
		},
	},

	errors: {
		mogomogoDisabled: {
			message: 'Mogomogo is not enabled on this server.',
			code: 'MOGOMOGO_DISABLED',
			id: '7d01988f-1de9-47cf-9ae7-276b7bdf6ad5',
		},
		noSuchListenerSession: {
			message: 'No such listener session.',
			code: 'NO_SUCH_LISTENER_SESSION',
			id: 'c98a5ad8-3219-4260-98dd-db5a416921d2',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		listenerSessionId: { type: 'string', minLength: 1, maxLength: 128 },
	},
	required: ['listenerSessionId'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private mogomogoService: MogomogoService,
	) {
		super(meta, paramDef, async (ps, me) => {
			if (!this.mogomogoService.isEnabled) throw new ApiError(meta.errors.mogomogoDisabled);

			try {
				return await this.mogomogoService.keepListenerAlive(ps.listenerSessionId);
			} catch (err) {
				if (err instanceof MogomogoNoSuchListenerSessionError) throw new ApiError(meta.errors.noSuchListenerSession);
				throw err;
			}
		});
	}
}
