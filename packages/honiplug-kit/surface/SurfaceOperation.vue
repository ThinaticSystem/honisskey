<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- An operation, by what it takes and how it is declared: a button, a form, or a form in a folder -->
<template>
<MkFolder v-if="opening != null" @opened="open">
	<template #icon><SurfaceIcon v-if="icon != null" :surface="surface" :icon="icon"/></template>
	<template #label>{{ form.name }}</template>
	<!-- A long one is cut. It is whole in the folder -->
	<template #caption><div v-tooltip="chosen" :class="$style.chosen">{{ chosen }}</div></template>
	<SurfaceForm :surface="surface" :form="form"/>
</MkFolder>
<SurfaceForm v-else-if="form.fields.length > 0" :surface="surface" :form="form"/>
<SurfaceRun v-else :surface="surface" :form="form" :gradate="form.weight === 'primary'" rounded/>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import SurfaceForm from './SurfaceForm.vue';
import SurfaceIcon from './SurfaceIcon.vue';
import SurfaceRun from './SurfaceRun.vue';
import { folderOf, iconOf } from './vocabulary.js';
import type { FormRequirement } from 'msie/adapter/dom.contract.js';
import type { Surface } from './use-surface.js';
import MkFolder from '@/components/MkFolder.vue';

const props = defineProps<{
	surface: Surface;
	form: FormRequirement;
}>();

const icon = computed(() => iconOf(props.form.run));

const opening = computed(() => folderOf(props.form.run));

/** The current value of each input, as it is shown */
const chosen = computed(() => props.form.fields.map(({ control }) => {
	if (control.form === 'choice') return control.choices.find(({ value }) => value === control.initial)?.label;
	return control.form === 'line' ? control.initial : null;
}).filter(text => text != null).join(' '));

function open(): void {
	const form = props.surface.form(opening.value!);
	if (form != null) void props.surface.submit(form);
}
</script>

<style lang="scss" module>
.chosen {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
</style>
