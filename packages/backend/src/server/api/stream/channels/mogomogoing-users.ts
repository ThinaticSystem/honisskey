/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable, Scope, Inject } from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import { bindThis } from '@/decorators.js';
import type { GlobalEvents } from '@/core/GlobalEventService.js';
import { MogomogoService } from '@/core/MogomogoService.js';
import { DI } from '@/di-symbols.js';
import type { MiMeta } from '@/models/_.js';
import Channel, { type ChannelRequest } from '../channel.js';

/**
 * モゴモゴしているユーザーの出入り（始めた / やめた）を流す。
 * 自分をブロックしている人とミュートしている人が始めたことは流さない（mogomogo/users と同じ）。誰が聞き耳を立てているかは流さない。
 * やめたことは誰にでも流す（ブロックされる前から一覧に出ていたかもしれない。一覧にない人なら画面は無視する）
 */
@Injectable({ scope: Scope.TRANSIENT })
export class MogomogoingUsersChannel extends Channel {
	public readonly chName = 'mogomogoingUsers';
	public static shouldShare = true;
	public static requireCredential = false as const;

	constructor(
		@Inject(REQUEST)
		request: ChannelRequest,

		@Inject(DI.meta)
		private serverSettings: MiMeta,

		private mogomogoService: MogomogoService,
	) {
		super(request);
	}

	@bindThis
	public async init() {
		if (!this.mogomogoService.isEnabled) return false;
		this.subscriber.on('mogomogoingUsersStream', this.onEvent);
		return true;
	}

	@bindThis
	private async onEvent(data: GlobalEvents['mogomogoingUsers']['payload']) {
		if (data.type === 'startedForUser') {
			if (this.user == null || data.body.userId !== this.user.id) return;
			if (this.userIdsWhoMeMuting.has(data.body.user.id)) return;
			this.send('started', data.body.user);
			return;
		}
		if (data.type === 'started') {
			// ログインしていない人に投稿などを見せない設定なら、誰が始めたかも見せない（mogomogo/users と同じ）
			if (this.user == null && this.serverSettings.ugcVisibilityForVisitor === 'none') return;
			const userId = data.body.id;
			// 接続が持っているブロックの一覧（userIdsWhoBlockingMe）は10秒ごとにしか読み直されないので、
			// ブロックやブロックの解除の直後でも合うよう、その場で確かめる
			if (this.user != null && await this.mogomogoService.isBlocked(userId, this.user.id)) return;
			if (this.userIdsWhoMeMuting.has(userId)) return;
		}
		this.send(data.type, data.body);
	}

	@bindThis
	public dispose() {
		this.subscriber.off('mogomogoingUsersStream', this.onEvent);
	}
}
