/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The stream channel of a plugin (`<plugin id>:<channel>`). The host filters events for each viewer:
// visitor visibility, blocking (checked again at send time) and muting.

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
		return true;
	}

	@bindThis
	private async onEvent(data: PluginStreamMessage) {
		const filter = this.spec.events[data.type]?.filter;
		if (filter == null) return;
		if (filter === 'subject') {
			const subject = data.body.subject;
			if (subject == null) return;
			if (this.user == null && this.serverSettings.ugcVisibilityForVisitor === 'none') return;
			if (this.userIdsWhoBlockingMe.has(subject) || this.userIdsWhoMeMuting.has(subject)) return;
			// NOTE: the connection reloads its block list only every 10 seconds
			if (this.user != null && (await this.cacheService.userBlockingCache.fetch(subject)).has(this.user.id)) return;
			// Nor does a viewer get what someone on the other side of a block caused about a third user
			const actor = data.body.actor;
			if (this.user != null && actor != null && actor !== subject && actor !== this.user.id) {
				if (this.userIdsWhoBlockingMe.has(actor) || (await this.cacheService.userBlockingCache.fetch(actor)).has(this.user.id)) return;
				if ((await this.cacheService.userBlockingCache.fetch(this.user.id)).has(actor)) return;
			}
		}
		this.send(data.type, data.body.body as JsonValue);
	}

	@bindThis
	public dispose() {
		this.subscriber.off(`pluginStream:${this.chName}`, this.onEvent);
	}
}
