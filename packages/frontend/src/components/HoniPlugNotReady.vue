<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkLoading v-if="state === 'pending'"/>
<div v-else :class="$style.root" role="status">
	<div>{{ text }}</div>
	<MkButton v-if="state === 'failed'" @click="reload">{{ i18n.ts.reload }}</MkButton>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import type { Outcome } from '@/honiplug/outcome.js';
import MkButton from '@/components/MkButton.vue';
import { i18n } from '@/i18n.js';

// honiplug のプラグインが描く前と、読み込めない・使えない時の表示（ウィジェットの枠と、タイムラインの窓）

const props = defineProps<{
	/** done は、起きたが、ここに描く物を足さなかった */
	state: Outcome;
	/** 有効でない時の文。無ければ「利用できません」 */
	offText?: string;
}>();

const text = computed(() => {
	if (props.state === 'failed') return i18n.ts.cannotLoad;
	return (props.state === 'off' ? props.offText : undefined) ?? i18n.ts.unavailable;
});

const reload = () => window.location.reload();
</script>

<style lang="scss" module>
.root {
	display: grid;
	gap: 8px;
	justify-items: center;
	padding: 16px;
	text-align: center;
	font-size: 0.9em;
}
</style>
