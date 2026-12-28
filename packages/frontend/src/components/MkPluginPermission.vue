<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!--
A permission of a server plugin. The name and the description are words of the plugin: they are drawn as plain text,
beside its id and the kind of access, which the plugin cannot word, and apart from the permissions of core
-->
<template>
<span :class="$style.root">
	<span><bdi>{{ entry?.pluginName ?? pluginId }}</bdi> <span class="_monospace">({{ pluginId }})</span>: {{ access }}</span>
	<span v-if="entry?.description" :class="$style.description">{{ i18n.ts.description }}: <bdi>{{ entry.description }}</bdi></span>
</span>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import type { PluginPermission } from '@/utility/plugin-permissions.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	permission: string;
	offered: readonly PluginPermission[];
}>();

const entry = computed(() => props.offered.find(x => x.permission === props.permission));
const pluginId = computed(() => props.permission.slice(props.permission.lastIndexOf(':') + 1));
const access = computed(() => {
	if (props.permission.startsWith('write:admin:')) return i18n.ts._honiplug.accessOperateAsAdmin;
	return props.permission.startsWith('write:') ? i18n.ts._honiplug.accessOperate : i18n.ts._honiplug.accessView;
});
</script>

<style lang="scss" module>
.root {
	display: block;
	overflow-wrap: anywhere;
}

.description {
	display: block;
	margin: 2px 0 4px;
	padding-left: 8px;
	border-left: solid 3px var(--MI_THEME-divider);
	font-size: 90%;
	opacity: 0.8;
}
</style>
