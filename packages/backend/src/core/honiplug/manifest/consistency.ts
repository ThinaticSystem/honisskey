/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What a manifest that has the right shape may still have wrong, as far as it says so itself: each function gives the
// first problem in words, or null. Like the check of the shape, all of it takes time linear in the size of the manifest

import {
	COMPONENT_FIELDS,
	FORBIDDEN_HEADERS,
	LOAD_TIMES,
	SIGNED_OUT_LOAD_TIMES,
	fieldAt,
	isPlainHttpUrl,
	pathsOf,
	secretPathsIn,
	type PluginManifest,
} from './manifest.js';
import { schemaProblem, secretFields, type ValueSchema } from './value-schema.js';

/** C0, DEL and C1 */
const CONTROL_CHARACTER = /\p{Cc}/u;

/** Why the endpoints of the plugin `id` would pass for those of core or let anyone administer it, or null */
export function endpointNamesProblem(id: string, manifest: PluginManifest): string | null {
	const endpoints = Object.entries(manifest.endpoints ?? {});
	// NOTE: endpoints live below the plugin's own path, so a plugin cannot take or imitate a core endpoint
	const foreign = endpoints.find(([name]) => !(name.startsWith(`${id}/`) || name.startsWith(`admin/${id}/`)) || !/^[a-zA-Z0-9/-]+$/.test(name));
	if (foreign !== undefined) return `endpoint "${foreign[0]}" is outside "${id}/" and "admin/${id}/"`;
	const unguarded = endpoints.find(([name, declared]) => name.startsWith('admin/') && !declared.requireModerator && !declared.requireAdmin);
	return unguarded === undefined ? null : `endpoint "${unguarded[0]}" must require a moderator or an administrator`;
}

/** Why a manifest without a component has nothing to run what it declares, or null */
export function sidesProblem(manifest: PluginManifest): string | null {
	if (manifest.component != null) return null;
	if (manifest.client == null) return 'it needs a "component", a "client" or both';
	const serverSide = COMPONENT_FIELDS.find(field => manifest[field] !== undefined);
	return serverSide === undefined ? null : `"${serverSide}" needs a "component"`;
}

/** Why a manifest that has the right shape still cannot work, or null */
export function inconsistency(manifest: PluginManifest): string | null {
	return endpointsProblem(manifest)
		?? pagesProblem(manifest)
		?? widgetsProblem(manifest)
		?? loadTimesProblem(manifest)
		?? shownToProblem(manifest)
		?? achievementsProblem(manifest)
		?? policiesProblem(manifest)
		?? valueSchemasProblem(manifest)
		?? requiresProblem(manifest)
		?? upstreamsProblem(manifest);
}

function loadTimesProblem(manifest: PluginManifest): string | null {
	for (const [who, times] of [['signedIn', LOAD_TIMES], ['signedOut', SIGNED_OUT_LOAD_TIMES]] as const) {
		const time = manifest.client?.load?.[who];
		if (time !== undefined && !(times as readonly string[]).includes(time)) {
			return `client.load.${who}: ${JSON.stringify(time)} is not one of ${times.join(', ')}`;
		}
	}

	return null;
}

/** Only a policy that says yes or no, and that this manifest declares, can decide whom a part is shown to */
function shownToProblem(manifest: PluginManifest): string | null {
	const listed = [
		...(manifest.client?.pages ?? []).flatMap(page => (page.navigation?.policies ?? []).map(name => ({ where: 'client.pages', name }))),
		...(manifest.client?.widgets ?? []).flatMap(widget => (widget.policies ?? []).map(name => ({ where: 'client.widgets', name }))),
		...(manifest.client?.timelineButton?.policies ?? []).map(name => ({ where: 'client.timelineButton', name })),
	];

	const declared = manifest.policies ?? {};
	const bad = listed.find(({ name }) => !Object.hasOwn(declared, name) || declared[name].type !== 'boolean');
	return bad === undefined ? null : `${bad.where}: policies: "${bad.name}" is not a boolean policy that the manifest declares`;
}

function endpointsProblem(manifest: PluginManifest): string | null {
	for (const [name, endpoint] of Object.entries(manifest.endpoints ?? {})) {
		const problem = schemaProblem(endpoint.params, 'params');
		if (problem != null) return `endpoint "${name}": invalid params: ${problem}`;
		if (endpoint.unavailableError != null && !Object.hasOwn(endpoint.errors ?? {}, endpoint.unavailableError)) {
			return `endpoint "${name}": unavailableError is not one of its errors`;
		}

		// Reading must not make someone reachable: a screen that merely opens would collect every visitor
		if (endpoint.reachableForSec != null && !(endpoint.requireCredential && endpoint.permission === 'write')) {
			return `endpoint "${name}": reachableForSec needs a signed-in \`write\` endpoint`;
		}
	}

	return null;
}

function pathProblem(path: string): string | null {
	// A client would read it as another site
	if (path.startsWith('//')) return 'starts with "//"';
	// A browser reads `\` as `/`, so `/\example.com` is another site too
	if (path.includes('\\')) return 'has a backslash';
	if (CONTROL_CHARACTER.test(path)) return 'has a control character';
	// The router of the client drops empty parts: `/a/` and `/a//b` are its `/a` and `/a/b`, but as text they
	// would pass as other paths than those of another plugin
	if (path !== '/' && path.endsWith('/')) return 'ends with "/"';
	if (path.includes('//')) return 'has "//"';
	return null;
}

function pagesProblem(manifest: PluginManifest): string | null {
	const paths = new Set<string>();

	// Alternatives are paths like any other, and none may be offered twice, or a plugin could collide with itself
	for (const path of (manifest.client?.pages ?? []).flatMap(pathsOf)) {
		const problem = pathProblem(path) ?? (paths.has(path) ? 'is listed twice' : null);
		if (problem !== null) return `client.pages: ${JSON.stringify(path)} ${problem}`;
		paths.add(path);
	}

	return null;
}

function widgetsProblem(manifest: PluginManifest): string | null {
	const pages = (manifest.client?.pages ?? []).map(page => page.path);
	const names = new Set<string>();

	for (const { name, page } of manifest.client?.widgets ?? []) {
		if (names.has(name)) return `client.widgets: "${name}" is declared twice`;
		names.add(name);
		if (page !== undefined && !pages.includes(page)) {
			return `client.widgets: "${name}": page ${JSON.stringify(page)} is not the path of one of client.pages`;
		}
	}

	return null;
}

function achievementsProblem(manifest: PluginManifest): string | null {
	const names = new Set<string>();
	for (const { name } of manifest.achievements ?? []) {
		if (names.has(name)) return `achievements: "${name}" is declared twice`;
		names.add(name);
	}
	return null;
}

function policiesProblem(manifest: PluginManifest): string | null {
	for (const [name, { type, default: value, aggregate }] of Object.entries(manifest.policies ?? {})) {
		const boolean = type === 'boolean';
		const fits = boolean ? typeof value === 'boolean' : Number.isSafeInteger(value);
		if (!fits) return `policy "${name}": default is not of type ${type}`;
		if (boolean !== (aggregate === 'any' || aggregate === 'all')) return `policy "${name}": aggregate "${aggregate}" does not fit type ${type}`;
	}

	return null;
}

function valueSchemasProblem(manifest: PluginManifest): string | null {
	for (const what of ['config', 'userSettings'] as const) {
		const problem = manifest[what] == null ? null : schemaProblem(manifest[what], what);
		if (problem != null) return `${what}: invalid schema: ${problem}`;
	}

	if (manifest.userSettings != null && (manifest.userSettings as ValueSchema).properties == null) {
		return 'userSettings: must be an object schema with properties';
	}

	return null;
}

function requiresProblem(manifest: PluginManifest): string | null {
	const missing = (manifest.requires ?? []).find(path => fieldAt(manifest.config, path) == null);
	return missing === undefined ? null : `requires: "${missing}" is not a config field`;
}

function upstreamsProblem(manifest: PluginManifest): string | null {
	const secrets = new Set(secretFields(manifest.config ?? {}).map(field => field.path));
	const names = new Set<string>();

	for (const { name, defaultBaseUrl, baseUrlConfig, secretHeader } of manifest.upstreams ?? []) {
		if (names.has(name)) return `upstream "${name}" is declared twice`;
		names.add(name);
		if (!isPlainHttpUrl(defaultBaseUrl)) return `upstream "${name}": defaultBaseUrl is not a plain http(s) URL`;
		if (baseUrlConfig != null && fieldAt(manifest.config, baseUrlConfig)?.type !== 'string') {
			return `upstream "${name}": baseUrlConfig is not a string config field`;
		}
		if (secretHeader != null && FORBIDDEN_HEADERS.has(secretHeader.name.toLowerCase())) {
			return `upstream "${name}": the header "${secretHeader.name}" cannot carry a secret`;
		}

		const unknown = secretPathsIn(secretHeader?.value ?? '').find(path => !secrets.has(path));
		if (unknown !== undefined) return `upstream "${name}": "${unknown}" is not a secret config field`;
	}

	return null;
}
