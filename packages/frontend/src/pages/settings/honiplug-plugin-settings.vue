<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<FormSection v-if="pluginSettings.length > 0">
	<template #label>{{ i18n.ts._honiplug.title }}</template>
	<template #description>{{ i18n.ts._honiplug.settingsCaption }}</template>
	<FormSection v-for="(plugin, n) in pluginSettings" :key="plugin.name" :first="n === 0">
		<template #label>{{ plugin.title }}</template>
		<div class="_gaps_s">
			<div v-for="(part, i) in plugin.parts" :key="i" v-plugin-settings="{ part, marked: markedKey(plugin.name, i, part) }"></div>
		</div>
	</FormSection>
	<HoniPlugParts :scope="scope"/>
</FormSection>
</template>

<script lang="ts" setup>
import { computed, inject } from 'vue';
import type { Directive } from 'vue';
import FormSection from '@/components/form/section.vue';
import { DI } from '@/di.js';
import { i18n } from '@/i18n.js';
import { fromPluginItems, pluginSettings, pluginSettingsMarkerId } from '@/honiplug.js';
import { HoniPlugParts, useHoniPlugScope } from '@/honiplug-scope.js';

const scope = useHoniPlugScope();

// 設定の検索の結果から開いたときの印（本体の SearchMarker と同じ読み方）。示し方は、プラグインが描画する
const injectedMarkerId = inject(DI.inAppSearchMarkerId, null);
const markerId = computed(() => injectedMarkerId?.value ?? window.location.hash.slice(1));
const markedKey = (name: string, part: number, surface: { items?: readonly { key: string; }[]; }): string | null => fromPluginItems(name, () => (surface.items ?? []).filter(x => pluginSettingsMarkerId(name, part, x.key) === markerId.value).map(x => x.key))[0] ?? null;

// 中身はプラグインが描画する。ここは置き先の要素を渡して、要素がなくなるときに取り外すだけ
const unmounts = new WeakMap<Element, () => void>();
const vPluginSettings: Directive<HTMLElement, { part: { mount: (container: Element, marked?: string | null) => () => void; }; marked: string | null; }> = {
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
</script>
