/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The places in core where something of a plugin is shown. What is only declared shows before the code is loaded

import { computed, defineAsyncComponent, markRaw, toRaw, watchEffect } from 'vue';
import type { Component } from 'vue';
import type { Tab } from '@/components/global/MkPageHeader.tabs.vue';
import type { Plugin } from '@/honiplug/plugins.js';
import type { Slots } from 'honiplug-kit/places/screen.js';
import { declaredName, itemName, parseItemName } from '@/honiplug/names.js';
import { iconClass } from '@/honiplug/icons.js';
import { assetUrl, plugins } from '@/honiplug/plugins.js';
import { titleOf, wordsOf } from '@/honiplug/words.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { navbarItemDef } from '@/navbar.js';
import * as os from '@/os.js';
import { widgets as coreWidgets } from '@/widgets/index.js';
import type { WidgetName } from '@/widgets/index.js';

export const iconOf = ({ client }: Plugin) => iconClass(client.id, client.icon, name => assetUrl(client, name));

/** Whether the user has one of the policies that a place was declared with */
function isAllowed({ client }: Plugin, policies: string[] | undefined): boolean {
	const own = $i?.policies as Record<string, boolean | number> | undefined;
	return policies == null || policies.some(name => own?.[declaredName(client.id, name)]);
}

/** While the code is loading, what it will fill is not known, and is shown as waiting */
const isFilled = ({ state, slots }: Plugin, component: (slots: Slots) => Component | undefined) => state !== 'running' || component(slots) != null;

export const pluginOf = (id: string) => plugins.value.find(({ client }) => client.id === id) ?? null;

/** Each plugin that has something for a place, in order */
export function filled<K extends keyof Slots>(slot: K): { id: string; component: NonNullable<Slots[K]>; }[] {
	return plugins.value.flatMap(({ client, slots }) => slots[slot] == null ? [] : [{ id: client.id, component: slots[slot] }]);
}

//#region Navigation

/**
 * Puts the items into the list of core, at the places that they were declared for. An item that is not for this user is
 * not there, as the bar shows all that a user has put into it
 */
function arrangeNavigation(): void {
	const items = $i == null ? [] : plugins.value.flatMap(plugin => (plugin.client.client.pages ?? []).flatMap(({ path, navigation }) => {
		const isShown = navigation != null && isAllowed(plugin, navigation.policies)
			&& isFilled(plugin, slots => slots.pages?.[path]);
		return !isShown ? [] : [{
			key: itemName(plugin.client.id, path),
			before: navigation.before,
			def: { title: pageTitle(plugin, path), icon: iconOf(plugin), to: path },
		}];
	}));

	const list = toRaw(navbarItemDef);
	const core = Object.entries(list).filter(([key]) => parseItemName(key) == null);
	const placed = (before: string | null) => items.filter(item => (core.some(([key]) => key === item.before) ? item.before : null) === before).map(({ key, def }) => [key, def] as const);
	const arranged = [...core.flatMap(entry => [...placed(entry[0]), entry]), ...placed(null)];

	for (const key of Object.keys(list)) delete navbarItemDef[key];
	Object.assign(navbarItemDef, Object.fromEntries(arranged));
}

export const pageTitle = ({ client: { id } }: Plugin, path: string) => wordsOf(id, 'pages', path) ?? titleOf(id);

//#endregion

//#region Widgets

const XWidget = defineAsyncComponent(() => import('./Widget.vue'));

/** All that a user can add: of core, and then of the plugins */
export const widgetNames = computed(() => [...coreWidgets, ...plugins.value.flatMap(plugin => (plugin.client.client.widgets ?? [])
	.filter(({ name, policies }) => isAllowed(plugin, policies) && isFilled(plugin, slots => slots.widgets?.[name]))
	.map(({ name }) => itemName(plugin.client.id, name) as WidgetName))]);

export const widgetComponent = (name: string): Component | string => parseItemName(name) == null ? `widget-${name}` : XWidget;

export function widgetTitle(name: string): string {
	const item = parseItemName(name);
	if (item == null) return i18n.ts._widgets[name as WidgetName] ?? name;
	return wordsOf(item.id, 'widgets', item.name) ?? titleOf(item.id);
}

//#endregion

export const timelineButtonTitle = (id: string) => wordsOf(id, 'timelineButton') ?? titleOf(id);

/** Buttons beside the tabs of the timeline. Without a key, a tab does not change what is shown */
export const honiPlugTimelineTabs = computed(() => ($i == null ? [] : plugins.value).filter(plugin => {
	const { timelineButton } = plugin.client.client;
	return timelineButton != null && isAllowed(plugin, timelineButton.policies) && isFilled(plugin, slots => slots.timelineButton);
}).map(plugin => ({
	title: timelineButtonTitle(plugin.client.id),
	icon: iconOf(plugin),
	iconOnly: true,
	onClick: (ev: PointerEvent) => {
		const { dispose } = os.popup(defineAsyncComponent(() => import('./TimelineWindow.vue')), {
			id: plugin.client.id,
			anchorElement: (ev.currentTarget ?? ev.target) as HTMLElement,
		}, {
			closed: () => dispose(),
		});
	},
}) as Tab));

export function startSlots(): void {
	watchEffect(arrangeNavigation);
	os.popup(markRaw(defineAsyncComponent(() => import('./Persistent.vue'))), {});
}
