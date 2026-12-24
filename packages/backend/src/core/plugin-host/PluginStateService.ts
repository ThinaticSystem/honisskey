/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What the host stores about plugins: on/off, the admin's config values and each user's settings.
// Read from the database every time, so that every process sees a change at once.

import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { PluginStatesRepository, PluginUserSettingsRepository } from '@/models/_.js';
import { bindThis } from '@/decorators.js';
import { installedPlugins, type PluginManifest } from './plugin-registry.js';
import { resolvePluginConfig, type ResolvedConfig } from './plugin-config.js';

export type PluginStatus = {
	enabled: boolean;
	adminConfig: Record<string, unknown>;
	config: ResolvedConfig;
	/** The config is valid and everything the manifest requires is set */
	configured: boolean;
	/** Configured and turned on */
	usable: boolean;
};

@Injectable()
export class PluginStateService {
	constructor(
		@Inject(DI.pluginStatesRepository)
		private pluginStatesRepository: PluginStatesRepository,

		@Inject(DI.pluginUserSettingsRepository)
		private pluginUserSettingsRepository: PluginUserSettingsRepository,
	) {
	}

	@bindThis
	public async status(manifest: PluginManifest): Promise<PluginStatus> {
		const state = await this.pluginStatesRepository.findOneBy({ name: manifest.id });
		const config = resolvePluginConfig(manifest, state?.config);
		const enabled = state?.enabled ?? false;
		const configured = config.ok && config.missing.length === 0;
		return { enabled, adminConfig: state?.config ?? {}, config, configured, usable: enabled && configured };
	}

	@bindThis
	public async update(name: string, changes: { enabled?: boolean; config?: Record<string, unknown> }): Promise<void> {
		const state = await this.pluginStatesRepository.findOneBy({ name });
		await this.pluginStatesRepository.upsert({
			name,
			enabled: changes.enabled ?? state?.enabled ?? false,
			config: changes.config ?? state?.config ?? {},
		}, ['name']);
	}

	@bindThis
	public async usablePluginIds(): Promise<string[]> {
		const statuses = await Promise.all(installedPlugins().map(async plugin =>
			plugin.manifest != null && (await this.status(plugin.manifest)).usable ? plugin.id : null));
		return statuses.filter(id => id != null);
	}

	/** Stored values on top of the defaults of the manifest's `userSettings` */
	@bindThis
	public async userSettings(userId: string, manifest: PluginManifest): Promise<Record<string, unknown>> {
		const stored = await this.pluginUserSettingsRepository.findOneBy({ userId, plugin: manifest.id });
		const properties = (manifest.userSettings?.properties ?? {}) as Record<string, { default?: unknown }>;
		const defaults = Object.fromEntries(Object.entries(properties).map(([key, field]) => [key, field.default]));
		return { ...defaults, ...stored?.value };
	}

	@bindThis
	public async updateUserSettings(userId: string, plugin: string, value: Record<string, unknown>): Promise<void> {
		await this.pluginUserSettingsRepository.upsert({ userId, plugin, value: value as never }, ['userId', 'plugin']);
	}

	@bindThis
	public async allUserSettings(userId: string): Promise<Record<string, Record<string, unknown>> | null> {
		const declaring = installedPlugins().flatMap(plugin => plugin.manifest?.userSettings != null ? [plugin.manifest] : []);
		if (declaring.length === 0) return null;
		return Object.fromEntries(await Promise.all(declaring.map(async manifest => [manifest.id, await this.userSettings(userId, manifest)] as const)));
	}
}
