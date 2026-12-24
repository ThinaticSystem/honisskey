/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Plugins installed on this server: what their static manifests declare.
// Reading a manifest runs no plugin code. This module has no DI dependency on purpose, so that core services
// can ask what plugins declare (role policies and the like) without depending on the plugin host.

import * as fs from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import _Ajv from 'ajv';

const Ajv = _Ajv.default;

export type PluginEndpointDeclaration = {
	requireCredential?: boolean;
	requireModerator?: boolean;
	requireAdmin?: boolean;
	/** `read` and `write` become `read:plugin:<id>` etc. */
	permission?: 'read' | 'write' | 'write:admin';
	limit?: { durationMs: number; max: number };
	params: Record<string, unknown>;
	errors?: Record<string, { id: string; message: string }>;
	/** Which error to return when the endpoint may not run (see `whenDisabled`) */
	unavailableError?: string;
	/** What happens while the plugin is turned off or not configured */
	whenDisabled?: 'reject' | 'run-if-configured' | 'run';
	/** Calling this endpoint makes the caller reachable by this plugin for this long */
	reachableForSec?: number;
};

export type PluginManifest = {
	apiVersion: 1;
	id: string;
	version: string;
	description?: string;
	component: string;
	config?: Record<string, unknown>;
	/** Dotted paths of `config` that must have a value for the plugin to work */
	requires?: string[];
	upstreams?: {
		name: string;
		baseUrlConfig?: string;
		defaultBaseUrl: string;
		secretHeader?: { name: string; value: string };
		timeoutMs: number;
	}[];
	endpoints?: Record<string, PluginEndpointDeclaration>;
	channels?: Record<string, { requireCredential?: boolean; events: Record<string, { filter: 'none' | 'subject' }> }>;
	userEvents?: Record<string, { to: ('caller' | 'reachable')[] }>;
	policies?: Record<string, { type: 'boolean' | 'integer'; default: boolean | number; aggregate: 'any' | 'all' | 'max' | 'min' }>;
	moderationLogTypes?: string[];
	timers?: Record<string, { intervalSec: number }>;
	subscribes?: ('userSuspended' | 'userDeleted')[];
	userSettings?: Record<string, unknown>;
};

export type InstalledPlugin =
	| { id: string; dir: string; manifest: PluginManifest; error: null }
	| { id: string; dir: string; manifest: null; error: string };

const localName = '^[A-Za-z][A-Za-z0-9-]{0,63}$';
const objectOf = (additionalProperties: unknown) => ({ type: 'object', propertyNames: { pattern: localName }, additionalProperties });

const manifestSchema = {
	type: 'object',
	additionalProperties: false,
	required: ['apiVersion', 'id', 'version', 'component'],
	properties: {
		apiVersion: { const: 1 },
		// No `_`, `:` or `--`: the id becomes a prefix of names, keys and environment variables
		id: { type: 'string', maxLength: 32, pattern: '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' },
		version: { type: 'string', maxLength: 32 },
		description: { type: 'string', maxLength: 512 },
		component: { type: 'string', pattern: '^[A-Za-z0-9._-]+\\.wasm$' },
		config: { type: 'object' },
		requires: { type: 'array', items: { type: 'string' } },
		upstreams: {
			type: 'array',
			items: {
				type: 'object',
				additionalProperties: false,
				required: ['name', 'defaultBaseUrl', 'timeoutMs'],
				properties: {
					name: { type: 'string' },
					baseUrlConfig: { type: 'string' },
					defaultBaseUrl: { type: 'string' },
					secretHeader: {
						type: 'object',
						additionalProperties: false,
						required: ['name', 'value'],
						properties: { name: { type: 'string' }, value: { type: 'string' } },
					},
					timeoutMs: { type: 'integer', minimum: 100, maximum: 30000 },
				},
			},
		},
		endpoints: {
			type: 'object',
			additionalProperties: {
				type: 'object',
				additionalProperties: false,
				required: ['params'],
				properties: {
					requireCredential: { type: 'boolean' },
					requireModerator: { type: 'boolean' },
					requireAdmin: { type: 'boolean' },
					permission: { enum: ['read', 'write', 'write:admin'] },
					limit: {
						type: 'object',
						required: ['durationMs', 'max'],
						properties: { durationMs: { type: 'integer', minimum: 1 }, max: { type: 'integer', minimum: 1 } },
					},
					params: { type: 'object' },
					errors: {
						type: 'object',
						propertyNames: { pattern: '^[A-Z][A-Z0-9_]{0,63}$' },
						additionalProperties: {
							type: 'object',
							required: ['id', 'message'],
							properties: { id: { type: 'string' }, message: { type: 'string' } },
						},
					},
					unavailableError: { type: 'string' },
					whenDisabled: { enum: ['reject', 'run-if-configured', 'run'] },
					reachableForSec: { type: 'integer', minimum: 1, maximum: 86400 },
				},
			},
		},
		channels: objectOf({
			type: 'object',
			required: ['events'],
			properties: {
				requireCredential: { type: 'boolean' },
				events: objectOf({ type: 'object', required: ['filter'], properties: { filter: { enum: ['none', 'subject'] } } }),
			},
		}),
		userEvents: objectOf({
			type: 'object',
			required: ['to'],
			properties: { to: { type: 'array', items: { enum: ['caller', 'reachable'] } } },
		}),
		policies: objectOf({
			type: 'object',
			required: ['type', 'default', 'aggregate'],
			properties: { type: { enum: ['boolean', 'integer'] }, default: {}, aggregate: { enum: ['any', 'all', 'max', 'min'] } },
		}),
		moderationLogTypes: { type: 'array', items: { type: 'string', pattern: localName } },
		timers: objectOf({ type: 'object', required: ['intervalSec'], properties: { intervalSec: { type: 'integer', minimum: 1 } } }),
		subscribes: { type: 'array', items: { enum: ['userSuspended', 'userDeleted'] } },
		userSettings: { type: 'object' },
	},
};

const validateManifest = new Ajv({ strict: false }).compile(manifestSchema);

function pluginsDir(): string {
	if (process.env.MISSKEY_PLUGINS_DIR) return resolve(process.env.MISSKEY_PLUGINS_DIR);
	let dir = dirname(fileURLToPath(import.meta.url));
	while (!fs.existsSync(resolve(dir, 'packages'))) {
		const parent = dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}
	return resolve(dir, 'plugins');
}

function loadOne(dir: string, name: string): InstalledPlugin {
	const fail = (error: string): InstalledPlugin => ({ id: name, dir, manifest: null, error });
	try {
		const manifest = JSON.parse(fs.readFileSync(resolve(dir, 'manifest.json'), 'utf8')) as PluginManifest;
		if (!validateManifest(manifest)) {
			const first = validateManifest.errors?.[0];
			return fail(`invalid manifest: ${first?.instancePath} ${first?.message}`);
		}
		// The directory name is the id, so two plugins cannot claim the same namespace
		if (manifest.id !== name) return fail(`invalid manifest: id must equal the directory name "${name}"`);
		// NOTE: endpoints live below the plugin's own path, so a plugin cannot take or imitate a core endpoint
		const foreign = Object.keys(manifest.endpoints ?? {}).find(endpoint =>
			!(endpoint.startsWith(`${name}/`) || endpoint.startsWith(`admin/${name}/`)) || !/^[a-zA-Z0-9/-]+$/.test(endpoint));
		if (foreign != null) return fail(`invalid manifest: endpoint "${foreign}" is outside "${name}/" and "admin/${name}/"`);
		const unguarded = Object.entries(manifest.endpoints ?? {}).find(([endpoint, declared]) =>
			endpoint.startsWith('admin/') && !declared.requireModerator && !declared.requireAdmin);
		if (unguarded != null) return fail(`invalid manifest: endpoint "${unguarded[0]}" must require a moderator or an administrator`);
		if (!fs.existsSync(resolve(dir, manifest.component))) return fail(`component not found: ${manifest.component}`);
		return { id: name, dir, manifest, error: null };
	} catch (err) {
		return fail(`invalid manifest: ${err instanceof Error ? err.message : String(err)}`);
	}
}

let installed: readonly InstalledPlugin[] | null = null;

export function reloadInstalledPlugins(): readonly InstalledPlugin[] {
	const root = pluginsDir();
	installed = fs.existsSync(root)
		? fs.readdirSync(root, { withFileTypes: true })
			.filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
			.map(entry => loadOne(resolve(root, entry.name), entry.name))
		: [];
	return installed;
}

export function installedPlugins(): readonly InstalledPlugin[] {
	return installed ?? reloadInstalledPlugins();
}

export type PluginRolePolicy = { key: string; default: boolean | number; aggregate: 'any' | 'all' | 'max' | 'min' };

export function pluginRolePolicies(): PluginRolePolicy[] {
	return installedPlugins().flatMap(plugin => Object.entries(plugin.manifest?.policies ?? {}).map(([name, policy]) => ({
		key: `${plugin.id}:${name}`,
		default: policy.default,
		aggregate: policy.aggregate,
	})));
}

export function aggregatePluginPolicy(how: PluginRolePolicy['aggregate'], values: unknown[]): boolean | number {
	switch (how) {
		case 'any': return values.some(value => value === true);
		case 'all': return values.every(value => value === true);
		case 'max': return Math.max(...values as number[]);
		case 'min': return Math.min(...values as number[]);
	}
}
