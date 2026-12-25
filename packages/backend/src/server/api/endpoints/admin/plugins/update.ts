/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { PluginHostService } from '@/core/plugin-host/PluginHostService.js';
import { PluginStateService, reviewDigest } from '@/core/plugin-host/PluginStateService.js';
import { resolvePluginConfig, undeclaredConfig } from '@/core/plugin-host/plugin-config.js';
import { inputProblem } from '@/core/plugin-host/plugin-budget.js';
import { validatorsOf } from '@/core/plugin-host/plugin-validators.js';
import { approvalSubject } from '@/core/plugin-host/plugin-registry.js';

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
		declarationChanged: {
			message: 'What the plugin declares is not what you reviewed.',
			code: 'DECLARATION_CHANGED',
			id: '8d1c4b52-3e9a-4f6b-a0d7-52e1c9b83f14',
		},
		reviewRequired: {
			message: 'Turning a plugin on approves it. Review its declaration and send the digest.',
			code: 'REVIEW_REQUIRED',
			id: 'f4a9e2c7-61b3-4d08-9c5e-7b20a8d4e631',
		},
		invalidPlugin: {
			message: 'The manifest of the plugin cannot be used.',
			code: 'INVALID_PLUGIN',
			id: '0a7d2f19-8c44-4b0e-a3d6-9e51c7b2d408',
		},
		revokeAndEnable: {
			message: 'Revoking the approval cannot be combined with turning the plugin on.',
			code: 'REVOKE_AND_ENABLE',
			id: '5c3e8a71-d924-4f60-b18a-6f0d9c2e47b5',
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
		/** `declarationDigest` of the list: what the admin reviewed. Required to turn a plugin on */
		declarationDigest: { type: 'string' },
		/** Turns the plugin off and forgets the approval. Unlike `enabled: false`, no clean-up goes on */
		revoke: { type: 'boolean' },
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
			const config = ps.config as Record<string, unknown> | undefined;
			if (ps.revoke === true) {
				if (ps.enabled === true || ps.declarationDigest !== undefined) throw new ApiError(meta.errors.revokeAndEnable);
				// Also for a plugin that no longer loads: identical files put back would otherwise run again
				if (manifest == null && !await this.pluginStateService.hasState(ps.name)) throw new ApiError(meta.errors.noSuchPlugin);
				await this.pluginStateService.revoke(ps.name);
				await this.pluginHostService.revoke(ps.name);
				if (manifest == null || config === undefined) return;
			}
			if (manifest == null) throw new ApiError(meta.errors.noSuchPlugin);
			if (config !== undefined) {
				const problem = inputProblem(config);
				if (problem != null) throw new ApiError(meta.errors.invalidConfig, { reason: problem });
				if (undeclaredConfig(manifest, config)) throw new ApiError(meta.errors.invalidConfig, { reason: 'the manifest does not declare some of these values' });
				const resolved = resolvePluginConfig(manifest, config);
				if (!resolved.ok) throw new ApiError(meta.errors.invalidConfig, { reason: resolved.error });
			}
			const subject = approvalSubject(manifest);
			const revocations = await this.pluginStateService.revocations(ps.name);
			if (ps.declarationDigest !== undefined && ps.declarationDigest !== reviewDigest(subject.digest, revocations)) throw new ApiError(meta.errors.declarationChanged);
			// Turning a plugin on approves what it is now, so the admin has to say which one was reviewed
			if (ps.enabled === true) {
				if (ps.declarationDigest === undefined) throw new ApiError(meta.errors.reviewRequired);
				// Compiles what requests and saves will be checked with
				const built = validatorsOf(manifest);
				if (!built.ok) throw new ApiError(meta.errors.invalidPlugin, { reason: built.error });
			}
			const written = await this.pluginStateService.update(ps.name, { enabled: ps.enabled, config, approve: ps.enabled === true ? { ...subject, revocations } : undefined });
			// Revoked while this request was on its way: the review it carries is void
			if (!written) throw new ApiError(meta.errors.declarationChanged);
			await this.pluginHostService.applyChanges(ps.name);
		});
	}
}
