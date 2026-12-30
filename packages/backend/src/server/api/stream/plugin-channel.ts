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
import { pluginPermission } from '@/core/honiplug/manifest/permission-names.js';
import type { HoniPlugService } from '@/core/honiplug/HoniPlugService.js';
import type { JsonValue } from '@/misc/json-value.js';
import type { GlobalEvents } from '@/core/GlobalEventService.js';
import Channel, { type ChannelRequest } from './channel.js';

type PluginChannelSpec = NonNullable<ReturnType<HoniPlugService['channel']>>;
type PluginStreamMessage = GlobalEvents['plugin']['payload'];

export class PluginStreamChannel extends Channel {
	public readonly chName: string;
	private joined = false;
	private revoked = false;

	constructor(
		request: ChannelRequest,
		name: string,
		private readonly spec: PluginChannelSpec,
		private readonly honiplugService: HoniPlugService,
		private readonly serverSettings: MiMeta,
		private readonly cacheService: CacheService,
	) {
		super(request);
		this.chName = name;
	}

	@bindThis
	public async init() {
		// From before the reads below: a revocation that comes while they wait is not lost
		this.subscriber.on('internal', this.onInternal);
		if (!await this.honiplugService.isUsable(this.spec.pluginId)) return false;

		const { token } = this.connection;
		// The connection holds its token as it was when it was opened. A revocation and a new approval take the
		// permissions of the plugin from it, which only the database says
		if (token != null && this.spec.requireCredential && !await this.honiplugService.tokenHas(token.id, pluginPermission('read', this.spec.pluginId))) return false;
		if (this.revoked) return false;

		this.subscriber.on(`pluginStream:${this.chName}`, this.onEvent);
		if (this.user != null) this.subscriber.on(`pluginStream:${this.chName}@${this.user.id}`, this.onEvent);
		this.joined = true;
		return true;
	}

	/** A revocation ends the subscription: what was subscribed under an approval does not go on under the next */
	@bindThis
	private onInternal(data: GlobalEvents['internal']['payload']) {
		if (data.type !== 'honiPlugChanged' || data.body.name !== this.spec.pluginId) return;
		this.revoked = true;
		// While `init` still waits, it refuses the channel itself
		if (this.joined) this.connection.disconnectChannel(this.id);
	}

	/**
	 * A block or an unblock just made counts, so what the connection keeps of its blockers (up to 10 seconds
	 * old) does not decide by itself. For a message to one user the database is asked. For a message to everyone
	 * the cache of the blocker's blocks decides, and the database only when the connection's list still has a
	 * block that the cache does not: unblocked just now, or the cache of this process is old.
	 */
	@bindThis
	private async blocks(blockerId: string, blockeeId: string, direct: boolean): Promise<boolean> {
		if (direct) return this.honiplugService.blocksNow(blockerId, blockeeId);
		if ((await this.cacheService.userBlockingCache.fetch(blockerId)).has(blockeeId)) return true;
		return blockeeId === this.user?.id && this.userIdsWhoBlockingMe.has(blockerId) && await this.honiplugService.blocksNow(blockerId, blockeeId);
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
		this.subscriber.off('internal', this.onInternal);
		this.subscriber.off(`pluginStream:${this.chName}`, this.onEvent);
		if (this.user != null) this.subscriber.off(`pluginStream:${this.chName}@${this.user.id}`, this.onEvent);
	}
}
