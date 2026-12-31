<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- A number between two limits that is taken as it is moved. For a place that has no room for a form -->
<template>
<div role="group" :aria-label="label">
	<MkMediaRange :modelValue="(Number(control.initial) - min) / (max - min)" @update:modelValue="ratio => set(Number(ratio))"/>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import type { FormRequirement } from 'msie/adapter/dom.contract.js';
import type { Surface } from './use-surface.js';
import MkMediaRange from '@/components/MkMediaRange.vue';

const props = defineProps<{
	surface: Surface;
	form: FormRequirement;
	label: string;
}>();

const control = computed(() => props.form.fields[0].control as Extract<FormRequirement['fields'][number]['control'], { form: 'line'; }>);
const min = computed(() => control.value.min!);
const max = computed(() => control.value.max!);

function set(ratio: number): void {
	void props.surface.submit(props.form, { [props.form.fields[0].key]: String(min.value + ratio * (max.value - min.value)) });
}
</script>
