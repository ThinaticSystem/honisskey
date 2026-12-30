/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { HoniPlugStateService } from '@/core/honiplug/HoniPlugStateService.js';
import { BUDGET } from '@/core/honiplug/misc/budget.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';

export const meta = {
	tags: ['admin'],

	requireCredential: true,
	requireAdmin: true,
	kind: 'write:admin:plugins',

	errors: {
		orderChanged: {
			message: 'The order was changed since you read it.',
			code: 'ORDER_CHANGED',
			id: '4f7a0c92-6b1e-4d35-a8c4-91e2d5b0736a',
		},

		invalidOrder: {
			message: 'Name every approved plugin with a navigation item or a timeline button, each once.',
			code: 'INVALID_ORDER',
			id: 'd05b3e18-2a7f-4c96-b4d1-6f83a9c2e150',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		/** The approved plugins that declare a navigation item or a timeline button, in the order they are to be shown */
		ids: { type: 'array', maxItems: BUDGET.client.ordered, items: { type: 'string' } },
		/** `orderDigest` of the list. Nothing is written when another order is stored now */
		orderDigest: { type: 'string' },
	},
	required: ['ids', 'orderDigest'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private honiPlugStateService: HoniPlugStateService,
		private moderationLogService: ModerationLogService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const reordered = await this.honiPlugStateService.reorder(ps.ids, ps.orderDigest);
			if (!reordered.ok) throw new ApiError(reordered.why === 'order' ? meta.errors.orderChanged : meta.errors.invalidOrder);

			// A change of each plugin's placement. Nothing of how a plugin runs changes, so none is tried again
			for (const { manifest, before, after } of reordered.moved) {
				await this.moderationLogService.log(me, 'updatePlugin', {
					pluginName: manifest.id,
					version: manifest.version,
					changes: ['placement'],
					placement: { before: before === undefined ? {} : { order: before }, after: { order: after } },
				});
			}
		});
	}
}
