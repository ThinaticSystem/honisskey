<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<FormSection v-for="plugin in pluginSettings" :key="plugin.name">
	<template #label>{{ plugin.title }}</template>
	<div class="_gaps_s">
		<div v-for="(mount, i) in plugin.mounts" :key="i" v-plugin-settings="mount"></div>
	</div>
</FormSection>
</template>

<script lang="ts" setup>
import type { Directive } from 'vue';
import FormSection from '@/components/form/section.vue';
import { pluginSettings } from '@/interactive-ui.js';

// 中身はプラグインが描画する。ここは置き先の要素を渡して、要素がなくなるときに取り外すだけ
const unmounts = new WeakMap<Element, () => void>();
const vPluginSettings: Directive<HTMLElement, (container: Element) => () => void> = {
	mounted: (el, { value }) => {
		unmounts.set(el, value(el));
	},
	unmounted: (el) => {
		unmounts.get(el)?.();
	},
};
</script>
