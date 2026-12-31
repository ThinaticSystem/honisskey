/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { HoniPlugService } from '@/core/honiplug/HoniPlugService.js';

export const meta = {
	tags: ['meta'],

	requireCredential: false,

	res: {
		type: 'array',
		optional: false, nullable: false,
		items: {
			type: 'object',
			optional: false, nullable: false,
			properties: {
				permission: { type: 'string', optional: false, nullable: false },
				pluginId: { type: 'string', optional: false, nullable: false },
				pluginName: { type: 'string', optional: false, nullable: false },
				description: { type: 'string', optional: false, nullable: true },
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		lang: { type: 'string', default: 'en-US' },
	},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private honiPlugService: HoniPlugService,
	) {
		super(meta, paramDef, async (ps) => {
			return (await this.honiPlugService.getPermissions()).map(({ permission, plugin: { id, texts } }) => {
				const words = texts[ps.lang] ?? texts['en-US'] ?? texts['ja-JP'];
				return {
					permission,
					pluginId: id,
					pluginName: words?.title ?? id,
					description: words?.permissions?.[permission] ?? null,
				};
			});
		});
	}
}
