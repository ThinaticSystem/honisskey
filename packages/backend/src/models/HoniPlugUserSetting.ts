/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { id } from './util/id.js';
import { MiUser } from './User.js';

/** One user's settings of one plugin */
@Entity('plugin_user_setting')
export class MiHoniPlugUserSetting {
	@PrimaryColumn(id())
	public userId: MiUser['id'];

	@ManyToOne(() => MiUser, {
		onDelete: 'CASCADE',
	})
	@JoinColumn()
	public user: MiUser | null;

	@PrimaryColumn('varchar', {
		length: 32,
	})
	public plugin: string;

	@Column('jsonb', {
		default: {},
	})
	public value: Record<string, any>;
}
