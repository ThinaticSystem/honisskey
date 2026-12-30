/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class PluginStatePlacement1798200000003 {
	name = 'PluginStatePlacement1798200000003';

	async up(queryRunner) {
		await queryRunner.query('ALTER TABLE "plugin_state" ADD "placement" jsonb NOT NULL DEFAULT \'{}\'');
	}

	async down(queryRunner) {
		await queryRunner.query('ALTER TABLE "plugin_state" DROP COLUMN "placement"');
	}
}
