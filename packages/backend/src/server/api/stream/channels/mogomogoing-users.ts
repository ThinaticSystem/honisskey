/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable, Scope, Inject } from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import { bindThis } from '@/decorators.js';
import type { GlobalEvents } from '@/core/GlobalEventService.js';
import { MogomogoService } from '@/core/MogomogoService.js';
import Channel, { type ChannelRequest } from '../channel.js';

/**
 * モゴモゴしているユーザーの出入り（始めた / やめた）を流す。
 * 自分をブロックしている人の出入りと、ミュートしている人が始めたことは流さない（mogomogo/users と同じ）。誰が聞き耳を立てているかは流さない
 */
@Injectable({ scope: Scope.TRANSIENT })
export class MogomogoingUsersChannel extends Channel {
	public readonly chName = 'mogomogoingUsers';
	public static shouldShare = true;
	public static requireCredential = false as const;

	constructor(
		@Inject(REQUEST)
		request: ChannelRequest,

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
		const userId = data.type === 'started' ? data.body.id : data.body.userId;
		if (this.userIdsWhoBlockingMe.has(userId)) return;
		// 接続が持っているブロックの一覧は10秒ごとにしか読み直されないので、ブロックした直後に始めても出さないよう、始めたときはその場で確かめる
		if (data.type === 'started' && this.user != null && await this.mogomogoService.isBlocked(userId, this.user.id)) return;
		// ミュートしている人が始めても一覧には出さない。やめたことは流す（ミュートする前から一覧に出ていたかもしれない）
		if (data.type === 'started' && this.userIdsWhoMeMuting.has(userId)) return;
		this.send(data.type, data.body);
	}

	@bindThis
	public dispose() {
		this.subscriber.off('mogomogoingUsersStream', this.onEvent);
	}
}
