<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- Draws what a declaration shows, by default all of it. For a page that needs no layout of its own -->
<template>
<div class="_gaps">
	<template v-for="child in children" :key="child.id">
		<SurfaceForm v-if="child.type === 'form'" :surface="surface" :form="child"/>
		<SurfaceState v-else :surface="surface" :state="child"/>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import SurfaceForm from './SurfaceForm.vue';
import SurfaceState from './SurfaceState.vue';
import type { FormRequirement, StateRequirement } from 'msie/adapter/dom.contract.js';
import type { Surface } from './use-surface.js';

const props = defineProps<{
	surface: Surface;
	/** The states and operations to draw, in this order */
	only?: string[];
}>();

const names = computed(() => props.only ?? props.surface.tree.value.children.flatMap(child => child.atom ?? []));
const children = computed(() => names.value.flatMap<StateRequirement | FormRequirement>(name => props.surface.state(name) ?? props.surface.form(name) ?? []));
</script>
