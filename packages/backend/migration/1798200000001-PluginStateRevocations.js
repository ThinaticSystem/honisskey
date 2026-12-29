/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class PluginStateRevocations1798200000001 {
	name = 'PluginStateRevocations1798200000001';

	async up(queryRunner) {
		await queryRunner.query('ALTER TABLE "plugin_state" ADD "revocations" integer NOT NULL DEFAULT 0');
	}

	async down(queryRunner) {
		await queryRunner.query('ALTER TABLE "plugin_state" DROP COLUMN "revocations"');
	}
}
