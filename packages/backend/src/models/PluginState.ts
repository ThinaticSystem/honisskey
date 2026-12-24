/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Column, Entity, PrimaryColumn } from 'typeorm';

/** On/off and the admin's config values of one installed plugin */
@Entity('plugin_state')
export class MiPluginState {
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
}
