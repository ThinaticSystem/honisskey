/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What each user has set for a plugin, of the settings that its manifest declares for users

import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { HoniPlugUserSettingsRepository } from '@/models/_.js';
import { bindThis } from '@/decorators.js';
import type { PluginManifest } from './manifest/manifest.js';
import { validatorsOf } from './manifest/validators.js';
import { pickDeclared, type ValueSchema } from './manifest/value-schema.js';
import { inputProblem } from './misc/measure.js';
import { HoniPlugStateService } from './HoniPlugStateService.js';
import { installedPlugins } from './registry.js';

@Injectable()
export class HoniPlugUserSettingService {
	constructor(
		@Inject(DI.honiPlugUserSettingsRepository)
		private honiPlugUserSettingsRepository: HoniPlugUserSettingsRepository,

		private honiPlugStateService: HoniPlugStateService,
	) {
	}

	/** Stored values on top of the defaults of the manifest's `userSettings` */
	@bindThis
	public async get(userId: string, manifest: PluginManifest): Promise<Record<string, unknown>> {
		const stored = await this.honiPlugUserSettingsRepository.findOneBy({ userId, plugin: manifest.id });
		const properties = (manifest.userSettings?.properties ?? {}) as Record<string, ValueSchema>;
		const built = validatorsOf(manifest);

		// What was stored before there was a budget is not read when it is over it
		const storedValue = stored?.value != null && inputProblem(stored.value) == null ? stored.value as Record<string, unknown> : null;

		// Declared settings only: what an earlier version of the manifest stored is left out
		return Object.fromEntries(Object.entries(properties).map(([key, field]) => {
			const value = storedValue != null && Object.hasOwn(storedValue, key) ? pickDeclared(field, storedValue[key]) : undefined;
			const fits = value !== undefined && built.ok && built.validators.userSettingField(key, value);
			return [key, fits ? value : field.default];
		}));
	}

	@bindThis
	public async update(userId: string, plugin: string, value: Record<string, unknown>): Promise<void> {
		await this.honiPlugUserSettingsRepository.upsert({ userId, plugin, value: value as never }, ['userId', 'plugin']);
	}

	/** The settings of the active plugins that have any; undefined when there is none */
	@bindThis
	public async getAll(userId: string): Promise<Record<string, Record<string, unknown>> | undefined> {
		const active = await this.honiPlugStateService.activePluginIds();
		const declaring = installedPlugins().flatMap(plugin => active.has(plugin.id) && plugin.manifest?.userSettings != null ? [plugin.manifest] : []);
		if (declaring.length === 0) return undefined;
		return Object.fromEntries(await Promise.all(declaring.map(async manifest => [manifest.id, await this.get(userId, manifest)] as const)));
	}

	/** Forgets what every user has set for a plugin */
	@bindThis
	public async deleteAll(plugin: string): Promise<void> {
		await this.honiPlugUserSettingsRepository.delete({ plugin });
	}
}
