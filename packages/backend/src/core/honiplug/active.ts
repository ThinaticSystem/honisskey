/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What the plugins that are approved and turned on add to core: role policies and achievements. No DI dependency on
// purpose, so that core services can ask without depending on HoniPlug

import type { PluginManifest } from './manifest/manifest.js';
import { installedPlugins } from './registry.js';

//#region Role policies

type PluginRolePolicy = { key: string; default: boolean | number; aggregate: 'any' | 'all' | 'max' | 'min' };

let activeProvider: (() => Promise<ReadonlySet<string>>) | null = null;

/** HoniPlug says which plugins are approved and turned on; without it none are */
export function setActivePluginProvider(provider: () => Promise<ReadonlySet<string>>): void {
	activeProvider = provider;
}

export async function activePluginIds(): Promise<ReadonlySet<string>> {
	return activeProvider != null && installedPlugins().length > 0 ? await activeProvider() : new Set();
}

const manifestsOf = (pluginIds: ReadonlySet<string>): PluginManifest[] =>
	installedPlugins().flatMap(({ id, manifest }) => manifest != null && pluginIds.has(id) ? [manifest] : []);

export function pluginRolePolicies(pluginIds: ReadonlySet<string>): PluginRolePolicy[] {
	return manifestsOf(pluginIds).flatMap(({ id, policies }) => Object.entries(policies ?? {}).map(([name, policy]) => ({
		key: `${id}:${name}`,
		default: policy.default,
		aggregate: policy.aggregate,
	})));
}

// NOTE: core policy names never contain `:`, plugin ones are `<id>:<name>`
const isShown = (key: string, shown: readonly PluginRolePolicy[]) => !key.includes(':') || shown.some(policy => policy.key === key);

/** Stored policy values without those of plugins that are not active. Where nothing is stored, there is nothing to leave out */
export function withoutHiddenPolicies<T>(
	stored: Record<string, T> | undefined,
	shown: readonly PluginRolePolicy[],
): Record<string, T> | undefined {
	return stored && Object.fromEntries(Object.entries(stored).filter(([key]) => isShown(key, shown)));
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

export function aggregatePluginPolicy(how: PluginRolePolicy['aggregate'], values: unknown[]): boolean | number {
	switch (how) {
		case 'any': return values.some(value => value === true);
		case 'all': return values.every(value => value === true);
		case 'max': return Math.max(...values as number[]);
		case 'min': return Math.min(...values as number[]);
	}
}

//#endregion

//#region Achievements

/** Whether `<id>:<name>` is declared by a plugin that is approved and turned on */
export async function isActivePluginAchievement(name: string): Promise<boolean> {
	return manifestsOf(await activePluginIds()).some(({ id, achievements }) =>
		(achievements ?? []).some(achievement => `${id}:${achievement.name}` === name));
}

//#endregion
