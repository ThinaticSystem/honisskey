/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { In } from 'typeorm';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MogomogoService } from '@/core/MogomogoService.js';
import type { MiMeta, UsersRepository } from '@/models/_.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { CacheService } from '@/core/CacheService.js';
import { DI } from '@/di-symbols.js';

export const meta = {
	tags: ['mogomogo'],

	requireCredential: false,
	kind: 'read:mogomogo',

	// 一覧の行（アバター・名前・acct）とプレイヤーに要るだけなので UserLite を返す（reversi/invitations などと同じ）。
	// プロフィールのポップアップは users/show で詳細を取り直す
	description: 'List users who are mogomogo-ing, the most recently active first. Who is listening is never exposed.',

	res: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'object',
			optional: false, nullable: false,
			ref: 'UserLite',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
		offset: { type: 'integer', minimum: 0, maximum: 1000, default: 0 },
	},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.meta)
		private serverSettings: MiMeta,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		private userEntityService: UserEntityService,
		private cacheService: CacheService,
		private mogomogoService: MogomogoService,
	) {
		super(meta, paramDef, async (ps, me) => {
			// ログインしていない人に投稿などを見せない設定なら、誰がモゴモゴしているかも見せない（users/show と同じ）
			if (me == null && this.serverSettings.ugcVisibilityForVisitor === 'none') return [];

			const userIds = (await this.mogomogoService.getMogomogoingUserIds(ps.offset + ps.limit)).slice(ps.offset);
			if (userIds.length === 0) return [];

			// ブロックされている人と、ミュートしている人は一覧に出さない（ミュートしている人もプロフィールからは聞ける）
			const [blockers, mutees] = me
				? await Promise.all([this.cacheService.userBlockedCache.fetch(me.id), this.cacheService.userMutingsCache.fetch(me.id)])
				: [new Set<string>(), new Set<string>()];
			const users = await this.usersRepository.findBy({ id: In(userIds.filter(id => !blockers.has(id) && !mutees.has(id))), isSuspended: false });
			const packed = await this.userEntityService.packMany(users, me);
			// 開いた順（新しい順）に並べる
			return userIds.flatMap(id => packed.filter(user => user.id === id));
		});
	}
}
