/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as crypto from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import type { AuthSessionsRepository, AppsRepository, AccessTokensRepository } from '@/models/_.js';
import { IdService } from '@/core/IdService.js';
import { secureRndstr } from '@/misc/secure-rndstr.js';
import { isPluginPermission, pluginConsentOf, removedIfUnchecked, takeRevokedFromToken } from '@/core/honiplug/plugin-permissions.js';
import { PluginStateService } from '@/core/honiplug/PluginStateService.js';
import { DI } from '@/di-symbols.js';
import { ApiError } from '../../error.js';

export const meta = {
	tags: ['auth'],

	requireCredential: true,

	secure: true,

	errors: {
		noSuchSession: {
			message: 'No such session.',
			code: 'NO_SUCH_SESSION',
			id: '9c72d8de-391a-43c1-9d06-08d29efde8df',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		token: { type: 'string' },
	},
	required: ['token'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.appsRepository)
		private appsRepository: AppsRepository,

		@Inject(DI.authSessionsRepository)
		private authSessionsRepository: AuthSessionsRepository,

		@Inject(DI.accessTokensRepository)
		private accessTokensRepository: AccessTokensRepository,

		private idService: IdService,
		private pluginStateService: PluginStateService,
	) {
		super(meta, paramDef, async (ps, me) => {
			// Fetch token
			const session = await this.authSessionsRepository
				.findOneBy({ token: ps.token });

			if (session == null) {
				throw new ApiError(meta.errors.noSuchSession);
			}

			const accessToken = secureRndstr(32);

			const app = await this.appsRepository.findOneByOrFail({ id: session.appId });
			// The permissions of core of such a token are the app's. Those of plugins it holds itself (AuthenticateService)
			const consent = await pluginConsentOf(this.pluginStateService, app.permission.filter(isPluginPermission));
			const pluginPermissions = app.permission.filter(p => consent.has(p));

			// Fetch exist access token
			const exist = await this.accessTokensRepository.exists({
				where: {
					appId: session.appId,
					userId: me.id,
				},
			});

			if (!exist) {
				// Generate Hash
				const sha256 = crypto.createHash('sha256');
				sha256.update(accessToken + app.secret);
				const hash = sha256.digest('hex');

				const now = new Date();

				const id = this.idService.gen(now.getTime());

				await this.accessTokensRepository.insert({
					id,
					lastUsedAt: now,
					appId: session.appId,
					userId: me.id,
					token: accessToken,
					hash: hash,
					permission: pluginPermissions,
				});

				await removedIfUnchecked(
					() => takeRevokedFromToken(this.pluginStateService, id, pluginPermissions, consent),
					() => this.accessTokensRepository.delete({ id }));
			} else if (pluginPermissions.length > 0) {
				// The token is used again: it gets what its user accepts now. Added to what it holds when written
				const given: { id: string; before: string[] }[] = await this.accessTokensRepository.query(`
					WITH "before" AS (SELECT "id", "permission" FROM "access_token" WHERE "appId" = $1 AND "userId" = $2 FOR UPDATE),
					"written" AS (
						UPDATE "access_token" AS "token" SET "permission" = ARRAY(SELECT DISTINCT unnest("token"."permission" || $3::varchar[]))
						FROM "before" WHERE "token"."id" = "before"."id"
						RETURNING "before"."id", "before"."permission" AS "before"
					)
					SELECT * FROM "written"
				`, [session.appId, me.id, pluginPermissions]);
				// What the token had before stays, also where the check fails: only what was added now is taken back then
				const added = given.map(({ id, before }) => ({ id, permissions: pluginPermissions.filter(p => !before.includes(p)) }));
				await removedIfUnchecked(async () => {
					for (const { id, permissions } of added) await takeRevokedFromToken(this.pluginStateService, id, permissions, consent);
				}, async () => {
					for (const { id, permissions } of added) await this.pluginStateService.takeFromToken(id, permissions);
				});
			}

			// Update session
			await this.authSessionsRepository.update(session.id, {
				userId: me.id,
			});
		});
	}
}
