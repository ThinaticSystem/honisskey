<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<section ref="rootEl" class="_gaps_s" :aria-labelledby="titleId" data-order>
	<div :id="titleId" style="font-weight: bold;">{{ i18n.ts._honiplug.orderTitle }}</div>
	<div style="opacity: 0.7; font-size: 0.85em;">{{ i18n.ts._honiplug.orderCaption }}</div>
	<ol class="_gaps_s" style="margin: 0; padding: 0; list-style: none;">
		<li v-for="(name, index) in names" :key="name" :data-order-row="name" style="display: flex; align-items: center; flex-wrap: wrap; gap: 8px;">
			<span style="flex: 1; min-width: 8em; overflow-wrap: anywhere;">{{ titleOf(name) }}</span>
			<MkButton
				small
				:disabled="busy || index === 0"
				:aria-label="i18n.tsx._honiplug.moveUpOf({ name: titleOf(name) })"
				data-step="-1"
				@click="move(name, -1)"
			><i class="ti ti-arrow-up" aria-hidden="true"></i> {{ i18n.ts._honiplug.moveUp }}</MkButton>
			<MkButton
				small
				:disabled="busy || index === names.length - 1"
				:aria-label="i18n.tsx._honiplug.moveDownOf({ name: titleOf(name) })"
				data-step="1"
				@click="move(name, 1)"
			><i class="ti ti-arrow-down" aria-hidden="true"></i> {{ i18n.ts._honiplug.moveDown }}</MkButton>
		</li>
	</ol>
	<div class="_buttons">
		<MkButton primary :disabled="busy || !modified" data-action="saveOrder" @click="emit('save', names, digest)">{{ i18n.ts.save }}</MkButton>
	</div>
	<div aria-live="polite" style="position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap;">{{ announced }}</div>
</section>
</template>

<script lang="ts" setup>
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue';
import { currentOrderOf, moved } from './honiplug-plugins.order.js';
import type { AdminPlugin } from './honiplug-plugins.state.js';
import MkButton from '@/components/MkButton.vue';
import { coreNavigationKeys } from '@/honiplug/host/navigation.js';
import { pluginTitle } from '@/honiplug/texts.js';
import { i18n } from '@/i18n.js';

// プラグインのナビの項目とタイムラインのボタンを、管理者が並べる。「上へ」「下へ」で並べて、保存する。ほかの管理者が先に変えたら、サーバーが断り、今の順に戻る

const props = defineProps<{
	plugins: readonly AdminPlugin[];
	/** 全部の件が持つ、いまの並びの印 */
	digest: string;
	busy: boolean;
}>();

const emit = defineEmits<{
	(ev: 'save', ids: string[], orderDigest: string): void;
}>();

const titleId = useId();
const rootEl = useTemplateRef('rootEl');
const current = computed(() => currentOrderOf(props.plugins, coreNavigationKeys()));
const names = ref<string[]>([]);
const announced = ref('');

// サーバーの順が変わった時だけ、並べている物を戻す（準備中の読み直しでは、消さない）
watch(() => `${props.digest}:${current.value.join()}`, () => {
	names.value = current.value;
}, { immediate: true });

const modified = computed(() => names.value.join() !== current.value.join());

const titleOf = (name: string): string => pluginTitle(props.plugins.find(x => x.name === name)?.texts, name);

async function move(name: string, step: -1 | 1): Promise<void> {
	names.value = moved(names.value, name, step);
	announced.value = i18n.tsx._honiplug.orderMoved({ name: titleOf(name), position: names.value.indexOf(name) + 1 });
	await nextTick();

	// 行が動くとフォーカスが外れるので、同じ口へ戻す。端に着いて押せなくなったら、反対の口へ
	const row = rootEl.value?.querySelector(`[data-order-row="${CSS.escape(name)}"]`);
	const same = row?.querySelector<HTMLButtonElement>(`[data-step="${step}"]`);
	(same?.disabled ? row?.querySelector<HTMLButtonElement>(`[data-step="${-step}"]`) : same)?.focus();
}
</script>
