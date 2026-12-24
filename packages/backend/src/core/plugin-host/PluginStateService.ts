/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What the host stores about plugins: on/off, what the admin approved, the admin's config values and each
// user's settings. Read from the database every time, so that every process sees a change at once
// (except the list of active plugins used for role policies, which may lag by a few seconds).

import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { PluginStatesRepository, PluginUserSettingsRepository } from '@/models/_.js';
import { bindThis } from '@/decorators.js';
import { approvalSubject, changedParts, installedPlugins, setActivePluginProvider, type ApprovalSubject, type PluginManifest } from './plugin-registry.js';
import { resolvePluginConfig, type ResolvedConfig } from './plugin-config.js';
import { pickDeclared, type ValueSchema } from './plugin-schema.js';
import _Ajv from 'ajv';

const Ajv = _Ajv.default;
const fieldValidators = new WeakMap<ValueSchema, (value: unknown) => boolean>();

/** Whether a stored value still fits what the manifest declares now */
function fits(field: ValueSchema, value: unknown): boolean {
	let validate = fieldValidators.get(field);
	if (validate == null) {
		const compiled = new Ajv({ strict: false }).compile(structuredClone(field) as Record<string, unknown>);
		validate = candidate => compiled(candidate) as boolean;
		fieldValidators.set(field, validate);
	}
	return validate(value);
}

/** Role policies are resolved very often; another process sees a change within this time */
const ACTIVE_CACHE_MS = 2000;

export type PluginStatus = {
	/** The admin's switch */
	enabled: boolean;
	/** `none`: never turned on. `changed`: the declaration is not the one the admin approved */
	approval: 'none' | 'approved' | 'changed';
	/** The parts of the declaration that differ from the approved one */
	changed: string[];
	/** The admin approved what is installed now. Without this no code of the plugin runs */
	approved: boolean;
	/** Approved and turned on: its settings and policies are shown */
	active: boolean;
	adminConfig: Record<string, unknown>;
	config: ResolvedConfig;
	/** The config is valid and everything the manifest requires is set */
	configured: boolean;
	/** Why this process could not run the plugin, or null */
	failure: string | null;
	/** This process is starting the plugin: not yet known whether it can run */
	preparing: boolean;
	/** Active, configured and not known to fail: requests are accepted (and wait while it is preparing) */
	usable: boolean;
};

@Injectable()
export class PluginStateService {
	private failures = new Map<string, string>();
	private preparing = new Set<string>();
	private activeCache: { at: number; ids: Promise<ReadonlySet<string>> } | null = null;

	constructor(
		@Inject(DI.pluginStatesRepository)
		private pluginStatesRepository: PluginStatesRepository,

		@Inject(DI.pluginUserSettingsRepository)
		private pluginUserSettingsRepository: PluginUserSettingsRepository,
	) {
		setActivePluginProvider(this.activePluginIds);
	}

	@bindThis
	public async status(manifest: PluginManifest): Promise<PluginStatus> {
		const state = await this.pluginStatesRepository.findOneBy({ name: manifest.id });
		const enabled = state?.enabled ?? false;
		const subject = approvalSubject(manifest);
		const approval = state?.approvedDigest == null ? 'none' : state.approvedDigest === subject.digest ? 'approved' : 'changed';
		const approved = approval === 'approved';
		// NOTE: checking a config compiles the manifest's schema, which is only done for what an admin approved
		const config: ResolvedConfig = approved ? resolvePluginConfig(manifest, state?.config) : { ok: false, error: 'not approved' };
		const active = enabled && approved;
		const configured = config.ok && config.missing.length === 0;
		const failure = this.failures.get(manifest.id) ?? null;
		return {
			enabled, approval, approved, active, config, configured, failure,
			preparing: this.preparing.has(manifest.id),
			changed: approval === 'changed' ? changedParts(state!.approvedDeclaration, subject.declaration) : [],
			adminConfig: state?.config ?? {},
			usable: active && configured && failure == null,
		};
	}

	@bindThis
	public async update(name: string, changes: { enabled?: boolean; config?: Record<string, unknown>; approve?: ApprovalSubject }): Promise<void> {
		const state = await this.pluginStatesRepository.findOneBy({ name });
		await this.pluginStatesRepository.upsert({
			name,
			enabled: changes.enabled ?? state?.enabled ?? false,
			config: changes.config ?? state?.config ?? {},
			approvedDigest: changes.approve?.digest ?? state?.approvedDigest ?? null,
			approvedDeclaration: (changes.approve?.declaration ?? state?.approvedDeclaration ?? null) as never,
		}, ['name']);
		this.activeCache = null;
	}

	/** Turns the plugin off and forgets the approval: nothing of it runs until an admin approves it again */
	@bindThis
	public async revoke(name: string): Promise<void> {
		await this.pluginStatesRepository.update({ name }, { enabled: false, approvedDigest: null, approvedDeclaration: null as never });
		this.activeCache = null;
	}

	/** Whether the admin's switch or approval of any process is stored for this name */
	@bindThis
	public async hasState(name: string): Promise<boolean> {
		return await this.pluginStatesRepository.existsBy({ name });
	}

	@bindThis
	public setPreparing(name: string, preparing: boolean): void {
		if (preparing) this.preparing.add(name);
		else this.preparing.delete(name);
	}

	@bindThis
	public setFailure(name: string, reason: string | null): void {
		if (reason == null) this.failures.delete(name);
		else this.failures.set(name, reason);
	}

	/** Approved and turned on */
	@bindThis
	public activePluginIds(): Promise<ReadonlySet<string>> {
		if (this.activeCache == null || Date.now() - this.activeCache.at > ACTIVE_CACHE_MS) {
			const ids = Promise.all(installedPlugins().map(async plugin =>
				plugin.manifest != null && (await this.status(plugin.manifest)).active ? plugin.id : null))
				.then(found => new Set(found.filter(id => id != null)));
			// A failed read is not kept
			ids.catch(() => this.activeCache = null);
			this.activeCache = { at: Date.now(), ids };
		}
		return this.activeCache.ids;
	}

	/** What clients are told they can use: usable and not still starting */
	@bindThis
	public async usablePluginIds(): Promise<string[]> {
		const statuses = await Promise.all(installedPlugins().map(async plugin => {
			const status = plugin.manifest == null ? null : await this.status(plugin.manifest);
			return status?.usable && !status.preparing ? plugin.id : null;
		}));
		return statuses.filter(id => id != null);
	}

	/** Stored values on top of the defaults of the manifest's `userSettings` */
	@bindThis
	public async userSettings(userId: string, manifest: PluginManifest): Promise<Record<string, unknown>> {
		const stored = await this.pluginUserSettingsRepository.findOneBy({ userId, plugin: manifest.id });
		const properties = (manifest.userSettings?.properties ?? {}) as Record<string, ValueSchema>;
		// Declared settings only: what an earlier version of the manifest stored is left out
		return Object.fromEntries(Object.entries(properties).map(([key, field]) => {
			const value = stored?.value != null && Object.hasOwn(stored.value, key) ? pickDeclared(field, (stored.value as Record<string, unknown>)[key]) : undefined;
			return [key, value !== undefined && fits(field, value) ? value : field.default];
		}));
	}

	@bindThis
	public async updateUserSettings(userId: string, plugin: string, value: Record<string, unknown>): Promise<void> {
		await this.pluginUserSettingsRepository.upsert({ userId, plugin, value: value as never }, ['userId', 'plugin']);
	}

	/** The settings of the active plugins that have any; undefined when there is none */
	@bindThis
	public async allUserSettings(userId: string): Promise<Record<string, Record<string, unknown>> | undefined> {
		const active = await this.activePluginIds();
		const declaring = installedPlugins().flatMap(plugin => active.has(plugin.id) && plugin.manifest?.userSettings != null ? [plugin.manifest] : []);
		if (declaring.length === 0) return undefined;
		return Object.fromEntries(await Promise.all(declaring.map(async manifest => [manifest.id, await this.userSettings(userId, manifest)] as const)));
	}
}
