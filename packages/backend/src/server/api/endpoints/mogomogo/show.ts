/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MogomogoService } from '@/core/MogomogoService.js';
import { DI } from '@/di-symbols.js';
import type { MiMeta } from '@/models/_.js';

export const meta = {
	tags: ['mogomogo'],

	requireCredential: false,
	kind: 'read:mogomogo',

	// 一覧（mogomogo/users）に出ない人（ミュートしている人）でも、プロフィールからは聞けるようにするため
	description: 'Show whether a user is mogomogo-ing, also when the user is left out of mogomogo/users because you mute the user.',

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			isMogomogoing: { type: 'boolean', optional: false, nullable: false },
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
		@Inject(DI.meta)
		private serverSettings: MiMeta,

		private mogomogoService: MogomogoService,
	) {
		super(meta, paramDef, async (ps, me) => {
			// ログインしていない人に投稿などを見せない設定なら、モゴモゴしているかも見せない（users/show と同じ）
			if (me == null && this.serverSettings.ugcVisibilityForVisitor === 'none') return { isMogomogoing: false };
			return { isMogomogoing: await this.mogomogoService.isMogomogoing(ps.userId, me) };
		});
	}
}
