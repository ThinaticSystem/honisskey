/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What the host stores about plugins: on/off, what the admin approved, the admin's config values and each
// user's settings. Read from the database every time, so that every process sees a change at once
// (except the list of active plugins used for role policies, which may lag by a few seconds).

import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { PluginStatesRepository, PluginUserSettingsRepository } from '@/models/_.js';
import { bindThis } from '@/decorators.js';
import { approvalSubject, bootEntryOf, changedFiles, changedParts, clientCodeAllowed, installedPlugins, setActivePluginProvider, type ApprovalSubject, type PluginBootEntry, type PluginClient, type PluginManifest } from './plugin-registry.js';
import { configDigestOf, resolvePluginConfig, type ResolvedConfig } from './plugin-config.js';
import { pickDeclared, type ValueSchema } from './plugin-schema.js';
import { inputProblem } from './plugin-budget.js';
import { validatorsOf } from './plugin-validators.js';
import { MiPluginState } from '@/models/PluginState.js';

/**
 * What an admin sends back to approve a plugin: the digest of what is declared, bound to the number of
 * revocations. A revocation so voids every review made before it, however late the approval arrives.
 */
export const reviewDigest = (declarationDigest: string, revocations: number): string => revocations === 0
	? declarationDigest
	: createHash('sha256').update(`${declarationDigest}\n${revocations}`).digest('hex');

/** Role policies are resolved very often; another process sees a change within this time */
const ACTIVE_CACHE_MS = 2000;

/** What a write replaced, read under the same lock as the write: each change is seen by one request only */
export type ReplacedState = { enabled: boolean; approvedDigest: string | null; config: Record<string, unknown> };

/** Not written: `revoked` since the review, or the stored config is not the one the request was made over */
export type StateWritten = { ok: true; before: ReplacedState } | { ok: false; why: 'revoked' | 'config' };

export type PluginStatus = {
	/** The admin's switch */
	enabled: boolean;
	/** `none`: never turned on. `changed`: the declaration is not the one the admin approved */
	approval: 'none' | 'approved' | 'changed';
	/** The parts of the declaration that differ from the approved one */
	changed: string[];
	/** The files of the screen and locale files that were added, removed or changed since the approval */
	changedFiles: string[];
	/** The admin approved what is installed now. Without this no code of the plugin runs */
	approved: boolean;
	/** Approved and turned on: its settings and policies are shown */
	active: boolean;
	adminConfig: Record<string, unknown>;
	config: ResolvedConfig;
	/** The config is valid and everything the manifest requires is set */
	configured: boolean;
	/** How often the approval was revoked (see `reviewDigest`) */
	revocations: number;
	/** `process.hrtime.bigint()` when the reading of this began: what the permit of it is counted from */
	readAt: bigint;
	/** Why this process could not run the plugin, or null */
	failure: string | null;
	/** Why the last start of this process failed while it is still tried again, or null. Nothing is refused for it */
	trouble: string | null;
	/** This process is starting the plugin: not yet known whether it can run */
	preparing: boolean;
	/** Active, configured and not known to fail: requests are accepted (and wait while it is preparing) */
	usable: boolean;
};

@Injectable()
export class PluginStateService {
	private failures = new Map<string, string>();
	private preparing = new Set<string>();
	private troubles = new Map<string, string>();
	private activeCache: { at: number; ids: Promise<ReadonlySet<string>> } | null = null;

	constructor(
		@Inject(DI.pluginStatesRepository)
		private pluginStatesRepository: PluginStatesRepository,

		@Inject(DI.pluginUserSettingsRepository)
		private pluginUserSettingsRepository: PluginUserSettingsRepository,
	) {
		setActivePluginProvider(this.activePluginIds);
	}

	/**
	 * From the database that is written to: a copy of it can still say what was revoked.
	 * A caller that finds no row has an empty state
	 */
	private async readState(name: string): Promise<MiPluginState | null> {
		const runner = this.pluginStatesRepository.manager.connection.createQueryRunner('master');
		try {
			return await runner.manager.findOneBy(MiPluginState, { name });
		} finally {
			await runner.release();
		}
	}

	@bindThis
	public async status(manifest: PluginManifest): Promise<PluginStatus> {
		const readAt = process.hrtime.bigint();
		const state = await this.readState(manifest.id);
		const enabled = state?.enabled ?? false;
		const subject = approvalSubject(manifest);
		const approval = state?.approvedDigest == null ? 'none' : state.approvedDigest === subject.digest ? 'approved' : 'changed';
		const approved = approval === 'approved';
		// Compiled here the first time this process sees an approval (at approval, or when the server starts), so
		// that no later request or save waits for it
		if (approved) validatorsOf(manifest);
		// NOTE: checking a config compiles the manifest's schema, which is only done for what an admin approved
		const config: ResolvedConfig = approved ? resolvePluginConfig(manifest, state?.config) : { ok: false, error: 'not approved' };
		const active = enabled && approved;
		const configured = config.ok && config.missing.length === 0;
		const failure = this.failures.get(manifest.id) ?? null;
		return {
			enabled, approval, approved, active, config, configured, failure,
			revocations: state?.revocations ?? 0,
			readAt,
			trouble: this.troubles.get(manifest.id) ?? null,
			preparing: this.preparing.has(manifest.id),
			changed: approval === 'changed' ? changedParts(state!.approvedDeclaration, subject.declaration) : [],
			changedFiles: approval === 'changed' ? changedFiles(state!.approvedDeclaration, subject.declaration) : [],
			adminConfig: state?.config ?? {},
			usable: active && configured && failure == null,
		};
	}

	/** A row is only ever added here, never removed, so that the writes below can be single `UPDATE`s */
	private async ensureRow(name: string): Promise<void> {
		await this.pluginStatesRepository.createQueryBuilder().insert().values({ name }).orIgnore().execute();
	}

	/** Of the stored admin values, also before anything was stored */
	@bindThis
	public async configDigest(name: string): Promise<string> {
		return configDigestOf((await this.pluginStatesRepository.findOneBy({ name }))?.config);
	}

	/**
	 * Writes the changed columns only, in one statement: a write never puts back what another one changed
	 * meanwhile. An approval is written only while the number of revocations is still `approve.revocations`
	 * (the one its review was checked against), and anything is written only while the stored config still has
	 * the mark `configDigest`, when one is given.
	 */
	@bindThis
	public async update(name: string, changes: { enabled?: boolean; config?: Record<string, unknown>; approve?: ApprovalSubject & { revocations: number }; configDigest?: string }): Promise<StateWritten> {
		const { enabled, config, approve, configDigest } = changes;
		await this.ensureRow(name);
		let expected: Record<string, unknown> | null = null;
		if (configDigest !== undefined) {
			expected = (await this.pluginStatesRepository.findOneByOrFail({ name })).config;
			if (configDigestOf(expected) !== configDigest) return { ok: false, why: 'config' };
		}
		const json = (value: unknown) => value === undefined || value === null ? null : JSON.stringify(value);
		// NOTE: raw SQL, as the values replaced have to come from the statement that replaces them
		const [before]: ReplacedState[] = await this.pluginStatesRepository.query(`
			WITH "before" AS (SELECT * FROM "plugin_state" WHERE "name" = $1 FOR UPDATE),
			"written" AS (
				UPDATE "plugin_state" AS "state" SET
					"enabled" = COALESCE($2::boolean, "state"."enabled"),
					"config" = COALESCE($3::jsonb, "state"."config"),
					"approvedDigest" = COALESCE($4, "state"."approvedDigest"),
					"approvedDeclaration" = COALESCE($5::jsonb, "state"."approvedDeclaration")
				FROM "before"
				WHERE "state"."name" = "before"."name"
					AND ($6::integer IS NULL OR "before"."revocations" = $6::integer)
					AND ($7::jsonb IS NULL OR "before"."config" = $7::jsonb)
				RETURNING "before"."enabled", "before"."approvedDigest", "before"."config"
			)
			SELECT * FROM "written"
		`, [name, enabled ?? null, json(config), approve?.digest ?? null, json(approve?.declaration), approve?.revocations ?? null, json(expected)]);
		this.activeCache = null;
		if (before !== undefined) return { ok: true, before };
		return { ok: false, why: approve !== undefined && await this.revocations(name) !== approve.revocations ? 'revoked' : 'config' };
	}

	/** Turns the plugin off and forgets the approval: nothing of it runs until an admin approves it again */
	@bindThis
	public async revoke(name: string): Promise<Pick<ReplacedState, 'enabled' | 'approvedDigest'> & { revocations: number }> {
		// Also without a stored state, so that an approval on its way is refused
		await this.ensureRow(name);
		const [before]: (ReplacedState & { revocations: number })[] = await this.pluginStatesRepository.query(`
			WITH "before" AS (SELECT * FROM "plugin_state" WHERE "name" = $1 FOR UPDATE),
			"written" AS (
				UPDATE "plugin_state" AS "state" SET "enabled" = false, "approvedDigest" = NULL, "approvedDeclaration" = NULL, "revocations" = "state"."revocations" + 1
				FROM "before"
				WHERE "state"."name" = "before"."name"
				RETURNING "before"."enabled", "before"."approvedDigest", "state"."revocations"
			)
			SELECT * FROM "written"
		`, [name]);
		this.activeCache = null;
		return before;
	}

	@bindThis
	public async revocations(name: string): Promise<number> {
		return (await this.readState(name))?.revocations ?? 0;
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

	@bindThis
	public setTrouble(name: string, reason: string | null): void {
		if (reason == null) this.troubles.delete(name);
		else this.troubles.set(name, reason);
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

	/**
	 * The plugins that `pluginClients` lists (approved ones with a screen), in its order, which is that of the
	 * directory names. A page path that an earlier one has is in `taken` instead of `pages` (compared as text:
	 * a path with an empty part is not loaded). A plugin that is turned off keeps its pages, so that the answer depends only
	 * on the names and the approvals: every process gives the same one, also one that could not run a plugin.
	 * `statusOf`: an answer that also says other things of a state passes the one it has read, so that they fit.
	 */
	@bindThis
	public async listedScreens(statusOf: (manifest: PluginManifest) => PluginStatus | Promise<PluginStatus> = this.status) {
		if (!clientCodeAllowed()) return [];
		const found = await Promise.all(installedPlugins().map(async ({ manifest }) => {
			if (manifest?.client == null) return null;
			const { approved, usable } = await statusOf(manifest);
			return approved ? { manifest, client: manifest.client, usable } : null;
		}));
		const holders = new Map<string, string>();
		return found.filter(screen => screen != null).map(screen => {
			const pages: NonNullable<PluginClient['pages']> = [];
			const taken: { path: string; by: string }[] = [];
			for (const page of screen.client.pages ?? []) {
				const by = holders.get(page.path);
				if (by === undefined) {
					holders.set(page.path, screen.manifest.id);
					pages.push(page);
				} else {
					taken.push({ path: page.path, by });
				}
			}
			return { ...screen, pages, taken };
		});
	}

	/**
	 * `pluginClients` of `meta`, for every visitor: the screens of the approved plugins. `off`: approved but
	 * not usable now. Plugins that are not approved are not named. Nothing at all when there is none, so that
	 * the documents of a server without plugins stay as they are.
	 */
	@bindThis
	public async pluginClientsMeta(): Promise<{ pluginClients?: PluginBootEntry[] }> {
		const entries = (await this.listedScreens()).map(({ manifest, client, usable, pages }) => ({ ...bootEntryOf(manifest, client, usable ? 'on' : 'off'), pages }));
		return entries.length > 0 ? { pluginClients: entries } : {};
	}

	/** Stored values on top of the defaults of the manifest's `userSettings` */
	@bindThis
	public async userSettings(userId: string, manifest: PluginManifest): Promise<Record<string, unknown>> {
		const stored = await this.pluginUserSettingsRepository.findOneBy({ userId, plugin: manifest.id });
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
