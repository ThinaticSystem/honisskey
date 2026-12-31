/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity('honiplug_state')
export class MiHoniPlugState {
	@PrimaryColumn('varchar', {
		length: 32,
	})
	public id: string;

	@Column('boolean', {
		default: false,
	})
	public enabled: boolean;

	@Column('varchar', {
		length: 64, nullable: true,
		comment: 'The digest of the files that an admin approved.',
	})
	public approvedDigest: string | null;

	@Column('jsonb', {
		default: {},
	})
	public config: Record<string, any>;

	/** Where it comes among the plugins, in "More!", the settings and the control panel. An admin sorts them there. Equal ones go by their id */
	@Column('integer', {
		default: 0,
	})
	public order: number;

	/** Data in Redis is kept below this, so that nothing written late survives a deletion */
	@Column('varchar', {
		length: 16,
	})
	public dataId: string;
}
