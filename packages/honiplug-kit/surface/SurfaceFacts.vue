<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- What there is to say about a user: numbers that are declared with words, and what is true now and has an icon or a tone. The rest is for conditions -->
<template>
<template v-for="fact in facts" :key="fact.text">
	<div v-if="compact" :class="[$style.compact, { [$style.warn]: fact.warn }]" :role="fact.warn ? 'status' : undefined">
		<span aria-hidden="true"><SurfaceIcon v-if="fact.icon != null" :surface="surface" :icon="fact.icon"/> {{ fact.shortText }}</span>
		<span :class="$style.spoken">{{ fact.text }}</span>
	</div>
	<MkInfo v-else-if="fact.warn" warn>{{ fact.text }}</MkInfo>
	<div v-else :class="$style.fact"><SurfaceIcon v-if="fact.icon != null" :surface="surface" :icon="fact.icon"/> {{ fact.text }}</div>
</template>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import SurfaceIcon from './SurfaceIcon.vue';
import { iconOf } from './vocabulary.js';
import type { Content } from 'msie/adapter/dom.contract.js';
import type { Surface } from './use-surface.js';
import MkInfo from '@/components/MkInfo.vue';

const props = defineProps<{
	surface: Surface;
	content: Content;
	compact?: boolean;
}>();

const facts = computed(() => (props.content.form === 'pairs' ? props.content.pairs : []).flatMap(pair => {
	const icon = iconOf(pair);
	if (pair.valueText != null) return [{ text: pair.valueText, shortText: pair.shortValueText ?? pair.valueText, warn: false, icon }];
	if (pair.content.form !== 'boolean' || !pair.content.value || (icon == null && pair.tone == null)) return [];
	return [{ text: pair.term, shortText: pair.term, warn: pair.tone === 'warning', icon }];
}));
</script>

<style lang="scss" module>
.fact {
	font-weight: bold;
	color: var(--MI_THEME-accent);
}

.compact {
	overflow: hidden;
	font-size: 0.8em;
	opacity: 0.8;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.warn {
	color: var(--MI_THEME-warn);
}

// Not seen, but read
.spoken {
	position: absolute;
	clip-path: inset(50%);
	overflow: hidden;
	width: 1px;
	height: 1px;
	margin: -1px;
}
</style>
