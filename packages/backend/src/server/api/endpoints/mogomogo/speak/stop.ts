/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MogomogoService } from '@/core/MogomogoService.js';
import { ApiError } from '@/server/api/error.js';

export const meta = {
	tags: ['mogomogo'],

	requireCredential: true,
	kind: 'write:mogomogo',

	description: 'Stop mogomogo-ing. Without sessionId, your mogomogo is stopped wherever it was started.',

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
		/** 省くと、どこで始めたモゴモゴでも止める */
		sessionId: { type: 'string', minLength: 1, maxLength: 128 },
	},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private mogomogoService: MogomogoService,
	) {
		super(meta, paramDef, async (ps, me) => {
			// コントロールパネルで切られたあとも、やめる・畳むことはできる（残ったセッションを片付けるため）
			if (!this.mogomogoService.isConfigured) throw new ApiError(meta.errors.mogomogoDisabled);

			await this.mogomogoService.stop(me, ps.sessionId);
		});
	}
}
