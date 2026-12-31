<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<form v-if="isOffered(form)" ref="formEl" class="_gaps_m" novalidate @submit.prevent="run">
	<SurfaceField
		v-for="field in form.fields"
		:key="field.key"
		:modelValue="drafts[field.key]"
		:field="field"
		:disabled="!form.run.enabled"
		:manualSave="immediate"
		@update:modelValue="value => edit(field.key, value)"
	/>
	<template v-if="!immediate">
		<SurfaceRun :surface="surface" :form="form" submits/>
		<div v-if="refusalText(form)" :class="$style.refusal">{{ refusalText(form) }}</div>
		<SurfaceContent v-if="form.result?.content" :surface="surface" :content="form.result.content"/>
	</template>
</form>
</template>

<script lang="ts" setup>
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import { initialDrafts } from './drafts.js';
import { isOffered } from './offered.js';
import SurfaceContent from './SurfaceContent.vue';
import SurfaceField from './SurfaceField.vue';
import SurfaceRun from './SurfaceRun.vue';
import { refusalText } from './texts.js';
import { isImmediate } from './vocabulary.js';
import type { FormRequirement } from 'msie/adapter/dom.contract.js';
import type { Surface } from './use-surface.js';

const props = defineProps<{
	surface: Surface;
	form: FormRequirement;
}>();

const immediate = computed(() => isImmediate(props.form.run));
const formEl = useTemplateRef('formEl');
const drafts = ref(initialDrafts(props.form.fields));
let isEdited = false;
let isRunning = false;

// The current value of what is to be changed arrives later, or is changed elsewhere
watch(() => JSON.stringify(initialDrafts(props.form.fields)), () => {
	if (!isEdited) drafts.value = initialDrafts(props.form.fields);
});

function edit(key: string, value: unknown): void {
	drafts.value[key] = value;
	isEdited = true;
	if (immediate.value && !isRunning) void run();
}

async function run(): Promise<void> {
	const sent = JSON.stringify(drafts.value);
	isRunning = true;
	const isDone = await props.surface.submit(props.form, JSON.parse(sent));
	isRunning = false;
	await nextTick();

	if (JSON.stringify(drafts.value) !== sent) {
		// Changed while it ran
		if (immediate.value) await run();
		return;
	}

	const invalid = formEl.value?.querySelector<HTMLElement>('[data-invalid] input');
	if (!isDone && invalid != null) {
		invalid.focus();
	} else if (immediate.value || (isDone && props.form.reads == null)) {
		isEdited = false;
		drafts.value = initialDrafts(props.form.fields);
	}
}
</script>

<style lang="scss" module>
.refusal {
	font-size: 0.85em;
	color: color(from var(--MI_THEME-fg) srgb r g b / 0.75);
}
</style>
