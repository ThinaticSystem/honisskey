<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :data-invalid="field.messages.length > 0 || undefined">
	<MkSwitch v-if="control.form === 'boolean'" :modelValue="draft === true" :disabled="disabled" @update:modelValue="value => draft = value">
		<template #label>{{ field.label }}</template>
		<template #caption>{{ caption }}</template>
	</MkSwitch>
	<MkRadios v-else-if="control.form === 'choice'" v-model="text" :options="options">
		<template #label>{{ field.label }}</template>
		<template #caption>{{ caption }}</template>
	</MkRadios>
	<!-- A number is kept as the text that was typed, so that the schema can tell what is wrong with it -->
	<MkInput v-else v-model="text" :type="type" :min="limits.min" :max="limits.max" :step="limits.step" :disabled="disabled" :manualSave="manualSave">
		<template #label>{{ field.label }}</template>
		<template v-if="field.shape.unitText != null" #suffix>{{ field.shape.unitText }}</template>
		<template #caption>{{ caption }}</template>
	</MkInput>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import type { FieldRequirement } from 'msie/adapter/dom.contract.js';
import MkInput from '@/components/MkInput.vue';
import MkRadios from '@/components/MkRadios.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	field: FieldRequirement;
	disabled?: boolean;
	/** A text is taken when it is entered, not at each letter */
	manualSave?: boolean;
}>();

const draft = defineModel<unknown>({ required: true });
const text = computed({
	get: () => String(draft.value ?? ''),
	set: value => { draft.value = String(value ?? ''); },
});

const control = computed(() => {
	const { form } = props.field.control;
	if (form === 'multiline' || form === 'reference') throw new Error(`"${props.field.label}" cannot be drawn: the kit has no field for "${form}" yet`);
	return props.field.control;
});
const caption = computed(() => [...props.field.messages, props.field.description].filter(line => line != null).join('\n'));

const options = computed(() => {
	if (control.value.form !== 'choice') return [];
	const choices = control.value.optional ? [{ value: '', label: i18n.ts.none }, ...control.value.choices] : control.value.choices;
	return choices.map(choice => ({ ...choice, disabled: props.disabled }));
});

const type = computed(() => {
	if (control.value.form !== 'line') return 'text';
	return ({ text: 'text', uri: 'url', secret: 'password', integer: 'number', number: 'number' } as const)[control.value.input];
});

const limits = computed(() => {
	if (control.value.form !== 'line' || type.value !== 'number') return {};
	const { min, max, step, input } = control.value;
	return { min: min ?? undefined, max: max ?? undefined, step: step ?? (input === 'integer' ? 1 : 'any') };
});
</script>
