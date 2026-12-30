/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What an admin approves when turning a plugin on, as it is shown and as a digest, and what of it changed since

import type { CoreEventName } from '../core-events.js';
import { digestOf } from '../misc/digest.js';
import { canonicalJson } from '../misc/json.js';
import { componentHash, pluginFiles } from './files.js';
import { baseUrlWith, fieldAt, type PluginManifest } from './manifest.js';
import { pluginPermission } from './permission-names.js';
import { secretFields, type ValueSchema } from './value-schema.js';

/**
 * The only parts of a manifest that are not part of what an admin approves: text for display, which changes
 * nothing the plugin can do. Everything else is, so a new kind of declaration is covered without listing it.
 */
const DESCRIPTIVE_FIELDS: readonly string[] = ['description'];

/**
 * What an admin approves when turning a plugin on (its digest): the whole manifest except `DESCRIPTIVE_FIELDS`,
 * the component's bytes, and the screen's files and words (`files`). Values the admin types into `config` are
 * not part of it. The other fields are a summary of `manifest` for reading.
 */
type PluginDeclaration = {
	manifest: Record<string, unknown>;
	/** Left out for a plugin without a component */
	componentSha256?: string;
	/** Name to SHA-256 of the files of `client/` and of the locale files. Left out when there are none */
	files?: Record<string, string>;

	upstreams: {
		name: string;
		baseUrl: string;
		defaultBaseUrl: string;
		baseUrlConfig: string | null;
		secretHeader: { name: string; value: string } | null;
		timeoutMs: number;
	}[];
	/** `readable`: the code of the plugin is given the value */
	secrets: { path: string; default: unknown; readable?: true }[];

	permissions: string[];
	endpoints: {
		name: string;
		requireCredential: boolean;
		requireModerator: boolean;
		requireAdmin: boolean;
		permission: string | null;
		whenDisabled: string;
		reachableForSec: number | null;
	}[];

	channels: { name: string; requireCredential: boolean; events: { name: string; filter: string; toOne?: true }[] }[];
	userEvents: { name: string; to: string[] }[];
	policies: { name: string; type: string; default: boolean | number; aggregate: string }[];
	moderationLogTypes: string[];
	/** Names, in the order declared. Left out for a plugin that declares none */
	achievements?: string[];

	timers: { name: string; intervalSec: number }[];
	subscribes: CoreEventName[];
	userSettings: Record<string, unknown> | null;
};

const byName = <T extends { name: string }>(items: T[]): T[] => items.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

function declarationOf(manifest: PluginManifest, componentSha256: string | undefined, files: Readonly<Record<string, string>>): PluginDeclaration {
	const config = (manifest.config ?? {}) as ValueSchema;
	const endpoints = Object.entries(manifest.endpoints ?? {});
	const channels = Object.entries(manifest.channels ?? {});

	const permissions = [
		...endpoints.flatMap(([, endpoint]) => endpoint.permission ? [pluginPermission(endpoint.permission, manifest.id)] : []),
		...channels.flatMap(([, channel]) => channel.requireCredential ? [pluginPermission('read', manifest.id)] : []),
	];

	return {
		manifest: Object.fromEntries(Object.entries(manifest).filter(([key]) => !DESCRIPTIVE_FIELDS.includes(key))),
		...(componentSha256 === undefined ? {} : { componentSha256 }),
		...(Object.keys(files).length === 0 ? {} : { files: { ...files } }),

		upstreams: byName((manifest.upstreams ?? []).map(upstream => ({
			name: upstream.name,
			baseUrl: baseUrlWith(upstream, upstream.baseUrlConfig == null ? undefined : fieldAt(config, upstream.baseUrlConfig)?.default),
			defaultBaseUrl: upstream.defaultBaseUrl,
			baseUrlConfig: upstream.baseUrlConfig ?? null,
			secretHeader: upstream.secretHeader ?? null,
			timeoutMs: upstream.timeoutMs,
		}))),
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
			// Listed only where it is declared: a plugin without it is listed without the field
			events: byName(Object.entries(channel.events).map(([event, { filter, toOne }]) => ({
				name: event,
				filter,
				...(toOne === true ? { toOne } : {}),
			}))),
		}))),
		userEvents: byName(Object.entries(manifest.userEvents ?? {}).map(([name, event]) => ({ name, to: [...event.to].sort() }))),
		policies: byName(Object.entries(manifest.policies ?? {}).map(([name, policy]) => ({
			name,
			type: policy.type,
			default: policy.default,
			aggregate: policy.aggregate,
		}))),
		moderationLogTypes: [...manifest.moderationLogTypes ?? []].sort(),
		...(manifest.achievements === undefined ? {} : { achievements: manifest.achievements.map(achievement => achievement.name) }),

		timers: byName(Object.entries(manifest.timers ?? {}).map(([name, { intervalSec }]) => ({ name, intervalSec }))),
		subscribes: [...manifest.subscribes ?? []].sort(),
		userSettings: manifest.userSettings ?? null,
	};
}

export type ApprovalSubject = { declaration: PluginDeclaration; digest: string };

const approvalSubjects = new WeakMap<PluginManifest, ApprovalSubject>();

export function approvalSubject(manifest: PluginManifest): ApprovalSubject {
	let subject = approvalSubjects.get(manifest);
	if (subject == null) {
		const files = pluginFiles(manifest);
		const declaration = declarationOf(manifest, manifest.component == null ? undefined : componentHash(manifest), files.sha256);

		// NOTE: what is left out above is left out of the digest too, so a plugin without it keeps its digest
		const approved = { manifest: declaration.manifest, componentSha256: declaration.componentSha256, files: declaration.files };
		subject = { declaration, digest: digestOf(approved) };
		approvalSubjects.set(manifest, subject);
	}

	return subject;
}

/** The files that were added, removed or changed since the approval, sorted by name */
export function changedFiles(approved: unknown, current: PluginDeclaration): string[] {
	const before = (approved as Partial<PluginDeclaration> | null)?.files ?? {};
	const after = current.files ?? {};
	return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(name => before[name] !== after[name]).sort();
}

/** Which parts of an approved manifest (or the component, or the files) are different now */
export function changedParts(approved: unknown, current: PluginDeclaration): string[] {
	const before = (approved ?? {}) as Partial<PluginDeclaration>;
	// An approval that did not keep the manifest says nothing of which part of it is different
	if (before.manifest == null) return ['manifest'];

	const keys = new Set([...Object.keys(before.manifest), ...Object.keys(current.manifest)]);
	const changed = [...keys].filter(key => canonicalJson(before.manifest![key] ?? null) !== canonicalJson(current.manifest[key] ?? null));
	if (before.componentSha256 !== current.componentSha256) changed.push('componentSha256');
	if (changedFiles(approved, current).length > 0) changed.push('files');

	return changed;
}
