/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import ms from 'ms';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { HoniPlugService } from '@/core/honiplug/HoniPlugService.js';
import { HoniPlugStateService } from '@/core/honiplug/HoniPlugStateService.js';
import { HoniPlugUserSettingService } from '@/core/honiplug/HoniPlugUserSettingService.js';
import { BUDGET } from '@/core/honiplug/misc/budget.js';
import { inputProblem, unstorableProblem } from '@/core/honiplug/misc/measure.js';
import { RateLimiterService } from '@/server/api/RateLimiterService.js';
import { RoleService } from '@/core/RoleService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { hasUndeclared, type ValueSchema } from '@/core/honiplug/manifest/value-schema.js';
import { validatorsOf } from '@/core/honiplug/manifest/validators.js';

export const meta = {
	tags: ['account'],

	requireCredential: true,
	kind: 'write:account',

	// NOTE: no `limit` here: core counts by endpoint, and each plugin has a budget of saves of its own (below)

	errors: {
		noSuchPlugin: {
			message: 'No such plugin.',
			code: 'NO_SUCH_PLUGIN',
			id: '6b7f2a36-2f0c-4d5e-9f1a-3f3b6a2c9d10',
		},

		invalidSettings: {
			message: 'Invalid settings.',
			code: 'INVALID_SETTINGS',
			id: '2e9d9c61-7a0f-4a1d-bc3e-5b0d6f4e8a27',
		},

		// As core answers when the limit of an endpoint is reached
		rateLimitExceeded: {
			message: 'Rate limit exceeded. Please try again later.',
			code: 'RATE_LIMIT_EXCEEDED',
			id: 'd5826d14-3982-4d2e-8011-b9e9f02499ef',
			httpStatusCode: 429,
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		name: { type: 'string' },
		value: { type: 'object', additionalProperties: true },
	},
	required: ['name', 'value'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private honiplugService: HoniPlugService,
		private honiPlugStateService: HoniPlugStateService,
		private honiPlugUserSettingService: HoniPlugUserSettingService,
		private rateLimiterService: RateLimiterService,
		private roleService: RoleService,
		private userEntityService: UserEntityService,
		private globalEventService: GlobalEventService,
	) {
		super(meta, paramDef, async (ps, me, token) => {
			const manifest = this.honiplugService.manifest(ps.name);
			if (manifest?.userSettings == null) throw new ApiError(meta.errors.noSuchPlugin);

			// Counted by the id of an installed plugin, not by what was sent, so that nobody makes up budgets
			const factor = (await this.roleService.getUserPolicies(me.id)).rateLimitFactor;
			if (factor > 0) {
				const limit = { key: `i/plugin-settings/update:${manifest.id}`, duration: ms('1hour'), max: BUDGET.rate.userSettingsSavesPerHour };
				const reached = await this.rateLimiterService.limit(limit, me.id, factor);
				if (reached != null) throw new ApiError(meta.errors.rateLimitExceeded, reached.info);
			}

			if (!(await this.honiPlugStateService.status(manifest)).active) throw new ApiError(meta.errors.noSuchPlugin);

			const value = ps.value as Record<string, unknown>;
			const problem = inputProblem(value) ?? unstorableProblem(value);
			if (problem != null) throw new ApiError(meta.errors.invalidSettings, { reason: problem });

			const built = validatorsOf(manifest);
			// Unknown keys are refused at every depth, so a user cannot grow the stored value at will
			if (hasUndeclared(manifest.userSettings as ValueSchema, value) || !built.ok || !built.validators.userSettings(value)) {
				throw new ApiError(meta.errors.invalidSettings);
			}

			await this.honiPlugUserSettingService.update(me.id, manifest.id, value);

			// As `i/update` does, so that the person's other screens take the new value
			const iObj = await this.userEntityService.pack(me.id, me, { schema: 'MeDetailed', includeSecrets: token == null });
			this.globalEventService.publishMainStream(me.id, 'meUpdated', iObj);
		});
	}
}
