/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { PluginHostService } from '@/core/plugin-host/PluginHostService.js';
import { PluginStateService, reviewDigest } from '@/core/plugin-host/PluginStateService.js';
import { changedConfigPaths, resolvePluginConfig, undeclaredConfig } from '@/core/plugin-host/plugin-config.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import type { ModerationLogPayloads } from '@/types.js';
import { inputProblem, unstorableProblem } from '@/core/plugin-host/plugin-budget.js';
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
		configChanged: {
			message: 'The settings were changed since you read them.',
			code: 'CONFIG_CHANGED',
			id: '9b4d1e76-0c2a-4f83-a5e9-7d31c8f60b2a',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		name: { type: 'string' },
		enabled: { type: 'boolean' },
		/** Replaces the admin's values; the manifest's defaults stay underneath */
		config: { type: 'object', additionalProperties: true },
		/** `declarationDigest` of the list: what the admin reviewed. Required to turn a plugin on */
		declarationDigest: { type: 'string' },
		/** Turns the plugin off and forgets the approval. Unlike `enabled: false`, no clean-up goes on */
		revoke: { type: 'boolean' },
		/** `configDigest` of the list. Nothing is written when the stored config is another one now */
		configDigest: { type: 'string' },
		/** Tries a plugin again that was halted or could not be run. Changes neither its approval nor its settings */
		retry: { type: 'boolean' },
	},
	required: ['name'],
} as const;

type Changes = ModerationLogPayloads['updatePlugin']['changes'];

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private pluginHostService: PluginHostService,
		private pluginStateService: PluginStateService,
		private moderationLogService: ModerationLogService,
	) {
		super(meta, paramDef, async (ps, me) => {
			const manifest = this.pluginHostService.manifest(ps.name);
			/** What this request actually changed: recorded also when a later part of it is refused */
			const changes: Changes = [];
			const configPaths: string[] = [];
			try {
				const config = ps.config as Record<string, unknown> | undefined;
				if (ps.revoke === true && (ps.enabled === true || ps.declarationDigest !== undefined)) throw new ApiError(meta.errors.revokeAndEnable);
				// A revocation is also for a plugin that no longer loads: identical files put back would otherwise run again
				if (manifest == null && !(ps.revoke === true && await this.pluginStateService.hasState(ps.name))) throw new ApiError(meta.errors.noSuchPlugin);
				// Before anything is written; the write below compares again, in its own statement
				if (ps.configDigest !== undefined && ps.configDigest !== await this.pluginStateService.configDigest(ps.name)) throw new ApiError(meta.errors.configChanged);
				if (ps.revoke === true) {
					const before = await this.pluginStateService.revoke(ps.name);
					if (before.enabled || before.approvedDigest != null) changes.push('revoke');
					await this.pluginHostService.revoke(ps.name, before.revocations);
					if (manifest == null || config === undefined) return;
				}
				if (manifest == null) throw new ApiError(meta.errors.noSuchPlugin);
				if (config !== undefined) {
					const problem = inputProblem(config) ?? unstorableProblem(config);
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
				const approve = ps.enabled === true ? { ...subject, revocations } : undefined;
				const written = await this.pluginStateService.update(ps.name, { enabled: ps.enabled, config, approve, configDigest: ps.configDigest });
				// `revoked` while this request was on its way: the review it carries is void
				if (!written.ok) throw new ApiError(written.why === 'revoked' ? meta.errors.declarationChanged : meta.errors.configChanged);
				const { before } = written;
				if (approve !== undefined && before.approvedDigest !== approve.digest) changes.push('approve');
				if (ps.enabled !== undefined && ps.enabled !== before.enabled) changes.push(ps.enabled ? 'enable' : 'disable');
				if (config !== undefined) {
					configPaths.push(...changedConfigPaths(manifest, before.config, config));
					if (configPaths.length > 0) changes.push('config');
				}
				if (ps.retry === true) changes.push('retry');
				await this.pluginHostService.applyChanges(ps.name);
			} finally {
				if (changes.length > 0) {
					await this.moderationLogService.log(me, 'updatePlugin', {
						pluginName: ps.name,
						version: manifest?.version ?? null,
						changes,
						...(configPaths.length > 0 ? { configPaths } : {}),
					});
				}
			}
		});
	}
}
