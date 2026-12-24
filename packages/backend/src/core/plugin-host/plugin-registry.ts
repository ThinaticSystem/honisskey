/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Plugins installed on this server: what their static manifests declare.
// Reading a manifest runs no plugin code. This module has no DI dependency on purpose, so that core services
// can ask what plugins declare (role policies and the like) without depending on the plugin host.

import * as fs from 'node:fs';
import { createHash } from 'node:crypto';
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

/**
 * Everything a manifest lets a plugin do. An admin approves exactly this (its digest) when turning the
 * plugin on; values the admin types into `config` are not part of it.
 */
export type PluginDeclaration = {
	upstreams: { name: string; baseUrl: string; baseUrlConfig: string | null; secretHeader: { name: string; value: string } | null; timeoutMs: number }[];
	secrets: { path: string; default: unknown }[];
	permissions: string[];
	endpoints: { name: string; requireCredential: boolean; requireModerator: boolean; requireAdmin: boolean; permission: string | null; whenDisabled: string; reachableForSec: number | null }[];
	channels: { name: string; requireCredential: boolean; events: { name: string; filter: string }[] }[];
	userEvents: { name: string; to: string[] }[];
	policies: { name: string; type: string; default: boolean | number; aggregate: string }[];
	moderationLogTypes: string[];
	timers: { name: string; intervalSec: number }[];
	subscribes: string[];
	userSettings: Record<string, unknown> | null;
};

const localName = '^[A-Za-z][A-Za-z0-9-]{0,63}$';
/** Longest time one request can keep its caller reachable */
const MAX_REACHABLE_SEC = 60 * 60;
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
					reachableForSec: { type: 'integer', minimum: 1, maximum: MAX_REACHABLE_SEC },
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
		// NOTE: an interval beyond 2^31 ms would make `setInterval` fire continuously
		timers: objectOf({ type: 'object', required: ['intervalSec'], properties: { intervalSec: { type: 'integer', minimum: 1, maximum: 86400 } } }),
		subscribes: { type: 'array', items: { enum: ['userSuspended', 'userDeleted'] } },
		userSettings: { type: 'object' },
	},
};

const validateManifest = new Ajv({ strict: false }).compile(manifestSchema);

type Schema = { type?: unknown; properties?: Record<string, Schema>; default?: unknown; secret?: boolean };

const fieldAt = (schema: Schema | undefined, path: string): Schema | undefined =>
	path.split('.').reduce<Schema | undefined>((field, key) => field?.properties && Object.hasOwn(field.properties, key) ? field.properties[key] : undefined, schema);

function secretFields(schema: Schema, prefix = ''): { path: string; default: unknown }[] {
	return Object.entries(schema.properties ?? {}).flatMap(([key, field]) =>
		field.secret ? [{ path: `${prefix}${key}`, default: field.default ?? null }] : secretFields(field, `${prefix}${key}.`));
}

function isPlainHttpUrl(value: string): boolean {
	try {
		const url = new URL(value);
		return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password;
	} catch {
		return false;
	}
}

/** Why a manifest that has the right shape still cannot work, or null */
function inconsistency(manifest: PluginManifest): string | null {
	// The same options as the API's own validator, so that a bad schema is found here and not at the first request
	const params = new Ajv({ useDefaults: true });
	params.addFormat('misskey:id', /^[a-zA-Z0-9]+$/);
	for (const [name, endpoint] of Object.entries(manifest.endpoints ?? {})) {
		try {
			params.compile(endpoint.params);
		} catch (err) {
			return `endpoint "${name}": invalid params: ${err instanceof Error ? err.message : String(err)}`;
		}
		if (endpoint.unavailableError != null && !Object.hasOwn(endpoint.errors ?? {}, endpoint.unavailableError)) {
			return `endpoint "${name}": unavailableError is not one of its errors`;
		}
		// Reading must not make someone reachable: a screen that merely opens would collect every visitor
		if (endpoint.reachableForSec != null && !(endpoint.requireCredential && endpoint.permission === 'write')) {
			return `endpoint "${name}": reachableForSec needs a signed-in \`write\` endpoint`;
		}
	}
	for (const [name, policy] of Object.entries(manifest.policies ?? {})) {
		const boolean = policy.type === 'boolean';
		if (boolean ? typeof policy.default !== 'boolean' : !Number.isSafeInteger(policy.default)) return `policy "${name}": default is not of type ${policy.type}`;
		if (boolean !== (policy.aggregate === 'any' || policy.aggregate === 'all')) return `policy "${name}": aggregate "${policy.aggregate}" does not fit type ${policy.type}`;
	}
	const config = (manifest.config ?? {}) as Schema;
	for (const [what, schema] of [['config', manifest.config], ['userSettings', manifest.userSettings]] as const) {
		try {
			if (schema != null) new Ajv({ strict: false }).compile(schema);
		} catch (err) {
			return `${what}: invalid schema: ${err instanceof Error ? err.message : String(err)}`;
		}
	}
	if (manifest.userSettings != null) {
		const settings = manifest.userSettings as Schema;
		if (settings.type !== 'object' || settings.properties == null) return 'userSettings: must be an object schema with properties';
		for (const [key, field] of Object.entries(settings.properties)) {
			if (field.default !== undefined && !new Ajv({ strict: false }).validate(field as Record<string, unknown>, structuredClone(field.default))) {
				return `userSettings "${key}": default does not match its schema`;
			}
		}
	}
	const missing = (manifest.requires ?? []).find(path => fieldAt(config, path) == null);
	if (missing != null) return `requires: "${missing}" is not a config field`;
	const secrets = new Set(secretFields(config).map(field => field.path));
	const names = new Set<string>();
	for (const upstream of manifest.upstreams ?? []) {
		if (names.has(upstream.name)) return `upstream "${upstream.name}" is declared twice`;
		names.add(upstream.name);
		if (!isPlainHttpUrl(upstream.defaultBaseUrl)) return `upstream "${upstream.name}": defaultBaseUrl is not a plain http(s) URL`;
		if (upstream.baseUrlConfig != null && fieldAt(config, upstream.baseUrlConfig)?.type !== 'string') return `upstream "${upstream.name}": baseUrlConfig is not a string config field`;
		for (const [, path] of upstream.secretHeader?.value.matchAll(/\{([\w.]+)\}/g) ?? []) {
			if (!secrets.has(path)) return `upstream "${upstream.name}": "${path}" is not a secret config field`;
		}
	}
	return null;
}

const byName = <T extends { name: string }>(items: T[]): T[] => items.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

function declarationOf(manifest: PluginManifest): PluginDeclaration {
	const config = (manifest.config ?? {}) as Schema;
	const endpoints = Object.entries(manifest.endpoints ?? {});
	const channels = Object.entries(manifest.channels ?? {});
	const permissions = [
		...endpoints.flatMap(([, endpoint]) => endpoint.permission ? [`${endpoint.permission}:plugin:${manifest.id}`] : []),
		...channels.flatMap(([, channel]) => channel.requireCredential ? [`read:plugin:${manifest.id}`] : []),
	];
	return {
		upstreams: byName((manifest.upstreams ?? []).map(upstream => {
			const configured = upstream.baseUrlConfig == null ? undefined : fieldAt(config, upstream.baseUrlConfig)?.default;
			return {
				name: upstream.name,
				baseUrl: typeof configured === 'string' && configured !== '' ? configured : upstream.defaultBaseUrl,
				baseUrlConfig: upstream.baseUrlConfig ?? null,
				secretHeader: upstream.secretHeader ?? null,
				timeoutMs: upstream.timeoutMs,
			};
		})),
		secrets: secretFields(config),
		permissions: [...new Set(permissions)].sort(),
		endpoints: byName(endpoints.map(([name, endpoint]) => ({
			name,
			requireCredential: endpoint.requireCredential ?? false,
			requireModerator: endpoint.requireModerator ?? false,
			requireAdmin: endpoint.requireAdmin ?? false,
			permission: endpoint.permission ?? null,
			whenDisabled: endpoint.whenDisabled ?? 'reject',
			reachableForSec: endpoint.reachableForSec ?? null,
		}))),
		channels: byName(channels.map(([name, channel]) => ({
			name,
			requireCredential: channel.requireCredential ?? false,
			events: byName(Object.entries(channel.events).map(([event, { filter }]) => ({ name: event, filter }))),
		}))),
		userEvents: byName(Object.entries(manifest.userEvents ?? {}).map(([name, event]) => ({ name, to: [...event.to].sort() }))),
		policies: byName(Object.entries(manifest.policies ?? {}).map(([name, policy]) => ({ name, type: policy.type, default: policy.default, aggregate: policy.aggregate }))),
		moderationLogTypes: [...manifest.moderationLogTypes ?? []].sort(),
		timers: byName(Object.entries(manifest.timers ?? {}).map(([name, { intervalSec }]) => ({ name, intervalSec }))),
		subscribes: [...manifest.subscribes ?? []].sort(),
		userSettings: manifest.userSettings ?? null,
	};
}

/** JSON with sorted keys, so that the order of a file's keys does not matter */
const canonical = (value: unknown): string => JSON.stringify(value, (_, item) =>
	typeof item === 'object' && item !== null && !Array.isArray(item)
		? Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => a < b ? -1 : 1))
		: item);

export type ApprovalSubject = { declaration: PluginDeclaration; digest: string };

const approvalSubjects = new WeakMap<PluginManifest, ApprovalSubject>();

export function approvalSubject(manifest: PluginManifest): ApprovalSubject {
	let subject = approvalSubjects.get(manifest);
	if (subject == null) {
		const declaration = declarationOf(manifest);
		subject = { declaration, digest: createHash('sha256').update(canonical(declaration)).digest('hex') };
		approvalSubjects.set(manifest, subject);
	}
	return subject;
}

/** Which parts of an approved declaration are different now */
export function changedParts(approved: unknown, current: PluginDeclaration): string[] {
	const before = (approved ?? {}) as Record<string, unknown>;
	return Object.entries(current).filter(([part, value]) => canonical(before[part]) !== canonical(value)).map(([part]) => part);
}

export function pluginsDir(): string {
	if (process.env.MISSKEY_PLUGINS_DIR) return resolve(process.env.MISSKEY_PLUGINS_DIR);
	let dir = dirname(fileURLToPath(import.meta.url));
	while (!fs.existsSync(resolve(dir, 'packages'))) {
		const parent = dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}
	return resolve(dir, 'plugins');
}

/** Ids that would read as part of the server itself */
const RESERVED_IDS = ['admin', 'api', 'core', 'i', 'meta', 'plugin', 'plugins', 'system'];
let coreNames: ReadonlySet<string> = new Set();
const reservedError = (name: string) => `invalid manifest: the id "${name}" is reserved by the server`;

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
		if (RESERVED_IDS.includes(name) || coreNames.has(name)) return fail(reservedError(name));
		// NOTE: endpoints live below the plugin's own path, so a plugin cannot take or imitate a core endpoint
		const foreign = Object.keys(manifest.endpoints ?? {}).find(endpoint =>
			!(endpoint.startsWith(`${name}/`) || endpoint.startsWith(`admin/${name}/`)) || !/^[a-zA-Z0-9/-]+$/.test(endpoint));
		if (foreign != null) return fail(`invalid manifest: endpoint "${foreign}" is outside "${name}/" and "admin/${name}/"`);
		const unguarded = Object.entries(manifest.endpoints ?? {}).find(([endpoint, declared]) =>
			endpoint.startsWith('admin/') && !declared.requireModerator && !declared.requireAdmin);
		if (unguarded != null) return fail(`invalid manifest: endpoint "${unguarded[0]}" must require a moderator or an administrator`);
		if (!fs.existsSync(resolve(dir, manifest.component))) return fail(`component not found: ${manifest.component}`);
		const problem = inconsistency(manifest);
		if (problem != null) return fail(`invalid manifest: ${problem}`);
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

/** `names` is the first path segment of every core endpoint: a plugin with such an id is not loaded */
export function reserveIds(names: Iterable<string>): readonly InstalledPlugin[] {
	coreNames = new Set(names);
	installed = installedPlugins().map(plugin => plugin.manifest != null && coreNames.has(plugin.id)
		? { id: plugin.id, dir: plugin.dir, manifest: null, error: reservedError(plugin.id) }
		: plugin);
	return installed;
}

//#region Role policies

export type PluginRolePolicy = { key: string; default: boolean | number; aggregate: 'any' | 'all' | 'max' | 'min' };

let activeProvider: (() => Promise<ReadonlySet<string>>) | null = null;

/** The plugin host says which plugins are approved and turned on; without it none are */
export function setActivePluginProvider(provider: () => Promise<ReadonlySet<string>>): void {
	activeProvider = provider;
}

export async function activePluginIds(): Promise<ReadonlySet<string>> {
	return activeProvider != null && installedPlugins().length > 0 ? await activeProvider() : new Set();
}

export function pluginRolePolicies(pluginIds: ReadonlySet<string>): PluginRolePolicy[] {
	return installedPlugins().filter(plugin => pluginIds.has(plugin.id)).flatMap(plugin => Object.entries(plugin.manifest?.policies ?? {}).map(([name, policy]) => ({
		key: `${plugin.id}:${name}`,
		default: policy.default,
		aggregate: policy.aggregate,
	})));
}

// NOTE: core policy names never contain `:`, plugin ones are `<id>:<name>`
const isShown = (key: string, shown: readonly PluginRolePolicy[]) => !key.includes(':') || shown.some(policy => policy.key === key);

/** Stored policy values without those of plugins that are not active */
export function withoutHiddenPolicies<T>(stored: Record<string, T>, shown: readonly PluginRolePolicy[]): Record<string, T> {
	return Object.fromEntries(Object.entries(stored).filter(([key]) => isShown(key, shown)));
}

/** The server's base policies as shown to clients and admins: with those of active plugins only */
export async function shownBasePolicies<T extends Record<string, unknown>>(defaults: T, stored: Record<string, unknown>): Promise<T> {
	const shown = pluginRolePolicies(await activePluginIds());
	return { ...defaults, ...Object.fromEntries(shown.map(policy => [policy.key, policy.default])), ...withoutHiddenPolicies(stored, shown) };
}

/** A role's policies as shown to admins: active plugin ones are filled in like core ones, others are left out */
export async function shownRolePolicies<T>(stored: Record<string, T>, unset: (value: boolean | number) => T): Promise<Record<string, T>> {
	const shown = pluginRolePolicies(await activePluginIds());
	return { ...Object.fromEntries(shown.map(policy => [policy.key, unset(policy.default)])), ...withoutHiddenPolicies(stored, shown) };
}

/** When an admin replaces stored policies, keeps the values the admin could not see */
export async function keepHiddenPolicies<T>(before: Record<string, T>, next: Record<string, T>): Promise<Record<string, T>> {
	const shown = pluginRolePolicies(await activePluginIds());
	return { ...Object.fromEntries(Object.entries(before).filter(([key]) => !isShown(key, shown))), ...next };
}

//#endregion

export function aggregatePluginPolicy(how: PluginRolePolicy['aggregate'], values: unknown[]): boolean | number {
	switch (how) {
		case 'any': return values.some(value => value === true);
		case 'all': return values.every(value => value === true);
		case 'max': return Math.max(...values as number[]);
		case 'min': return Math.min(...values as number[]);
	}
}
