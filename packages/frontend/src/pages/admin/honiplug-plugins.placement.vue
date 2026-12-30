<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div class="_gaps_s" data-placement>
	<div style="font-weight: bold;">{{ i18n.ts._honiplug.placementTitle }}</div>
	<div style="opacity: 0.7; font-size: 0.85em;">{{ i18n.ts._honiplug.placementCaption }}</div>
	<MkSelect v-for="item in items" :key="item.field.id" v-model="selection[item.field.id]" :items="item.options" :disabled="busy" :data-field="item.field.id">
		<template #label>{{ item.label }}</template>
	</MkSelect>
	<div class="_buttons">
		<MkButton
			primary
			:disabled="busy || !modified"
			data-action="savePlacement"
			@click="emit('save', placementToSend(fields, selection), plugin.placementDigest)"
		>{{ i18n.ts.save }}</MkButton>
		<MkButton
			v-if="hasChoice(plugin)"
			:disabled="busy"
			data-action="resetPlacement"
			@click="emit('save', {}, plugin.placementDigest)"
		>{{ i18n.ts._honiplug.resetToDefault }}</MkButton>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import { blockedPathsOf, hasChoice, placementFieldsOf, placementToSend, sameWordsOf } from './honiplug-plugins.placement.js';
import type { Placement, PlacementField } from './honiplug-plugins.placement.js';
import type { AdminPlugin } from './honiplug-plugins.state.js';
import MkButton from '@/components/MkButton.vue';
import MkSelect from '@/components/MkSelect.vue';
import { isCorePath } from '@/honiplug/routes.js';
import { chosenName, pluginTitle } from '@/honiplug/texts.js';
import { i18n } from '@/i18n.js';

// プラグイン 1 件の、経路と名前の選び直し。ほかの管理者が先に変えて一覧を取り直したら、選びは、サーバーの物に戻る

const props = defineProps<{
	plugin: AdminPlugin;
	/** 経路と題を比べる相手（一覧の全部） */
	plugins: readonly AdminPlugin[];
	busy: boolean;
}>();

const emit = defineEmits<{
	(ev: 'save', placement: Placement, placementDigest: string | null): void;
}>();

const fields = computed(() => placementFieldsOf(props.plugin));
const selection = ref<Record<string, string>>({});

// 保存してある物か宣言が変わった時だけ、選びを合わせ直す（準備中の読み直しで、選んでいる物は消さない）
watch(() => `${props.plugin.placementDigest ?? ''}:${props.plugin.declarationDigest ?? ''}`, () => {
	selection.value = Object.fromEntries(fields.value.map(field => [field.id, field.current]));
}, { immediate: true });

const modified = computed(() => fields.value.some(field => selection.value[field.id] !== field.current));

const titleOfName = (name: string): string => pluginTitle(props.plugins.find(x => x.name === name)?.texts, name);
const wordOf = (plugin: AdminPlugin, key: string): string | null => chosenName(plugin.texts, key);

function labelOf(field: PlacementField): string {
	if (field.kind === 'path') return i18n.tsx._honiplug.pathOfPage({ path: field.target });
	return field.kind === 'pageName' ? i18n.tsx._honiplug.nameOfPage({ path: field.target }) : i18n.tsx._honiplug.nameOfWidget({ name: field.target });
}

/** 選べる物と、今の物。ほかのプラグインや本体が持っている経路は、今の物である時だけ、わけを添えて出す */
function optionsOf(field: PlacementField): { value: string; label: string; }[] {
	const blocked = field.kind === 'path' ? blockedPathsOf(props.plugins, props.plugin.name, field, isCorePath) : null;
	return field.choices.flatMap((choice, index) => {
		let text = field.kind === 'path' ? choice : wordOf(props.plugin, choice) ?? choice;
		const why = blocked?.(choice) ?? null;
		if (why != null && choice !== field.current) return [];

		if (index === 0) text = i18n.tsx._honiplug.defaultChoice({ value: text });
		if (why != null) text = 'by' in why ? i18n.tsx._honiplug.takenChoice({ value: text, by: titleOfName(why.by) }) : i18n.tsx._honiplug.coreChoice({ value: text });

		if (field.kind !== 'path') {
			const same = sameWordsOf(props.plugins, props.plugin.name, field.kind, wordOf(props.plugin, choice) ?? choice, isCorePath, wordOf);
			if (same.length > 0) text = i18n.tsx._honiplug.sameChoice({ value: text, by: same.map(titleOfName).join(i18n.ts._honiplug.listSeparator) });
		}

		return [{ value: choice, label: text }];
	});
}

const items = computed(() => fields.value.map(field => ({ field, label: labelOf(field), options: optionsOf(field) })));
</script>
