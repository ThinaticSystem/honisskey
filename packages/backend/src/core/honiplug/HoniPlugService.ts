/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import { resolve } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { permissions as kinds } from 'misskey-js';
import { DI } from '@/di-symbols.js';
import type { AccessTokensRepository, HoniPlugStatesRepository, MiHoniPlugState } from '@/models/_.js';
import type { MiUser } from '@/models/User.js';
import { ACHIEVEMENT_TYPES } from '@/models/UserProfile.js';
import type { Config } from '@/config.js';
import type Logger from '@/logger.js';
import { bindThis } from '@/decorators.js';
import { secureRndstr } from '@/misc/secure-rndstr.js';
import type { Packed } from '@/misc/json-schema.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { DEFAULT_POLICIES } from '@/core/RoleService.js';
import { isHoniPlugPermission, honiPlugPermission } from './permissions.js';
import { readPlugin, type HoniPlug } from './plugin.js';
import { addHoniPlugPolicies } from './policies.js';
import type { HoniPlugConfig } from './config.js';
import type { OnModuleInit } from '@nestjs/common';

export type HoniPlugStatus = {
	/** What is installed is what an admin approved. Nothing of the plugin runs without this */
	approved: boolean;
	enabled: boolean;
	config: HoniPlugConfig;
	/** Approved, enabled and configured */
	usable: boolean;
	dataId: string;
};

type StateChanges = Partial<Pick<MiHoniPlugState, 'enabled' | 'approvedDigest' | 'config' | 'order'>>;

export const pluginDataKey = (pluginId: string, dataId: string, key: string) => `honiplug:${pluginId}:${dataId}:${key}`;

@Injectable()
export class HoniPlugService implements OnModuleInit {
	private logger: Logger;
	public plugins = new Map<string, HoniPlug>();
	/** Why a plugin in the directory cannot be used */
	public errors = new Map<string, string>();

	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.redis)
		private redisClient: Redis.Redis,

		@Inject(DI.honiPlugStatesRepository)
		private honiPlugStatesRepository: HoniPlugStatesRepository,

		@Inject(DI.accessTokensRepository)
		private accessTokensRepository: AccessTokensRepository,

		private globalEventService: GlobalEventService,
		private moderationLogService: ModerationLogService,
		private loggerService: LoggerService,
	) {
		this.logger = this.loggerService.getLogger('honiplug');
	}

	@bindThis
	public onModuleInit() {
		const dir = process.env.HONIPLUG_PLUGINS_DIR ?? resolve(this.config.rootDir, 'honiplug-plugins');
		if (!fs.existsSync(dir)) return;

		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			if (!entry.isDirectory()) continue;

			try {
				this.plugins.set(entry.name, readPlugin(dir, entry.name));
			} catch (err) {
				this.errors.set(entry.name, (err as Error).message);
				this.logger.error(`Plugin "${entry.name}" cannot be used: ${(err as Error).message}`);
			}
		}

		// What plugins add is put into the lists of core, so that core needs no other place to look at
		for (const { id, manifest } of this.plugins.values()) {
			addHoniPlugPolicies(DEFAULT_POLICIES, manifest);
			addMissing(ACHIEVEMENT_TYPES, (manifest.achievements ?? []).map(({ name }) => `${id}:${name}`));
			addMissing(kinds, this.permissionsOf(manifest));
		}
	}

	/** Reads the database each time: a revocation by another process counts at once */
	@bindThis
	public async getStatus(plugin: HoniPlug): Promise<HoniPlugStatus> {
		return this.toStatus(plugin, await this.honiPlugStatesRepository.findOneBy({ id: plugin.id }));
	}

	private toStatus(plugin: HoniPlug, state: MiHoniPlugState | null): HoniPlugStatus {
		const approved = state?.approvedDigest === plugin.digest;
		const enabled = state?.enabled ?? false;
		const config = plugin.resolveConfig(state?.config ?? {});
		return { approved, enabled, config, usable: approved && enabled && config.error == null, dataId: state?.dataId ?? '' };
	}

	@bindThis
	public async getUsablePlugins(): Promise<{ plugin: HoniPlug; order: number }[]> {
		if (this.plugins.size === 0) return [];

		const states = await this.honiPlugStatesRepository.find({ order: { order: 'ASC', id: 'ASC' } });
		return states.flatMap(state => {
			const plugin = this.plugins.get(state.id);
			return plugin != null && this.toStatus(plugin, state).usable ? [{ plugin, order: state.order }] : [];
		});
	}

	@bindThis
	public async packClients(): Promise<Packed<'MetaDetailedOnly'>['honiPlugClients']> {
		return (await this.getUsablePlugins()).flatMap(({ plugin: { id, manifest, digest, texts }, order }) => manifest.client == null ? [] : [{
			id,
			version: manifest.version,
			digest,
			order,
			icon: manifest.icon ?? null,
			languages: Object.keys(texts),
			client: manifest.client,
			achievements: manifest.achievements ?? [],
			userSettings: manifest.userSettings ?? null,
		}]);
	}

	@bindThis
	public async packListForAdmin(getFailure: (id: string) => string | null): Promise<Packed<'HoniPlugForAdmin'>[]> {
		const states = new Map((await this.honiPlugStatesRepository.find()).map(state => [state.id, state]));
		const ids = new Set([...this.plugins.keys(), ...this.errors.keys(), ...states.keys()]);

		return [...ids].map(id => {
			const plugin = this.plugins.get(id);
			const row = states.get(id) ?? null;

			const [state, reason] = ((): [Packed<'HoniPlugForAdmin'>['state'], string | null] => {
				if (plugin == null) return this.errors.has(id) ? ['invalid', this.errors.get(id)!] : ['missing', null];

				const { approved, enabled, config } = this.toStatus(plugin, row);
				if (!approved) return [row?.approvedDigest == null ? 'unapproved' : 'changed', null];
				if (!enabled) return ['disabled', null];
				if (config.error != null) return ['unconfigured', config.error];
				if (getFailure(id) != null) return ['failed', getFailure(id)];
				return ['active', null];
			})();

			return {
				id,
				state,
				reason,
				manifest: plugin?.manifest ?? null,
				digest: plugin?.digest ?? null,
				texts: plugin?.texts ?? {},
				enabled: row?.enabled ?? false,
				config: row?.config ?? {},
				order: row?.order ?? 0,
			};
		}).sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
	}

	@bindThis
	public async update(id: string, changes: StateChanges, moderator: MiUser): Promise<void> {
		const before = await this.honiPlugStatesRepository.findOneBy({ id });

		if (changes.approvedDigest != null && before?.approvedDigest == null) {
			// What users allowed before a revocation, or for another plugin of this name, does not count for this one
			await this.accessTokensRepository.query(
				'UPDATE "access_token" SET "permission" = ARRAY(SELECT unnest("permission") EXCEPT SELECT unnest($1::varchar[])) WHERE "permission" && $1::varchar[]',
				[(['read', 'write', 'write:admin'] as const).map(kind => honiPlugPermission(kind, id))]);
		}

		if (before == null) await this.honiPlugStatesRepository.insert({ id, dataId: secureRndstr(16), ...changes });
		else await this.honiPlugStatesRepository.update({ id }, changes);

		await this.afterChange(id, before, await this.honiPlugStatesRepository.findOneByOrFail({ id }), moderator);
	}

	/** Forgets the approval, the settings and everything that the plugin stored. False when there is nothing */
	@bindThis
	public async deleteData(id: string, moderator: MiUser): Promise<boolean> {
		const before = await this.honiPlugStatesRepository.findOneBy({ id });
		if (before == null) return false;

		await this.honiPlugStatesRepository.delete({ id });

		const prefix = this.redisClient.options.keyPrefix ?? '';
		for await (const keys of this.redisClient.scanStream({ match: `${prefix}${pluginDataKey(id, before.dataId, '*')}` }) as AsyncIterable<string[]>) {
			if (keys.length > 0) await this.redisClient.unlink(keys.map(key => key.slice(prefix.length)));
		}

		await this.afterChange(id, before, null, moderator);
		return true;
	}

	private async afterChange(id: string, before: MiHoniPlugState | null, after: MiHoniPlugState | null, moderator: MiUser): Promise<void> {
		this.globalEventService.publishInternalEvent('honiPlugChanged', { id, revoked: after?.approvedDigest == null });
		if (before?.enabled && !after?.enabled) this.globalEventService.publishBroadcastStream('honiPlugDisabled', { id });
		await this.moderationLogService.log(moderator, 'updateHoniPlug', { pluginName: id, before, after });
	}

	//#region permissions

	private permissionsOf(manifest: Packed<'HoniPlugManifest'>): string[] {
		const permissions = Object.values(manifest.endpoints ?? {}).flatMap(({ permission }) => permission == null ? [] : [honiPlugPermission(permission, manifest.id)]);
		if (Object.values(manifest.channels ?? {}).some(channel => channel.requireCredential)) permissions.push(honiPlugPermission('read', manifest.id));
		return [...new Set(permissions)];
	}

	/** What a token can be allowed to do with the plugins that are in use now */
	@bindThis
	public async getPermissions(): Promise<{ permission: string; plugin: HoniPlug }[]> {
		return (await this.getUsablePlugins()).flatMap(({ plugin }) => this.permissionsOf(plugin.manifest).map(permission => ({ permission, plugin })));
	}

	/** Leaves out permissions of plugins that are not in use now */
	@bindThis
	public async filterPermissions(permissions: string[]): Promise<string[]> {
		if (!permissions.some(isHoniPlugPermission)) return permissions;

		const allowed = new Set((await this.getPermissions()).map(({ permission }) => permission));
		return permissions.filter(permission => !isHoniPlugPermission(permission) || allowed.has(permission));
	}

	//#endregion
}

/** The lists of core are typed as constant, but nothing copies them before this runs */
function addMissing(list: readonly string[], values: string[]): void {
	(list as string[]).push(...values.filter(value => !list.includes(value)));
}
