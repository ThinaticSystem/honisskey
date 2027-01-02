/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Scope } from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import type { BlockingsRepository, MiMeta } from '@/models/_.js';
import type { GlobalEvents } from '@/core/GlobalEventService.js';
import type { JsonValue } from '@/misc/json-value.js';
import { CacheService } from '@/core/CacheService.js';
import { HoniPlugService } from '@/core/honiplug/HoniPlugService.js';
import { honiPlugPermission } from '@/core/honiplug/permissions.js';
import Channel, { type ChannelConstructor, type ChannelRequest } from '../channel.js';

@Injectable({ scope: Scope.TRANSIENT })
abstract class HoniPlugChannel extends Channel {
	public static shouldShare = true;
	protected abstract readonly pluginId: string;

	constructor(
		@Inject(REQUEST)
		request: ChannelRequest,

		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.blockingsRepository)
		private blockingsRepository: BlockingsRepository,

		private cacheService: CacheService,
		private honiPlugService: HoniPlugService,
	) {
		super(request);
	}

	@bindThis
	public async init(): Promise<boolean> {
		this.subscriber.on('internal', this.onInternalEvent);
		this.subscriber.on(`honiPlugStream:${this.chName}`, this.onEvent);
		if (this.user != null) this.subscriber.on(`honiPlugStream:${this.chName}@${this.user.id}`, this.onEventToMe);

		const plugin = this.honiPlugService.plugins.get(this.pluginId);
		return plugin != null && (await this.honiPlugService.getStatus(plugin)).usable;
	}

	@bindThis
	private onInternalEvent(data: GlobalEvents['internal']['payload']) {
		if (data.type === 'honiPlugChanged' && data.body.id === this.pluginId && data.body.revoked) this.connection.disconnectChannel(this.id);
	}

	@bindThis
	private async onEvent({ type, body }: GlobalEvents['honiPlug']['payload']) {
		if (await this.isHidden(body, async (blockerId, blockeeId) => (await this.cacheService.userBlockingCache.fetch(blockerId)).has(blockeeId))) return;
		this.send(type, body.body as JsonValue);
	}

	/** This can be about a block that was just made or removed, which the cache may not have yet */
	@bindThis
	private async onEventToMe({ type, body }: GlobalEvents['honiPlug']['payload']) {
		if (await this.isHidden(body, (blockerId, blockeeId) => this.blockingsRepository.existsBy({ blockerId, blockeeId }))) return;
		this.send(type, body.body as JsonValue);
	}

	private async isHidden(
		{ subject, actor }: GlobalEvents['honiPlug']['payload']['body'],
		blocks: (blockerId: string, blockeeId: string) => Promise<boolean>,
	): Promise<boolean> {
		if (this.user == null) return subject != null && this.meta.ugcVisibilityForVisitor === 'none';

		if (subject != null && (this.userIdsWhoMeMuting.has(subject) || await blocks(subject, this.user.id))) return true;
		// Nor what someone on the other side of a block caused
		return actor != null && actor !== this.user.id && (await blocks(actor, this.user.id) || await blocks(this.user.id, actor));
	}

	@bindThis
	public dispose() {
		this.subscriber.off('internal', this.onInternalEvent);
		this.subscriber.off(`honiPlugStream:${this.chName}`, this.onEvent);
		if (this.user != null) this.subscriber.off(`honiPlugStream:${this.chName}@${this.user.id}`, this.onEventToMe);
	}
}

/** The channel `<plugin id>:<channel>`, or null */
export function getHoniPlugChannel(name: string, { plugins }: HoniPlugService): ChannelConstructor<boolean> | null {
	const [pluginId, channel] = name.split(':');
	const declared = plugins.get(pluginId)?.manifest.server?.channels?.[channel];
	if (declared == null) return null;
	const requireCredential = declared.requireCredential ?? false;

	return class extends HoniPlugChannel {
		public readonly chName = name;
		protected readonly pluginId = pluginId;
		public static requireCredential = requireCredential;
		public static kind = requireCredential ? honiPlugPermission('read', pluginId) : null;
	} as ChannelConstructor<boolean>;
}
