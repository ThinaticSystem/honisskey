/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The stream channel of a plugin (`<plugin id>:<channel>`). The host filters events for each viewer:
// visitor visibility, blocking (looked up when the event is delivered) and muting. A signed-in viewer also
// listens to the messages that are for them alone.

import { bindThis } from '@/decorators.js';
import type { MiMeta } from '@/models/Meta.js';
import type { CacheService } from '@/core/CacheService.js';
import type { PluginHostService } from '@/core/plugin-host/PluginHostService.js';
import type { JsonValue } from '@/misc/json-value.js';
import type { GlobalEvents } from '@/core/GlobalEventService.js';
import Channel, { type ChannelRequest } from './channel.js';

type PluginChannelSpec = NonNullable<ReturnType<PluginHostService['channel']>>;
type PluginStreamMessage = GlobalEvents['plugin']['payload'];

export class PluginStreamChannel extends Channel {
	public readonly chName: string;

	constructor(
		request: ChannelRequest,
		name: string,
		private readonly spec: PluginChannelSpec,
		private readonly pluginHostService: PluginHostService,
		private readonly serverSettings: MiMeta,
		private readonly cacheService: CacheService,
	) {
		super(request);
		this.chName = name;
	}

	@bindThis
	public async init() {
		if (!await this.pluginHostService.isUsable(this.spec.pluginId)) return false;
		this.subscriber.on(`pluginStream:${this.chName}`, this.onEvent);
		if (this.user != null) this.subscriber.on(`pluginStream:${this.chName}@${this.user.id}`, this.onEvent);
		return true;
	}

	/**
	 * Not by what the connection keeps of its blockers, which is up to 10 seconds old: a block or an unblock
	 * just made counts. For a message to one user the database is asked, as other processes' caches may be old.
	 */
	@bindThis
	private async blocks(blockerId: string, blockeeId: string, direct: boolean): Promise<boolean> {
		if (direct) return this.pluginHostService.blocksNow(blockerId, blockeeId);
		return (await this.cacheService.userBlockingCache.fetch(blockerId)).has(blockeeId);
	}

	@bindThis
	private async onEvent(data: PluginStreamMessage) {
		const filter = this.spec.events[data.type]?.filter;
		if (filter == null) return;
		const { subject, actor, to } = data.body;
		const direct = to !== null;
		if (direct && this.user?.id !== to) return;
		if (filter === 'subject') {
			if (subject == null) return;
			if (this.user == null && this.serverSettings.ugcVisibilityForVisitor === 'none') return;
			if (this.userIdsWhoMeMuting.has(subject)) return;
			if (this.user != null && await this.blocks(subject, this.user.id, direct)) return;
		}
		// Nor does a viewer get what someone on the other side of a block caused about a third user
		if (this.user != null && actor != null && actor !== this.user.id && (direct || (filter === 'subject' && actor !== subject))) {
			if (await this.blocks(actor, this.user.id, direct) || await this.blocks(this.user.id, actor, direct)) return;
		}
		this.send(data.type, data.body.body as JsonValue);
	}

	@bindThis
	public dispose() {
		this.subscriber.off(`pluginStream:${this.chName}`, this.onEvent);
		if (this.user != null) this.subscriber.off(`pluginStream:${this.chName}@${this.user.id}`, this.onEvent);
	}
}
