/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What the admin's list says of each plugin: what is installed or only has stored data, what is approved, and how it
// runs as the process that answers sees it

import { approvalSubject, afterTurnOffOf, clientCodeAllowed, clientSummaryOf, installedPlugins, outboundOf, pluginFiles, type PluginManifest } from './plugin-registry.js';
import { configDigestOf, effectiveConfig, requirementsOf, withoutSecretValues } from './plugin-config.js';
import { effectivePlacement, isOrdered, orderDigestOf, orderOf, placementDigestOf } from './plugin-placement.js';
import { CORE_EVENTS, type CoreEventName } from './core-events.js';
import { reviewDigest, type PluginStateService, type PluginStatus } from './PluginStateService.js';

/** Something about this server that keeps a part of a plugin from working. More kinds may be added */
type Problem =
	| { kind: 'clientCodeNotAllowed' }
	/**
	 * An earlier plugin has this page path, so this one is not listed with it. Where the page has alternatives:
	 * `as` is the path it would be opened at now, `free` the choices that no plugin holds
	 */
	| { kind: 'pagePathTaken'; path: string; by: string; as?: string; free?: string[] };

/** What of a plugin runs now: everything, only what it declares for the time it is turned off, or nothing */
type Runs = 'all' | 'cleanup' | 'nothing';

/** How the running of a plugin stands, as the process that answers sees it. More states may be added */
type RuntimeState = {
	state: 'off' | 'running' | 'starting' | 'retrying' | 'unavailable' | 'halted' | (string & {});
	since: string | null;
	reason: string | null;
};

const notRunning: RuntimeState = { state: 'off', since: null, reason: null };

function runtimeStateOf(status: PluginStatus, runs: Runs, hasComponent: boolean): RuntimeState {
	const wrong = (state: RuntimeState['state'], reason: string): RuntimeState => ({ state, since: status.since?.toISOString() ?? null, reason });
	if (status.halted != null) return wrong('halted', status.halted.reason);
	if (!hasComponent || !status.approved) return notRunning;
	if (status.failure != null) return wrong('unavailable', status.failure);
	if (runs === 'nothing') return notRunning;
	if (status.trouble != null) return wrong('retrying', status.trouble);
	return { state: status.preparing ? 'starting' : 'running', since: null, reason: null };
}

export async function listPlugins(pluginStateService: PluginStateService) {
	// Each state is read once: what `problems` says of the pages and the other fields are of the same read
	const statuses = new Map<PluginManifest, PluginStatus>();
	await Promise.all(installedPlugins().map(async ({ manifest }) => {
		if (manifest != null) statuses.set(manifest, await pluginStateService.status(manifest));
	}));
	const statusOf = (manifest: PluginManifest) => statuses.get(manifest)!;
	const taken = new Map((await pluginStateService.listedScreens(statusOf)).map(screen => [screen.manifest.id, screen.taken]));
	/** Of the plugins that can be put in order; every entry of the list carries it */
	const orderDigest = orderDigestOf([...statuses].filter(([manifest, status]) => status.approved && isOrdered(manifest)).map(([manifest, status]) => ({ manifest, stored: status.storedPlacement })));
	/** A plugin of which only a name and what is wrong can be said */
	const notLoaded = (name: string, installed: boolean, error: string) => ({ name, installed, version: null, description: null, icon: null, client: null, problems: [] as Problem[], texts: null, changedFiles: [], error, enabled: false, configured: false, usable: false, approval: null, declaration: null, declarationDigest: null, coreEvents: null, outbound: null, runs: 'nothing' as Runs, afterTurnOff: null, configSchema: null, config: null, requirements: null, configDigest: null, placement: null, placementDigest: null, orderDigest, runtime: notRunning });
	// Stored data whose files are gone is listed, so that an admin can delete it
	const present = new Set(installedPlugins().map(plugin => plugin.id));
	const gone = (await pluginStateService.namesWithData()).filter(name => !present.has(name));
	return [...await Promise.all(installedPlugins().map(async installed => {
		if (installed.manifest == null) return notLoaded(installed.id, true, installed.error);
		const manifest = installed.manifest;
		const status = statusOf(manifest);
		const { declaration, digest } = approvalSubject(manifest);
		const afterTurnOff = afterTurnOffOf(manifest);
		const hasCleanup = afterTurnOff.endpoints.length + afterTurnOff.timers.length + afterTurnOff.events.length > 0;
		const problem = status.failure
			?? status.trouble
			?? (status.approval === 'changed' ? `review required: what was approved changed (${status.changed.join(', ')}). Nothing runs, clean-up included, and events that happen meanwhile are not delivered later` : null)
			?? (status.preparing ? 'preparing' : null)
			?? (!status.approved ? null : status.config.ok ? (status.config.missing.length > 0 ? `not set: ${status.config.missing.join(', ')}` : null) : status.config.error);
		// While not configured, only endpoints that run in any state (`run`) still answer
		const runsUnconfigured = afterTurnOff.endpoints.some(endpoint => endpoint.whenDisabled === 'run');
		const runs: Runs = !status.approved || status.failure != null ? 'nothing'
			: status.enabled && status.configured ? 'all'
			: (status.configured ? hasCleanup : runsUnconfigured) ? 'cleanup' : 'nothing';
		return {
			name: installed.id,
			installed: true,
			version: manifest.version,
			description: manifest.description ?? null,
			icon: manifest.icon ?? null,
			client: clientSummaryOf(manifest),
			// Not an `error`: the server side and the words of the plugin work as on any server
			problems: [
				...(manifest.client != null && !clientCodeAllowed() ? [{ kind: 'clientCodeNotAllowed' }] : []),
				...(taken.get(manifest.id) ?? []).map(page => ({ kind: 'pagePathTaken', ...page })),
			] as Problem[],
			texts: pluginFiles(manifest).texts,
			changedFiles: status.changedFiles,
			error: problem,
			enabled: status.enabled,
			configured: status.configured,
			usable: status.usable && !status.preparing,
			approval: { status: status.approval, changed: status.changed },
			declaration,
			declarationDigest: reviewDigest(digest, status.revocations),
			// What the plugin is told about in core, in words: part of what the admin approves
			coreEvents: declaration.subscribes.map(name => ({ name, receives: CORE_EVENTS[name as CoreEventName].receives, whileTurnedOff: CORE_EVENTS[name as CoreEventName].whileOff })),
			outbound: outboundOf(manifest, effectiveConfig(manifest, status.adminConfig)),
			runs,
			afterTurnOff,
			configSchema: manifest.config ?? null,
			config: withoutSecretValues(manifest, status.adminConfig),
			requirements: requirementsOf(manifest, status.adminConfig),
			configDigest: configDigestOf(status.adminConfig),
			placement: { ...effectivePlacement(manifest, status.storedPlacement), ...(orderOf(manifest, status.storedPlacement) === undefined ? {} : { order: orderOf(manifest, status.storedPlacement) }) },
			placementDigest: placementDigestOf(status.storedPlacement),
			orderDigest,
			runtime: runtimeStateOf(status, runs, manifest.component != null),
		};
	})), ...gone.map(name => notLoaded(name, false, 'its files are not there: only its stored data is left'))];
}
