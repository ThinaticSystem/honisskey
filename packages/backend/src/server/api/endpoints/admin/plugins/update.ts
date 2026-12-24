/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { PluginHostService } from '@/core/plugin-host/PluginHostService.js';
import { PluginStateService } from '@/core/plugin-host/PluginStateService.js';
import { resolvePluginConfig } from '@/core/plugin-host/plugin-config.js';

export const meta = {
	tags: ['admin'],

	requireCredential: true,
	requireAdmin: true,
	kind: 'write:admin:meta',

	errors: {
		noSuchPlugin: {
			message: 'No such plugin.',
			code: 'NO_SUCH_PLUGIN',
			id: '6b7f2a36-2f0c-4d5e-9f1a-3f3b6a2c9d10',
		},
		invalidConfig: {
			message: 'Invalid config.',
			code: 'INVALID_CONFIG',
			id: 'c1a4e0d9-58a2-4a77-9a55-0b6f3c1d7e42',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		name: { type: 'string' },
		enabled: { type: 'boolean' },
		/** Replaces the admin's values; the manifest's defaults stay underneath */
		config: { type: 'object' },
	},
	required: ['name'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private pluginHostService: PluginHostService,
		private pluginStateService: PluginStateService,
	) {
		super(meta, paramDef, async (ps) => {
			const manifest = this.pluginHostService.manifest(ps.name);
			if (manifest == null) throw new ApiError(meta.errors.noSuchPlugin);
			const config = ps.config as Record<string, unknown> | undefined;
			if (config !== undefined) {
				const resolved = resolvePluginConfig(manifest, config);
				if (!resolved.ok) throw new ApiError(meta.errors.invalidConfig, { reason: resolved.error });
			}
			await this.pluginStateService.update(ps.name, { enabled: ps.enabled, config });
		});
	}
}
