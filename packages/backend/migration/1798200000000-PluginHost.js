/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class PluginHost1798200000000 {
	name = 'PluginHost1798200000000';

	async up(queryRunner) {
		await queryRunner.query(`CREATE TABLE "plugin_state" ("name" character varying(32) NOT NULL, "enabled" boolean NOT NULL DEFAULT false, "config" jsonb NOT NULL DEFAULT '{}', "approvedDigest" character varying(64), "approvedDeclaration" jsonb, CONSTRAINT "PK_plugin_state_name" PRIMARY KEY ("name"))`);
		await queryRunner.query(`CREATE TABLE "plugin_user_setting" ("userId" character varying(32) NOT NULL, "plugin" character varying(32) NOT NULL, "value" jsonb NOT NULL DEFAULT '{}', CONSTRAINT "PK_plugin_user_setting" PRIMARY KEY ("userId", "plugin"))`);
		await queryRunner.query('ALTER TABLE "plugin_user_setting" ADD CONSTRAINT "FK_2af8f8ce87b2b17e5a132370839" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION');
	}

	async down(queryRunner) {
		await queryRunner.query('DROP TABLE "plugin_user_setting"');
		await queryRunner.query('DROP TABLE "plugin_state"');
	}
}
