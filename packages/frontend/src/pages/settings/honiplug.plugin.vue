<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="_gaps_m">
	<MkInfo v-if="isSafeMode" warn>{{ i18n.ts.pluginsAreDisabledBecauseSafeMode }}</MkInfo>

	<FormSection v-else-if="plugin != null" first>
		<template #label>{{ plugin.title }}</template>
		<div class="_gaps_s">
			<div v-for="(part, i) in plugin.parts" :key="i" v-plugin-settings="{ part, marked: markedKey(plugin.id, i, part) }"></div>
		</div>
		<HoniPlugLentParts :scope="scope"/>
	</FormSection>

	<MkLoading v-else-if="loading"/>

	<MkResult v-else type="empty"/>
</div>
</template>

<script lang="ts" setup>
import { computed, inject } from 'vue';
import type { Directive } from 'vue';
import { isSafeMode } from '@@/js/config.js';
import FormSection from '@/components/form/section.vue';
import MkInfo from '@/components/MkInfo.vue';
import { DI } from '@/di.js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import { fromPluginItems, pluginSettings, pluginSettingsMarkerId } from '@/honiplug/host/settings.js';
import { pluginIconOf, readPluginsForSettings } from '@/honiplug/launch.js';
import { HoniPlugLentParts, useHoniPlugScope } from '@/honiplug/scope.js';

const props = defineProps<{
	pluginId: string;
}>();

const scope = useHoniPlugScope();
const isReading = readPluginsForSettings(props.pluginId);
const loading = computed(isReading);
const plugin = computed(() => pluginSettings.value.find(x => x.id === props.pluginId) ?? null);

// 設定の検索の結果から開いたときの印（本体の SearchMarker と同じ読み方）。示し方は、プラグインが描画する
const injectedMarkerId = inject(DI.inAppSearchMarkerId, null);
const markerId = computed(() => injectedMarkerId?.value ?? window.location.hash.slice(1));
const markedKey = (id: string, part: number, surface: { items?: readonly { key: string; }[]; }): string | null =>
	fromPluginItems(id, () => (surface.items ?? []).filter(x => pluginSettingsMarkerId(id, part, x.key) === markerId.value).map(x => x.key))[0] ?? null;

// 中身はプラグインが描画する。ここは置き先の要素を渡して、要素がなくなるときに取り外すだけ
const unmounts = new WeakMap<Element, () => void>();
const vPluginSettings: Directive<HTMLElement, {
	part: { mount: (container: Element, marked?: string | null) => () => void; };
	marked: string | null;
}> = {
	mounted: (el, { value }) => {
		scope.own(el);
		unmounts.set(el, value.part.mount(el, value.marked));
	},

	// 示す項目が替わったら、描き直す
	updated: (el, { value, oldValue }) => {
		if (oldValue == null || value.marked === oldValue.marked) return;

		unmounts.get(el)?.();
		unmounts.set(el, value.part.mount(el, value.marked));
	},

	unmounted: (el) => {
		unmounts.get(el)?.();
		scope.release(el);
	},
};

definePage(() => ({
	title: plugin.value?.title ?? 'HoniPlug',
	icon: pluginIconOf(props.pluginId) ?? 'ti ti-plug',
}));
</script>
