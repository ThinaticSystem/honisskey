/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class MogomogoNotificationSettings1797956070641 {
    name = 'MogomogoNotificationSettings1797956070641';

    /**
     * @param {QueryRunner} queryRunner
     */
    async up(queryRunner) {
        await queryRunner.query(`ALTER TABLE "user_profile" ADD "mogomogoNotificationSettings" jsonb NOT NULL DEFAULT '{"reminder":true,"reminderIntervalMinutes":15,"statusNotification":true}'`);
    }

    /**
     * @param {QueryRunner} queryRunner
     */
    async down(queryRunner) {
        await queryRunner.query(`ALTER TABLE "user_profile" DROP COLUMN "mogomogoNotificationSettings"`);
    }
}
