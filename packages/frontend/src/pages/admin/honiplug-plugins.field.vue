<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<FormSection v-if="field.kind === 'group'" :data-field="field.path" data-kind="group">
	<template #label>{{ title }}<span v-if="field.required" :class="$style.required">{{ i18n.ts._honiplug.required }}</span></template>
	<template v-if="description != null" #description>{{ description }}</template>
	<div class="_gaps_m">
		<XField v-for="child in field.fields" :key="child.path" :field="child" :form="form" :texts="texts" :disabled="disabled"/>
	</div>
</FormSection>

<!-- 秘密の値は、画面に入力の欄を作らない（サーバーの環境変数から読む） -->
<MkKeyValue v-else-if="field.kind === 'secret'" :data-field="field.path" data-kind="secret">
	<template #key>{{ title }}<span v-if="field.required" :class="$style.required">{{ i18n.ts._honiplug.required }}</span></template>
	<template #value>
		<div v-if="field.env != null">{{ i18n.tsx._honiplug.secretFromEnv({ name: field.env }) }}</div>
		<div :style="field.isSet ? undefined : { color: 'var(--MI_THEME-warn)' }">{{ field.isSet ? i18n.ts._honiplug.secretSet : i18n.ts._honiplug.secretNotSet }}</div>
		<div v-if="field.readable" :class="$style.note">{{ i18n.ts._honiplug.secretReadByPlugin }}</div>
		<div v-if="description != null" :class="$style.note">{{ description }}</div>
	</template>
</MkKeyValue>

<div v-else :data-field="field.path" :data-kind="field.kind">
	<MkSwitch v-if="field.kind === 'boolean'" :modelValue="value === true" :disabled="disabled" @update:modelValue="set">
		<template #label>{{ title }}<span v-if="field.required" :class="$style.required">{{ i18n.ts._honiplug.required }}</span><span v-if="modified" class="_modified">{{ i18n.ts.modified }}</span></template>
		<template v-if="description != null" #caption>{{ description }}</template>
	</MkSwitch>
	<MkSelect v-else-if="field.kind === 'select'" :items="options" :modelValue="selected" :disabled="disabled" @update:modelValue="set">
		<template #label>{{ title }}<span v-if="field.required" :class="$style.required">{{ i18n.ts._honiplug.required }}</span><span v-if="modified" class="_modified">{{ i18n.ts.modified }}</span></template>
		<template v-if="description != null" #caption>{{ description }}</template>
	</MkSelect>
	<!-- 数は、管理人が打った時（change）だけ受ける。update:modelValue は、空にされた欄を 0 にして返すので -->
	<MkInput v-else-if="field.kind === 'number'" type="number" :modelValue="typeof value === 'number' ? value : null" :min="field.min" :max="field.max" :disabled="disabled" @change="setNumber">
		<template #label>{{ title }}<span v-if="field.required" :class="$style.required">{{ i18n.ts._honiplug.required }}</span><span v-if="modified" class="_modified">{{ i18n.ts.modified }}</span></template>
		<template v-if="description != null" #caption>{{ description }}</template>
	</MkInput>
	<MkInput v-else-if="field.kind === 'text'" :modelValue="String(value)" :disabled="disabled" @update:modelValue="set">
		<template #label>{{ title }}<span v-if="field.required" :class="$style.required">{{ i18n.ts._honiplug.required }}</span><span v-if="modified" class="_modified">{{ i18n.ts.modified }}</span></template>
		<template v-if="description != null" #caption>{{ description }}</template>
	</MkInput>
	<MkTextarea v-else-if="field.kind === 'lines'" :modelValue="String(value)" :disabled="disabled" @update:modelValue="set">
		<template #label>{{ title }}<span v-if="field.required" :class="$style.required">{{ i18n.ts._honiplug.required }}</span><span v-if="modified" class="_modified">{{ i18n.ts.modified }}</span></template>
		<template v-if="description != null" #caption>{{ description }}</template>
	</MkTextarea>
	<!-- 色付きの編集の欄が読めない時は、同じ値と題の、ふつうの複数行の欄 -->
	<MkTextarea v-else-if="jsonEditor === 'plain'" code pre :modelValue="String(value)" :disabled="disabled" @update:modelValue="set">
		<template #label>{{ title }}<span v-if="field.required" :class="$style.required">{{ i18n.ts._honiplug.required }}</span><span v-if="modified" class="_modified">{{ i18n.ts.modified }}</span></template>
		<template v-if="description != null" #caption>{{ description }}</template>
	</MkTextarea>
	<component :is="jsonEditor" v-else-if="jsonEditor != null" lang="json" :modelValue="String(value)" :disabled="disabled" @update:modelValue="set">
		<template #label>{{ title }}<span v-if="field.required" :class="$style.required">{{ i18n.ts._honiplug.required }}</span><span v-if="modified" class="_modified">{{ i18n.ts.modified }}</span></template>
		<template v-if="description != null" #caption>{{ description }}</template>
	</component>
	<MkLoading v-else/>

	<!-- 秘密の項目は、値ではなく環境変数の名前を書く。保存してある項目ごとに、値が在るかを出す -->
	<div v-if="secrets != null" :class="$style.note" data-secrets>
		<div>{{ i18n.tsx._honiplug.secretInList({ names: secrets.names.join(', '), example: SECRET_EXAMPLE }) }}</div>
		<div v-if="secrets.readable">{{ i18n.ts._honiplug.secretReadByPlugin }}</div>
		<div v-for="item in secrets.items" :key="item.path" :data-secret="item.path" :style="item.isSet ? undefined : { color: 'var(--MI_THEME-warn)' }">
			{{ item.path }}: <template v-if="item.env != null">{{ i18n.tsx._honiplug.secretFromEnv({ name: item.env }) }} — </template>{{ item.isSet ? i18n.ts._honiplug.secretSet : i18n.ts._honiplug.secretNotSet }}
		</div>
	</div>

	<div v-if="problemText != null" role="alert" :class="$style.error">{{ problemText }}</div>
	<button v-if="resettable" type="button" class="_textButton" :class="$style.reset" :disabled="disabled" data-action="reset" @click="set(defaultValueOf(field))">{{ i18n.ts._honiplug.resetToDefault }}</button>
</div>
</template>

<script lang="ts" setup>
import { computed, shallowRef } from 'vue';
import type { Component } from 'vue';
import { defaultValueOf, offersReset, problemOf } from './honiplug-plugins.config.js';
import type { ConfigField, EditorValue, EditorValues } from './honiplug-plugins.config.js';
import XField from './honiplug-plugins.field.vue';
import FormSection from '@/components/form/section.vue';
import MkInput from '@/components/MkInput.vue';
import MkKeyValue from '@/components/MkKeyValue.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import MkTextarea from '@/components/MkTextarea.vue';
import type { useForm } from '@/composables/use-form.js';
import { i18n } from '@/i18n.js';
import { pluginText } from '@/honiplug-plugin-words.js';
import type { PluginTexts } from '@/honiplug-plugin-words.js';

// 設定の欄の 1 つ（組は、中を同じ決まりで）。どの部品にするかは honiplug-plugins.config.ts が決める

// MkCodeEditor は、色付けの定義を外（esm.sh）から読む。取れないサーバーで管理の画面ごと開けなくならないように、JSON の欄がある時だけ読む
const EDITOR_WAIT_IN_MS = 5_000;

/** サーバーが受け付ける、秘密の項目の書き方（名前の頭は、プラグインごとに決まっている） */
const SECRET_EXAMPLE = '{ "env": "HONIPLUG_PLUGIN_<ID>__<NAME>" }';

async function loadCodeEditor(): Promise<Component> {
	const [editor, highlighter] = await Promise.all([import('@/components/MkCodeEditor.vue'), import('@/utility/code-highlighter.js')]);
	// 値の字は色付けの側が描くので、その用意が済むまでは、読めたことにしない
	await highlighter.getHighlighter();
	return editor.default;
}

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
const secrets = computed(() => props.field.kind === 'json' ? props.field.secrets ?? null : null);
/** JSON の欄の部品。読んでいる間は null、読めない（待っても読めない）時は 'plain' */
const jsonEditor = shallowRef<Component | 'plain' | null>(null);
if (props.field.kind === 'json') {
	const waited = new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('timed out')), EDITOR_WAIT_IN_MS));
	Promise.race([loadCodeEditor(), waited]).then(editor => {
		jsonEditor.value = editor;
	}, err => {
		console.warn('honiplug: failed to load the code editor:', err);
		jsonEditor.value = 'plain';
	});
}

const problemText = computed(() => {
	const problem = leaf.value == null ? null : problemOf(leaf.value, value.value);
	if (problem == null) return null;
	switch (problem.kind) {
		case 'json': return i18n.ts._honiplug.invalidJson;
		case 'integer': return i18n.ts._honiplug.notInteger;
		case 'min': return i18n.tsx._honiplug.numberTooSmall({ min: problem.limit });
		case 'max': return i18n.tsx._honiplug.numberTooLarge({ max: problem.limit });
	}
});
// 欄がまだ出ていない間は、戻す口も出さない（何を戻すのか分からない）
const resettable = computed(() => leaf.value != null && (props.field.kind !== 'json' || jsonEditor.value != null) && offersReset(leaf.value, value.value));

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

.reset {
	min-height: 32px;
	font-size: 0.85em;
}

.error {
	font-size: 0.85em;
	color: var(--MI_THEME-error);
}
</style>
