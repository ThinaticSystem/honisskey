/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Column, Entity, PrimaryColumn } from 'typeorm';

/** Of one installed plugin: on/off, what the admin approved, the admin's config values and choices, and a halt */
@Entity('plugin_state')
export class MiHoniPlugState {
	@PrimaryColumn('varchar', {
		length: 32,
	})
	public name: string;

	@Column('boolean', {
		default: false,
	})
	public enabled: boolean;

	@Column('jsonb', {
		default: {},
	})
	public config: Record<string, any>;

	/** Digest of the declaration the admin approved when turning the plugin on; null: never turned on */
	@Column('varchar', {
		length: 64,
		nullable: true,
	})
	public approvedDigest: string | null;

	/** That declaration, to say what has changed since */
	@Column('jsonb', {
		nullable: true,
	})
	public approvedDeclaration: Record<string, any> | null;

	/** How often the approval was revoked. An approval reviewed before the last time is not written */
	@Column('integer', {
		default: 0,
	})
	public revocations: number;

	/** Since when the plugin is not run because it kept failing, for every process. Null: it is run */
	@Column('timestamp with time zone', {
		nullable: true,
	})
	public haltedAt: Date | null;

	@Column('varchar', {
		length: 1024,
		nullable: true,
	})
	public haltedReason: string | null;

	/** Of what was installed when it was halted (`haltKey`): another component or version is tried again */
	@Column('varchar', {
		length: 64,
		nullable: true,
	})
	public haltedKey: string | null;

	/** What the admin chose among what the manifest offers (`PluginPlacement`) */
	@Column('jsonb', {
		default: {},
	})
	public placement: Record<string, unknown>;

	/** The stored data was deleted and nothing was written since: the row stays for its number of revocations */
	@Column('boolean', {
		default: false,
	})
	public dataDeleted: boolean;
}
