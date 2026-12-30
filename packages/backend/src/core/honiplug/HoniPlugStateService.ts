/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What the host stores of each plugin: on/off, what the admin approved, the admin's config values and choices, and a
// halt. Read from the database every time, so that every process sees a change at once (except the list of active
// plugins used for role policies, which may lag by a few seconds).

import { Inject, Injectable } from '@nestjs/common';
import { DI } from '@/di-symbols.js';
import type { HoniPlugStatesRepository } from '@/models/_.js';
import type { Config } from '@/config.js';
import { bindThis } from '@/decorators.js';
import { setActivePluginProvider } from './active.js';
import { approvalSubject, changedFiles, changedParts, type ApprovalSubject } from './manifest/approval.js';
import { configDigestOf, resolvePluginConfig, type ResolvedConfig } from './manifest/config.js';
import { componentHash } from './manifest/files.js';
import type { PluginManifest } from './manifest/manifest.js';
import { permissionNamesOfPlugin } from './manifest/permission-names.js';
import { isOrdered, orderDigestOf, orderOf, placementDigestOf, type PluginPlacement } from './manifest/placement.js';
import { validatorsOf } from './manifest/validators.js';
import { sha256Of } from './misc/digest.js';
import { installedPlugins } from './registry.js';
import { RunStates } from './runtime/run-state.js';
import { MiHoniPlugState } from '@/models/HoniPlugState.js';
import type { EntityManager } from 'typeorm';

/**
 * What an admin sends back to approve a plugin: the digest of what is declared, bound to the number of
 * revocations. A revocation so voids every review made before it, however late the approval arrives.
 */
export const reviewDigest = (declarationDigest: string, revocations: number): string => revocations === 0
	? declarationDigest
	: sha256Of(`${declarationDigest}\n${revocations}`);

/** Role policies are resolved very often; another process sees a change within this time */
const ACTIVE_CACHE_MS = 2000;

/** What a revocation replaced, and how often the approval has been revoked with it */
export type Revoked = Pick<ReplacedState, 'enabled' | 'approvedDigest'> & { revocations: number };

/** What `update` writes: what is left out stays as it is */
export type StateChanges = {
	enabled?: boolean;
	config?: Record<string, unknown>;
	approve?: ApprovalSubject & { revocations: number };
	/** Of the stored config that the change was made over */
	configDigest?: string;
	/** `declared`: the digest of what the plugin has to be approved as */
	placement?: { value: PluginPlacement; declared: string; placementDigest?: string };
};

/** What a write replaced, read under the same lock as the write: each change is seen by one request only */
export type ReplacedState = {
	enabled: boolean;
	approvedDigest: string | null;
	config: Record<string, unknown>;
	placement: Record<string, unknown>;
};

/**
 * Not written: `revoked` since the review, the stored config or placement is not the one the request was made
 * over, or a placement was sent for a plugin that is not approved
 */
export type StateWritten = { ok: true; before: ReplacedState } | { ok: false; why: 'revoked' | 'config' | 'placement' | 'unapproved' };

/** A plugin of which a reorder wrote another position, and the ones it had and has */
export type Moved = { manifest: PluginManifest; before: number | undefined; after: number };

/**
 * Not written: the order is not the one the request was made over (`order`), or what was sent is not every plugin
 * there is to put in order, each once (`plugins`)
 */
export type Reordered = { ok: true; moved: Moved[] } | { ok: false; why: 'order' | 'plugins' };

/** A plugin that is not run because it kept failing */
export type Halt = { at: Date; reason: string };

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
	/** As stored: `effectivePlacement` says what of it counts */
	storedPlacement: Record<string, unknown>;
	config: ResolvedConfig;
	/** The config is valid and everything the manifest requires is set */
	configured: boolean;

	/** How often the approval was revoked (see `reviewDigest`) */
	revocations: number;
	/** `process.hrtime.bigint()` when the reading of this began: what the permit of it is counted from */
	readAt: bigint;

	/** Why the plugin cannot run, or null: because it is halted, or because this process could not run it */
	failure: string | null;
	/** Halted for every process, or for this one until it can be stored */
	halted: Halt | null;
	/** Why the last start of this process failed while it is still tried again, or null. Nothing is refused for it */
	trouble: string | null;
	/** Since when this process has `failure` or `trouble`, or null */
	since: Date | null;

	/** This process is starting the plugin: not yet known whether it can run */
	preparing: boolean;

	/** Active, configured and not known to fail: requests are accepted (and wait while it is preparing) */
	usable: boolean;
};

const isApprovedAs = (state: MiHoniPlugState, manifest: PluginManifest): boolean => state.approvedDigest === approvalSubject(manifest).digest;

@Injectable()
export class HoniPlugStateService {
	/** What this process has seen of running each plugin: a part of its status */
	public readonly runStates = new RunStates();
	/** Halts of this process that are not stored yet */
	private unstored = new Map<string, Halt & { key: string }>();
	private activeCache: { at: number; ids: Promise<ReadonlySet<string>> } | null = null;

	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.honiPlugStatesRepository)
		private honiPlugStatesRepository: HoniPlugStatesRepository,
	) {
		setActivePluginProvider(this.activePluginIds);
	}

	@bindThis
	public async status(manifest: PluginManifest): Promise<PluginStatus> {
		const readAt = process.hrtime.bigint();
		const state = await this.readState(manifest.id);

		const enabled = state?.enabled ?? false;
		const subject = approvalSubject(manifest);
		const approval = state?.approvedDigest == null ? 'none' : isApprovedAs(state, manifest) ? 'approved' : 'changed';
		const approved = approval === 'approved';

		// Compiled here the first time this process sees an approval (at approval, or when the server starts), so
		// that no later request or save waits for it
		if (approved) validatorsOf(manifest);

		// NOTE: checking a config compiles the manifest's schema, which is only done for what an admin approved
		const config: ResolvedConfig = approved ? resolvePluginConfig(manifest, state?.config) : { ok: false, error: 'not approved' };

		const active = enabled && approved;
		const configured = config.ok && config.missing.length === 0;

		// Only of what was installed when it was halted
		const key = manifest.component == null ? null : this.haltKey(manifest);
		const unstored = this.unstored.get(manifest.id);
		const halted: Halt | null = key === null ? null
			: state?.haltedAt != null && state.haltedKey === key ? { at: state.haltedAt, reason: state.haltedReason ?? '' }
			: unstored?.key === key ? { at: unstored.at, reason: unstored.reason }
			: null;

		const run = this.runStates.of(manifest.id);
		const failure = halted !== null ? `halted after repeated failures: ${halted.reason}` : run.failure;

		return {
			enabled,
			approval,
			approved,
			active,
			config,
			configured,
			failure,
			halted,
			since: halted?.at ?? run.since,
			revocations: state?.revocations ?? 0,
			readAt,
			trouble: run.trouble,
			preparing: run.preparing,
			changed: approval === 'changed' ? changedParts(state!.approvedDeclaration, subject.declaration) : [],
			changedFiles: approval === 'changed' ? changedFiles(state!.approvedDeclaration, subject.declaration) : [],
			adminConfig: state?.config ?? {},
			storedPlacement: state?.placement ?? {},
			usable: active && configured && failure == null,
		};
	}

	/** Whether the admin's switch or approval of any process is stored for this name */
	@bindThis
	public async hasState(name: string): Promise<boolean> {
		return await this.honiPlugStatesRepository.existsBy({ name });
	}

	/** The names that anything is stored for, installed or not */
	@bindThis
	public async namesWithData(): Promise<string[]> {
		const rows: { name: string }[] = await this.honiPlugStatesRepository.query(
			'SELECT "name" FROM "plugin_state" WHERE NOT "dataDeleted" UNION SELECT "plugin" FROM "plugin_user_setting" ORDER BY "name"',
		);
		return rows.map(row => row.name);
	}

	@bindThis
	public async revocations(name: string): Promise<number> {
		return (await this.readState(name))?.revocations ?? 0;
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

	/** Whether a token has this permission now */
	@bindThis
	public async tokenHas(tokenId: string, permission: string): Promise<boolean> {
		const found: unknown[] = await this.honiPlugStatesRepository.query(
			'SELECT 1 FROM "access_token" WHERE "id" = $1 AND $2 = ANY("permission")',
			[tokenId, permission],
		);
		return found.length > 0;
	}

	/** Of the stored admin values, also before anything was stored */
	@bindThis
	public async configDigest(name: string): Promise<string> {
		return configDigestOf((await this.honiPlugStatesRepository.findOneBy({ name }))?.config);
	}

	/** Of what is stored as chosen, also before anything was */
	@bindThis
	public async placementDigest(name: string): Promise<string> {
		return placementDigestOf((await this.honiPlugStatesRepository.findOneBy({ name }))?.placement);
	}

	/**
	 * Writes the changed columns only, in one statement: a write never puts back what another one changed
	 * meanwhile. An approval is written only while the number of revocations is still `approve.revocations`
	 * (the one its review was checked against), and anything is written only while the stored config still has
	 * the mark `configDigest`, when one is given. A `placement` is written only for a plugin that is approved
	 * as `declared` (or is approved by this write), and while the stored one has the mark `placementDigest`.
	 * The stored `order` is kept: it is not part of what is written here, nor of the mark (see `reorder`).
	 *
	 * An approval of a plugin that has none (never approved, or revoked) takes the permissions of the plugin from
	 * every token, in the same statement: what a token was given before a revocation does not count after it, also
	 * when another plugin is installed under the id. An approval over an approval (an update) leaves them.
	 */
	@bindThis
	public async update(name: string, changes: StateChanges): Promise<StateWritten> {
		const { enabled, config, approve, configDigest, placement } = changes;
		await this.ensureRow(name);

		let expectedConfig: Record<string, unknown> | null = null;
		let expectedPlacement: Record<string, unknown> | null = null;
		if (configDigest !== undefined || placement?.placementDigest !== undefined) {
			const stored = await this.honiPlugStatesRepository.findOneByOrFail({ name });
			if (configDigest !== undefined) {
				if (configDigestOf(stored.config) !== configDigest) return { ok: false, why: 'config' };
				expectedConfig = stored.config;
			}
			if (placement?.placementDigest !== undefined) {
				if (placementDigestOf(stored.placement) !== placement.placementDigest) return { ok: false, why: 'placement' };
				expectedPlacement = stored.placement;
			}
		}

		const approvedAs = placement !== undefined && approve === undefined ? placement.declared : null;
		const json = (value: unknown) => value === undefined || value === null ? null : JSON.stringify(value);

		// NOTE: raw SQL, as the values replaced have to come from the statement that replaces them
		const [before]: ReplacedState[] = await this.honiPlugStatesRepository.query(`
			WITH "before" AS (SELECT * FROM "plugin_state" WHERE "name" = $1 FOR UPDATE),
			"written" AS (
				UPDATE "plugin_state" AS "state" SET
					"enabled" = COALESCE($2::boolean, "state"."enabled"),
					"config" = COALESCE($3::jsonb, "state"."config"),
					"approvedDigest" = COALESCE($4, "state"."approvedDigest"),
					"approvedDeclaration" = COALESCE($5::jsonb, "state"."approvedDeclaration"),
					-- The stored order stays as it is
					"placement" = COALESCE($8::jsonb || jsonb_strip_nulls(jsonb_build_object('order', "state"."placement"->'order')), "state"."placement"),
					"dataDeleted" = false
				FROM "before"
				WHERE "state"."name" = "before"."name"
					AND ($6::integer IS NULL OR "before"."revocations" = $6::integer)
					AND ($7::jsonb IS NULL OR "before"."config" = $7::jsonb)
					AND ($9::jsonb IS NULL OR "before"."placement" - 'order' = $9::jsonb - 'order')
					AND ($10::varchar IS NULL OR "before"."approvedDigest" = $10::varchar)
				RETURNING "before"."enabled", "before"."approvedDigest", "before"."config", "before"."placement"
			),
			"forgotten" AS (
				UPDATE "access_token" SET "permission" = ARRAY(SELECT "held" FROM unnest("permission") AS "held" WHERE "held" <> ALL($11::varchar[]))
				FROM "written"
				WHERE "written"."approvedDigest" IS NULL AND $4::varchar IS NOT NULL AND "access_token"."permission" && $11::varchar[]
			)
			SELECT * FROM "written"
		`, [
			name,
			enabled ?? null,
			json(config),
			approve?.digest ?? null,
			json(approve?.declaration),
			approve?.revocations ?? null,
			json(expectedConfig),
			json(placement?.value),
			json(expectedPlacement),
			approvedAs,
			permissionNamesOfPlugin(name),
		]);

		this.activeCache = null;
		if (before !== undefined) return { ok: true, before };

		if (approve !== undefined && await this.revocations(name) !== approve.revocations) return { ok: false, why: 'revoked' };
		if (placement === undefined) return { ok: false, why: 'config' };

		const now = await this.readState(name);
		if (approvedAs !== null && now?.approvedDigest !== approvedAs) return { ok: false, why: 'unapproved' };
		if (expectedPlacement !== null && placementDigestOf(now?.placement) !== placement.placementDigest) return { ok: false, why: 'placement' };
		return { ok: false, why: 'config' };
	}

	/**
	 * Puts every approved plugin that declares a navigation item in the order of `ids`, while the order still has
	 * the mark `orderDigest` of the list. In one transaction: all of it is written, or nothing. The rows are locked
	 * in the order of their names, so that of two requests over one mark one waits and is then refused
	 */
	@bindThis
	public async reorder(ids: readonly string[], orderDigest: string): Promise<Reordered> {
		const declared = installedPlugins().flatMap(({ manifest }) => manifest != null && isOrdered(manifest) ? [manifest] : []);

		return await this.honiPlugStatesRepository.manager.transaction(async (manager): Promise<Reordered> => {
			const rows: MiHoniPlugState[] = await manager.query(
				'SELECT * FROM "plugin_state" WHERE "name" = ANY($1) ORDER BY "name" FOR UPDATE',
				[declared.map(manifest => manifest.id)],
			);
			const ordered = declared.flatMap(manifest => {
				const row = rows.find(state => state.name === manifest.id);
				return row !== undefined && isApprovedAs(row, manifest) ? [{ manifest, stored: row.placement }] : [];
			});
			if (orderDigestOf(ordered) !== orderDigest) return { ok: false, why: 'order' };

			const byId = new Map(ordered.map(plugin => [plugin.manifest.id, plugin]));
			if (ids.length !== byId.size || new Set(ids).size !== byId.size || !ids.every(id => byId.has(id))) return { ok: false, why: 'plugins' };

			const moved: Moved[] = [];
			for (const [after, id] of ids.entries()) {
				const { manifest, stored } = byId.get(id)!;
				const before = orderOf(manifest, stored);
				if (before === after) continue;
				await manager.query(
					'UPDATE "plugin_state" SET "placement" = "placement" || jsonb_build_object(\'order\', $2::integer) WHERE "name" = $1',
					[id, after],
				);
				moved.push({ manifest, before, after });
			}

			return { ok: true, moved };
		});
	}

	/**
	 * Turns the plugin off and forgets the approval: nothing of it runs until an admin approves it again.
	 * `onlyIfOff`: writes nothing and gives nothing while the admin's switch is on
	 */
	@bindThis
	public async revoke(name: string, onlyIfOff = false): Promise<Revoked | undefined> {
		// Also without a stored state, so that an approval on its way is refused
		await this.ensureRow(name);

		const [before]: Revoked[] = await this.honiPlugStatesRepository.query(`
			WITH "before" AS (SELECT * FROM "plugin_state" WHERE "name" = $1 FOR UPDATE),
			"written" AS (
				UPDATE "plugin_state" AS "state" SET "enabled" = false, "approvedDigest" = NULL, "approvedDeclaration" = NULL, "revocations" = "state"."revocations" + 1,
					"haltedAt" = NULL, "haltedReason" = NULL, "haltedKey" = NULL, "dataDeleted" = false
				FROM "before"
				WHERE "state"."name" = "before"."name" AND NOT ($2::boolean AND "before"."enabled")
				RETURNING "before"."enabled", "before"."approvedDigest", "state"."revocations"
			)
			SELECT * FROM "written"
		`, [name, onlyIfOff]);

		this.activeCache = null;
		return before;
	}

	/**
	 * Forgets what is stored of a plugin that was just revoked (`revocations`): its settings and choices. The row
	 * stays, as the processes that run the plugin compare with its number of revocations. A row that was approved
	 * meanwhile is left as it is
	 */
	@bindThis
	public async deleteData(name: string, revocations: number): Promise<void> {
		await this.honiPlugStatesRepository.query(
			'UPDATE "plugin_state" SET "config" = \'{}\', "placement" = \'{}\', "dataDeleted" = true WHERE "name" = $1 AND "revocations" = $2 AND "approvedDigest" IS NULL',
			[name, revocations]);
		this.activeCache = null;
	}

	/**
	 * Runs `write` in one transaction, with those of the plugins that are active and how often each has been revoked.
	 * Until what it wrote is stored, turning them on or off, approving and revoking wait: the rows are locked, in the
	 * order of their names. Without plugins nothing is locked
	 */
	@bindThis
	public async whileUnchanged<TValue>(
		manifests: readonly PluginManifest[],
		write: (active: { manifest: PluginManifest; revocations: number }[], manager: EntityManager) => Promise<TValue>,
	): Promise<TValue> {
		if (manifests.length === 0) return await write([], this.honiPlugStatesRepository.manager);

		return await this.honiPlugStatesRepository.manager.transaction(async manager => {
			const states: MiHoniPlugState[] = await manager.query(
				'SELECT * FROM "plugin_state" WHERE "name" = ANY($1) ORDER BY "name" FOR SHARE',
				[manifests.map(manifest => manifest.id)],
			);

			return await write(manifests.flatMap(manifest => {
				const state = states.find(row => row.name === manifest.id);
				return state?.enabled && isApprovedAs(state, manifest) ? [{ manifest, revocations: state.revocations }] : [];
			}), manager);
		});
	}

	//#region Halts

	/** Halts in this process at once. `storeHalt` then tells the others */
	@bindThis
	public holdHalt(manifest: PluginManifest, reason: string): void {
		this.unstored.set(manifest.id, { at: new Date(), reason, key: this.haltKey(manifest) });
	}

	/** Whether a halt of this process still waits to be stored */
	@bindThis
	public haltWaits(name: string): boolean {
		return this.unstored.has(name);
	}

	/**
	 * Stores what `holdHalt` holds, in one statement that writes only while nothing is stored yet: true for the one
	 * process that did. Rejects when the database cannot be written, and then it is still held
	 */
	@bindThis
	public async storeHalt(name: string): Promise<boolean> {
		const halt = this.unstored.get(name);
		if (halt === undefined) return false;

		await this.ensureRow(name);
		const written: unknown[] = await this.honiPlugStatesRepository.query(`
			WITH "written" AS (
				UPDATE "plugin_state" SET "haltedAt" = $2, "haltedReason" = $3, "haltedKey" = $4
				WHERE "name" = $1 AND "approvedDigest" IS NOT NULL AND ("haltedAt" IS NULL OR "haltedKey" IS DISTINCT FROM $4)
				RETURNING "name"
			)
			SELECT * FROM "written"
		`, [name, halt.at, halt.reason, halt.key]);

		// Unless it was forgotten meanwhile, or held again for something else
		if (this.unstored.get(name) === halt) this.unstored.delete(name);

		return written.length > 0;
	}

	/** Forgets a halt, stored or held */
	@bindThis
	public async clearHalt(name: string): Promise<void> {
		this.unstored.delete(name);
		await this.honiPlugStatesRepository.update({ name }, { haltedAt: null, haltedReason: null, haltedKey: null });
	}

	/** Drops a halt that was only held, when the database has its own answer */
	@bindThis
	public dropHeldHalt(name: string): void {
		this.unstored.delete(name);
	}

	//#endregion

	/** Asks the database for one short answer */
	@bindThis
	public async probe(): Promise<void> {
		const runner = this.honiPlugStatesRepository.manager.connection.createQueryRunner('master');
		try {
			await runner.query('SELECT 1');
		} finally {
			await runner.release();
		}
	}

	/**
	 * From the database that is written to: a copy of it can still say what was revoked.
	 * A caller that finds no row has an empty state
	 */
	private async readState(name: string): Promise<MiHoniPlugState | null> {
		const runner = this.honiPlugStatesRepository.manager.connection.createQueryRunner('master');
		try {
			return await runner.manager.findOneBy(MiHoniPlugState, { name });
		} finally {
			await runner.release();
		}
	}

	/** A row is only ever added here, never removed, so that the writes below can be single `UPDATE`s */
	private async ensureRow(name: string): Promise<void> {
		await this.honiPlugStatesRepository.createQueryBuilder().insert().values({ name }).orIgnore().execute();
	}

	/** What a halt is of: the component, the version of the plugin and the version of the server */
	private haltKey(manifest: PluginManifest): string {
		return sha256Of(`${componentHash(manifest)}\n${manifest.version}\n${this.config.version}`);
	}
}
