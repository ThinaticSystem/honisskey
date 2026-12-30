/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import type { AccessTokensRepository, AuthSessionsRepository } from '@/models/_.js';
import { AuthSessionEntityService } from '@/core/entities/AuthSessionEntityService.js';
import { isPluginPermission } from '@/core/honiplug/manifest/permission-names.js';
import { withoutUngrantablePluginPermissions } from '@/core/honiplug/permissions.js';
import { HoniPlugStateService } from '@/core/honiplug/HoniPlugStateService.js';
import { DI } from '@/di-symbols.js';
import { ApiError } from '../../../error.js';

export const meta = {
	tags: ['auth'],

	requireCredential: false,

	errors: {
		noSuchSession: {
			message: 'No such session.',
			code: 'NO_SUCH_SESSION',
			id: 'bd72c97d-eba7-4adb-a467-f171b8847250',
		},
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			id: {
				type: 'string',
				optional: false, nullable: false,
				format: 'id',
			},
			app: {
				type: 'object',
				optional: false, nullable: false,
				ref: 'App',
			},
			token: {
				type: 'string',
				optional: false, nullable: false,
			},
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
		@Inject(DI.authSessionsRepository)
		private authSessionsRepository: AuthSessionsRepository,

		@Inject(DI.accessTokensRepository)
		private accessTokensRepository: AccessTokensRepository,

		private authSessionEntityService: AuthSessionEntityService,
		private honiPlugStateService: HoniPlugStateService,
	) {
		super(meta, paramDef, async (ps, me) => {
			// Lookup session
			const session = await this.authSessionsRepository.findOneBy({
				token: ps.token,
			});

			if (session == null) {
				throw new ApiError(meta.errors.noSuchSession);
			}

			const packed = await this.authSessionEntityService.pack(session, me);
			// The screen accepts an app that is already authorized without asking. One whose token would now get a
			// permission of a plugin that it does not hold is not said to be: its user is asked again
			if (me != null && packed.app.isAuthorized) {
				const asked = await withoutUngrantablePluginPermissions(this.honiPlugStateService, packed.app.permission.filter(isPluginPermission));
				if (asked.length > 0) {
					const { permission } = await this.accessTokensRepository.findOneByOrFail({ appId: session.appId, userId: me.id });
					if (asked.some(name => !permission.includes(name))) packed.app.isAuthorized = false;
				}
			}
			return packed;
		});
	}
}
