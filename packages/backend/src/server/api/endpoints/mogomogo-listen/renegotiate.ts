/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MogomogoService, MogomogoNoSuchListenSessionError } from '@/core/MogomogoService.js';
import { ApiError } from '../../error.js';

export const meta = {
	tags: ['mogomogo'],

	requireCredential: true,
	kind: 'write:account',

	description: 'Send the answer of the browser for the offer returned from mogomogo-listen/start.',

	limit: {
		duration: 1000 * 60,
		max: 30,
	},

	errors: {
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
		sdp: { type: 'string', minLength: 1, maxLength: 65536 },
	},
	required: ['sessionId', 'sdp'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private mogomogoService: MogomogoService,
	) {
		super(meta, paramDef, async (ps, me) => {
			if (!this.mogomogoService.isEnabled) throw new ApiError(meta.errors.mogomogoDisabled);

			try {
				await this.mogomogoService.renegotiateListening(ps.sessionId, ps.sdp);
			} catch (err) {
				if (err instanceof MogomogoNoSuchListenSessionError) throw new ApiError(meta.errors.noSuchListenSession);
				throw err;
			}
		});
	}
}
