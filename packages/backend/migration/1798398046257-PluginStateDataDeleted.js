/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class PluginStateDataDeleted1798398046257 {
	name = 'PluginStateDataDeleted1798398046257';

	async up(queryRunner) {
		await queryRunner.query('ALTER TABLE "plugin_state" ADD "dataDeleted" boolean NOT NULL DEFAULT false');
	}

	async down(queryRunner) {
		await queryRunner.query('ALTER TABLE "plugin_state" DROP COLUMN "dataDeleted"');
	}
}
