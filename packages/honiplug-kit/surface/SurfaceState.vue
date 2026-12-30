<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<section class="_gaps_s" :aria-labelledby="id" :aria-busy="state.loading">
	<h3 :id="id" :class="$style.name">{{ state.name }}</h3>
	<div v-if="state.purpose" :class="$style.purpose">{{ state.purpose }}</div>

	<!-- The slot is for a plugin that draws the value by itself -->
	<div v-if="state.body.type === 'failure'" class="_gaps_s">
		<MkInfo warn>{{ state.body.message }}</MkInfo>
		<div v-if="state.reading != null">
			<MkButton inline @click="surface.submit(state.reading.form)"><i class="ti ti-reload"></i> {{ i18n.ts.retry }}</MkButton>
		</div>
	</div>
	<MkLoading v-else-if="isFirstRead"/>
	<slot v-else>
		<ul v-if="state.body.type === 'list'" class="_gaps_s" :class="$style.list">
			<li v-for="item in state.body.items" :key="String(item.key)" class="_panel" :class="$style.item">
				<SurfaceContent :surface="surface" :content="item.content.content"/>
			</li>
		</ul>
		<div v-else-if="state.body.content.form === 'empty'">{{ state.body.empty ?? i18n.ts.nothing }}</div>
		<SurfaceContent v-else :surface="surface" :content="state.body.content"/>
	</slot>

	<template v-for="{ toward, form } in state.reading?.more" :key="toward">
		<MkButton v-if="form != null" rounded :aria-disabled="form.busy" @click="surface.submit(form)">{{ i18n.ts.loadMore }}</MkButton>
	</template>
</section>
</template>

<script lang="ts" setup>
import { computed, useId } from 'vue';
import SurfaceContent from './SurfaceContent.vue';
import type { StateRequirement } from 'msie/adapter/dom.contract.js';
import type { Surface } from './use-surface.js';
import MkButton from '@/components/MkButton.vue';
import MkInfo from '@/components/MkInfo.vue';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	surface: Surface;
	state: StateRequirement;
}>();

const id = useId();
const isFirstRead = computed(() => {
	const { body, reading } = props.state;
	return reading != null && reading.auto && reading.phase !== 'loaded' && body.type === 'value' && body.content.form === 'empty';
});
</script>

<style lang="scss" module>
.name {
	margin: 0;
	font-size: 1em;
}

.purpose {
	font-size: 0.85em;
	opacity: 0.75;
	white-space: pre-wrap;
}

.list {
	margin: 0;
	padding: 0;
	list-style: none;
}

.item {
	padding: 16px;
}
</style>
