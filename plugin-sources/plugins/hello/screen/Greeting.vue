<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- A place of its own look is a Vue component. It takes what it needs from the declaration, by name -->
<template>
<div :class="$style.root">
	<MkLoading v-if="greeting == null"/>
	<span v-else :class="$style.text">{{ greeting }}</span>
	<SurfaceRun :surface="surface" :form="surface.form('again')!" iconOnly rounded/>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { MkLoading, SurfaceRun } from 'honiplug-kit';
import type { Surface } from 'honiplug-kit';

const props = defineProps<{
	surface: Surface;
}>();

const greeting = computed(() => props.surface.value<string>('greeting'));
</script>

<style module>
.root {
	display: flex;
	align-items: center;
	gap: 12px;
	padding: 16px;
}

.text {
	flex: 1;
	font-size: 1.2em;
	overflow-wrap: anywhere;
}
</style>
