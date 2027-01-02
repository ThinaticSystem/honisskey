/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class HoniPlug1798600000000 {
	name = 'HoniPlug1798600000000';

	async up(queryRunner) {
		await queryRunner.query(`CREATE TABLE "honiplug_state" ("id" character varying(32) NOT NULL, "enabled" boolean NOT NULL DEFAULT false, "approvedDigest" character varying(64), "config" jsonb NOT NULL DEFAULT '{}', "order" integer NOT NULL DEFAULT '0', "dataId" character varying(16) NOT NULL, CONSTRAINT "PK_7d0ea11b0e7962d51c7d86ffe38" PRIMARY KEY ("id"))`);
		await queryRunner.query(`COMMENT ON COLUMN "honiplug_state"."approvedDigest" IS 'The digest of the files that an admin approved.'`);
	}

	async down(queryRunner) {
		await queryRunner.query(`DROP TABLE "honiplug_state"`);
	}
}
