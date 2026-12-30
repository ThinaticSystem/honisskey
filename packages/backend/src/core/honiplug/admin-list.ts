/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What the admin's list says of each plugin: what is installed or only has stored data, what is approved, and how it
// runs as the process that answers sees it

import { listedScreens } from './client-meta.js';
import { CORE_EVENTS, type CoreEventName } from './core-events.js';
import { approvalSubject } from './manifest/approval.js';
import { configDigestOf, effectiveConfig, requirementsOf, withoutSecretValues } from './manifest/config.js';
import { pluginFiles } from './manifest/files.js';
import { afterTurnOffOf, hasCleanUp, secretPathsIn, upstreamBase, type PluginManifest } from './manifest/manifest.js';
import { effectivePlacement, isOrdered, orderDigestOf, orderOf, placementDigestOf } from './manifest/placement.js';
import { clientSummaryOf } from './manifest/screen.js';
import { reviewDigest, type HoniPlugStateService, type PluginStatus } from './HoniPlugStateService.js';
import { clientCodeAllowed, installedPlugins } from './registry.js';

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

/** How the running of a plugin stands, as the process that answers sees it */
type RuntimeState = {
	state: 'off' | 'running' | 'starting' | 'retrying' | 'unavailable' | 'halted';
	since: string | null;
	reason: string | null;
};

const notRunning: RuntimeState = { state: 'off', since: null, reason: null };

function runtimeStateOf(status: PluginStatus, runs: Runs, hasComponent: boolean): RuntimeState {
	const wrong = (state: RuntimeState['state'], reason: string): RuntimeState => ({
		state,
		since: status.since?.toISOString() ?? null,
		reason,
	});

	if (status.halted != null) return wrong('halted', status.halted.reason);
	if (!hasComponent || !status.approved) return notRunning;
	if (status.failure != null) return wrong('unavailable', status.failure);
	if (runs === 'nothing') return notRunning;
	if (status.trouble != null) return wrong('retrying', status.trouble);

	return { state: status.preparing ? 'starting' : 'running', since: null, reason: null };
}

/** What the plugin is told about in core, in words: part of what the admin approves */
const coreEventsOf = (subscribes: readonly CoreEventName[]) => subscribes.map(name => {
	const { receives, whileOff } = CORE_EVENTS[name];
	return { name, receives, whileTurnedOff: whileOff };
});

/** Every place a plugin can send requests to, with `config` as it would be used now */
function outboundOf(manifest: PluginManifest, config: unknown) {
	return (manifest.upstreams ?? []).map(upstream => ({
		upstream: upstream.name,
		sendsTo: upstreamBase(upstream, config),
		/** The admin can change the destination with this config field; the secrets go wherever it points */
		setting: upstream.baseUrlConfig ?? null,
		whenSettingIsEmpty: upstream.defaultBaseUrl,
		secretHeader: upstream.secretHeader?.name ?? null,
		secretsSentThere: secretPathsIn(upstream.secretHeader?.value ?? ''),
	}));
}

/** What an admin chose for the plugin that counts, and where it was put among the others */
function placementOf(manifest: PluginManifest, stored: unknown) {
	const order = orderOf(manifest, stored);
	return { ...effectivePlacement(manifest, stored), ...(order === undefined ? {} : { order }) };
}

function runsOf(status: PluginStatus, afterTurnOff: ReturnType<typeof afterTurnOffOf>): Runs {
	if (!status.approved || status.failure != null) return 'nothing';
	if (status.enabled && status.configured) return 'all';
	// While not configured, only endpoints that run in any state (`run`) still answer
	const cleansUp = status.configured ? hasCleanUp(afterTurnOff) : afterTurnOff.endpoints.some(endpoint => endpoint.whenDisabled === 'run');
	return cleansUp ? 'cleanup' : 'nothing';
}

type TakenPage = Omit<Extract<Problem, { kind: 'pagePathTaken' }>, 'kind'>;

/** Not an `error`: the server side and the words of the plugin work as on any server */
function problemsOf(manifest: PluginManifest, taken: readonly TakenPage[]): Problem[] {
	const pages = taken.map(page => ({ kind: 'pagePathTaken' as const, ...page }));
	return manifest.client != null && !clientCodeAllowed() ? [{ kind: 'clientCodeNotAllowed' }, ...pages] : pages;
}

/** A plugin of which only a name and what is wrong can be said */
function notLoaded(name: string, installed: boolean, error: string, orderDigest: string) {
	return {
		name,
		installed,
		version: null,
		description: null,
		icon: null,

		client: null,
		problems: [] as Problem[],
		texts: null,
		changedFiles: [],

		error,
		enabled: false,
		configured: false,
		usable: false,

		approval: null,
		declaration: null,
		declarationDigest: null,
		coreEvents: null,
		outbound: null,
		afterTurnOff: null,

		configSchema: null,
		config: null,
		requirements: null,
		configDigest: null,
		placement: null,
		placementDigest: null,
		orderDigest,

		runtime: notRunning,
	};
}

function loaded(manifest: PluginManifest, status: PluginStatus, taken: readonly TakenPage[], orderDigest: string) {
	const { declaration, digest } = approvalSubject(manifest);
	const afterTurnOff = afterTurnOffOf(manifest);
	const wrongConfig = status.approved && !status.config.ok ? status.config.error : null;

	return {
		name: manifest.id,
		installed: true,
		version: manifest.version,
		description: manifest.description ?? null,
		icon: manifest.icon ?? null,

		client: clientSummaryOf(manifest),
		problems: problemsOf(manifest, taken),
		texts: pluginFiles(manifest).texts,
		changedFiles: status.changedFiles,

		error: status.failure ?? status.trouble ?? wrongConfig,
		enabled: status.enabled,
		configured: status.configured,
		usable: status.usable && !status.preparing,

		approval: { status: status.approval, changed: status.changed },
		declaration,
		declarationDigest: reviewDigest(digest, status.revocations),
		coreEvents: coreEventsOf(declaration.subscribes),
		outbound: outboundOf(manifest, effectiveConfig(manifest, status.adminConfig)),
		afterTurnOff,

		configSchema: manifest.config ?? null,
		config: withoutSecretValues(manifest, status.adminConfig),
		requirements: requirementsOf(manifest, status.adminConfig),
		configDigest: configDigestOf(status.adminConfig),
		placement: placementOf(manifest, status.storedPlacement),
		placementDigest: placementDigestOf(status.storedPlacement),
		orderDigest,

		runtime: runtimeStateOf(status, runsOf(status, afterTurnOff), manifest.component != null),
	};
}

export async function listPlugins(honiPlugStateService: HoniPlugStateService) {
	const installed = installedPlugins();

	// Each state is read once: what `problems` says of the pages and the other fields are of the same read
	const statuses = new Map<PluginManifest, PluginStatus>();
	await Promise.all(installed.map(async ({ manifest }) => {
		if (manifest != null) statuses.set(manifest, await honiPlugStateService.status(manifest));
	}));

	const screens = await listedScreens(honiPlugStateService, manifest => statuses.get(manifest)!);
	const taken = new Map(screens.map(screen => [screen.manifest.id, screen.taken]));

	/** Of the plugins that can be put in order; every entry of the list carries it */
	const orderDigest = orderDigestOf([...statuses]
		.filter(([manifest, status]) => status.approved && isOrdered(manifest))
		.map(([manifest, status]) => ({ manifest, stored: status.storedPlacement })));

	// Stored data whose files are gone is listed, so that an admin can delete it
	const present = new Set(installed.map(plugin => plugin.id));
	const gone = (await honiPlugStateService.namesWithData()).filter(name => !present.has(name));

	return [
		...installed.map(({ id, manifest, error }) => manifest === null
			? notLoaded(id, true, error, orderDigest)
			: loaded(manifest, statuses.get(manifest)!, taken.get(id) ?? [], orderDigest)),
		...gone.map(name => notLoaded(name, false, 'its files are not there: only its stored data is left', orderDigest)),
	];
}
