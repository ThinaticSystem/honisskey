/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class PluginStateHalt1798200000002 {
	name = 'PluginStateHalt1798200000002';

	async up(queryRunner) {
		await queryRunner.query('ALTER TABLE "plugin_state" ADD "haltedAt" TIMESTAMP WITH TIME ZONE');
		await queryRunner.query('ALTER TABLE "plugin_state" ADD "haltedReason" character varying(1024)');
		await queryRunner.query('ALTER TABLE "plugin_state" ADD "haltedKey" character varying(64)');
	}

	async down(queryRunner) {
		await queryRunner.query('ALTER TABLE "plugin_state" DROP COLUMN "haltedKey"');
		await queryRunner.query('ALTER TABLE "plugin_state" DROP COLUMN "haltedReason"');
		await queryRunner.query('ALTER TABLE "plugin_state" DROP COLUMN "haltedAt"');
	}
}
