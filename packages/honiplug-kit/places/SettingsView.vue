<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- The settings of a user: a state is a folder that has its operations inside, and shows the value outside -->
<template>
<div class="_gaps_s">
	<template v-for="{ name, state, operations } in shown" :key="name">
		<MkFolder v-if="state != null">
			<template #label>{{ state.name }}</template>
			<template #suffix><SurfaceContent v-if="state.body.type === 'value'" :surface="surface" :content="state.body.content"/></template>

			<div class="_gaps_m">
				<div v-if="state.purpose != null">{{ state.purpose }}</div>
				<SurfaceOperation v-for="{ key, form } in operations" :key="key" :surface="surface" :form="form"/>
			</div>
		</MkFolder>
		<template v-else>
			<SurfaceOperation v-for="{ key, form } in operations" :key="key" :surface="surface" :form="form"/>
		</template>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { operationsOf } from '../surface/offered.js';
import SurfaceContent from '../surface/SurfaceContent.vue';
import SurfaceOperation from '../surface/SurfaceOperation.vue';
import { nameOf } from './parts.js';
import type { Part } from '../plugin.js';
import type { Surface } from '../surface/use-surface.js';
import MkFolder from '@/components/MkFolder.vue';

const props = defineProps<{
	surface: Surface;
	parts: Part[];
}>();

const shown = computed(() => props.parts.flatMap(part => {
	const name = nameOf(part);
	const state = typeof part === 'string' ? null : props.surface.state(name);
	const operations = operationsOf(props.surface, typeof part === 'string' ? [part] : part.operations, null);

	return typeof part !== 'string' && !props.surface.has(name) ? [] : [{ name, state, operations }];
}));
</script>
