<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<XContent :id="pluginId" :key="pluginId" :pick="slots => slots.settings"/>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import XContent from '@/honiplug/Content.vue';
import { iconOf, pluginOf } from '@/honiplug/slots.js';
import { titleOf } from '@/honiplug/words.js';
import { definePage } from '@/page.js';

const props = defineProps<{
	pluginId: string;
}>();

const plugin = computed(() => pluginOf(props.pluginId));

definePage(() => ({
	title: titleOf(props.pluginId),
	icon: plugin.value == null ? 'ti ti-plug' : iconOf(plugin.value),
}));
</script>
