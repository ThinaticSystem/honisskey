<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<FormSection v-if="field.kind === 'group'" :data-field="field.path" data-kind="group">
	<template #label>{{ title }}<span v-if="field.required" :class="$style.required">{{ i18n.ts._interactiveUiPlugins.required }}</span></template>
	<template v-if="description != null" #description>{{ description }}</template>
	<div class="_gaps_m">
		<XField v-for="child in field.fields" :key="child.path" :field="child" :form="form" :texts="texts" :disabled="disabled"/>
	</div>
</FormSection>

<!-- 秘密の値は、画面に入力の欄を作らない（サーバーの環境変数から読む） -->
<MkKeyValue v-else-if="field.kind === 'secret'" :data-field="field.path" data-kind="secret">
	<template #key>{{ title }}<span v-if="field.required" :class="$style.required">{{ i18n.ts._interactiveUiPlugins.required }}</span></template>
	<template #value>
		<div v-if="field.env != null">{{ i18n.tsx._interactiveUiPlugins.secretFromEnv({ name: field.env }) }}</div>
		<div :style="field.isSet ? undefined : { color: 'var(--MI_THEME-warn)' }">{{ field.isSet ? i18n.ts._interactiveUiPlugins.secretSet : i18n.ts._interactiveUiPlugins.secretNotSet }}</div>
		<div v-if="description != null" :class="$style.note">{{ description }}</div>
	</template>
</MkKeyValue>

<div v-else :data-field="field.path" :data-kind="field.kind">
	<MkSwitch v-if="field.kind === 'boolean'" :modelValue="value === true" :disabled="disabled" @update:modelValue="set">
		<template #label>{{ title }}<span v-if="field.required" :class="$style.required">{{ i18n.ts._interactiveUiPlugins.required }}</span><span v-if="modified" class="_modified">{{ i18n.ts.modified }}</span></template>
		<template v-if="description != null" #caption>{{ description }}</template>
	</MkSwitch>
	<MkSelect v-else-if="field.kind === 'select'" :items="options" :modelValue="selected" :disabled="disabled" @update:modelValue="set">
		<template #label>{{ title }}<span v-if="field.required" :class="$style.required">{{ i18n.ts._interactiveUiPlugins.required }}</span><span v-if="modified" class="_modified">{{ i18n.ts.modified }}</span></template>
		<template v-if="description != null" #caption>{{ description }}</template>
	</MkSelect>
	<!-- 数は、管理人が打った時（change）だけ受ける。update:modelValue は、空にされた欄を 0 にして返すので -->
	<MkInput v-else-if="field.kind === 'number'" type="number" :modelValue="typeof value === 'number' ? value : null" :min="field.min" :max="field.max" :disabled="disabled" @change="setNumber">
		<template #label>{{ title }}<span v-if="field.required" :class="$style.required">{{ i18n.ts._interactiveUiPlugins.required }}</span><span v-if="modified" class="_modified">{{ i18n.ts.modified }}</span></template>
		<template v-if="description != null" #caption>{{ description }}</template>
	</MkInput>
	<MkInput v-else-if="field.kind === 'text'" :modelValue="String(value)" :disabled="disabled" @update:modelValue="set">
		<template #label>{{ title }}<span v-if="field.required" :class="$style.required">{{ i18n.ts._interactiveUiPlugins.required }}</span><span v-if="modified" class="_modified">{{ i18n.ts.modified }}</span></template>
		<template v-if="description != null" #caption>{{ description }}</template>
	</MkInput>
	<MkTextarea v-else-if="field.kind === 'lines'" :modelValue="String(value)" :disabled="disabled" @update:modelValue="set">
		<template #label>{{ title }}<span v-if="field.required" :class="$style.required">{{ i18n.ts._interactiveUiPlugins.required }}</span><span v-if="modified" class="_modified">{{ i18n.ts.modified }}</span></template>
		<template v-if="description != null" #caption>{{ description }}</template>
	</MkTextarea>
	<MkCodeEditor v-else lang="json" :modelValue="String(value)" :disabled="disabled" @update:modelValue="set">
		<template #label>{{ title }}<span v-if="field.required" :class="$style.required">{{ i18n.ts._interactiveUiPlugins.required }}</span><span v-if="modified" class="_modified">{{ i18n.ts.modified }}</span></template>
		<template v-if="description != null" #caption>{{ description }}</template>
	</MkCodeEditor>

	<div v-if="broken" role="alert" :class="$style.error">{{ i18n.ts._interactiveUiPlugins.invalidJson }}</div>
	<button v-if="resettable" type="button" class="_textButton" :class="$style.note" :disabled="disabled" data-action="reset" @click="set(defaultValueOf(field))">{{ i18n.ts._interactiveUiPlugins.resetToDefault }}</button>
</div>
</template>

<script lang="ts" setup>
import { computed, defineAsyncComponent } from 'vue';
import { brokenPathsOf, defaultValueOf, differsFromDefault } from './interactive-ui-plugins.config.js';
import type { ConfigField, EditorValue, EditorValues } from './interactive-ui-plugins.config.js';
import XField from './interactive-ui-plugins.field.vue';
import FormSection from '@/components/form/section.vue';
import MkInput from '@/components/MkInput.vue';
import MkKeyValue from '@/components/MkKeyValue.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import MkTextarea from '@/components/MkTextarea.vue';
import type { useForm } from '@/composables/use-form.js';
import { i18n } from '@/i18n.js';
import { pluginText } from '@/interactive-ui-plugin-words.js';
import type { PluginTexts } from '@/interactive-ui-plugin-words.js';

// 設定の欄の 1 つ（組は、中を同じ決まりで）。どの部品にするかは interactive-ui-plugins.config.ts が決める

// MkCodeEditor は、色付けの定義を外（esm.sh）から読む。取れないサーバーで管理の画面ごと開けなくならないように、JSON の欄がある時だけ読む
const MkCodeEditor = defineAsyncComponent(() => import('@/components/MkCodeEditor.vue'));

const props = defineProps<{
	field: ConfigField;
	form: ReturnType<typeof useForm<EditorValues>>;
	texts: PluginTexts | null;
	disabled: boolean;
}>();

const title = computed(() => pluginText(props.texts, ['config', props.field.path, 'title']) ?? props.field.keys[props.field.keys.length - 1]);
const description = computed(() => pluginText(props.texts, ['config', props.field.path, 'description']));

// 組と秘密の欄は、値を持たない
const value = computed(() => props.form.state[props.field.path]);
const selected = computed(() => value.value as string | number | null);
const options = computed(() => props.field.kind === 'select' ? props.field.options.map(x => ({ value: x, label: String(x) })) : []);
const modified = computed(() => props.form.modifiedStates[props.field.path]);
const leaf = computed(() => props.field.kind === 'group' || props.field.kind === 'secret' ? null : props.field);
const broken = computed(() => leaf.value != null && brokenPathsOf([leaf.value], props.form.state).length > 0);
const resettable = computed(() => leaf.value != null && differsFromDefault(leaf.value, value.value));

function set(next: EditorValue): void {
	props.form.state[props.field.path] = next;
}

function setNumber(event: Event): void {
	const text = (event.target as HTMLInputElement).value;
	set(text === '' ? null : Number(text));
}
</script>

<style lang="scss" module>
.required {
	margin-left: 0.5em;
	color: var(--MI_THEME-warn);
}

.note {
	font-size: 0.85em;
}

.error {
	font-size: 0.85em;
	color: var(--MI_THEME-error);
}
</style>
