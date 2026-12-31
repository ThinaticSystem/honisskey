<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- What goes on, on every page. Nothing, when nothing does -->
<template>
<div v-if="shown.length > 0" class="_acrylic" :class="$style.root" role="region" :aria-label="name">
	<template v-for="({ key, users, only, title, page }, i) in shown" :key="key">
		<hr v-if="i > 0" :class="$style.divider">
		<SurfaceUser v-for="{ thing, user } in users" :key="thing.key" :surface="surface" :thing="thing" :user="user" :only="only" :title="title" :page="page" compact/>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { thingsOf } from '../surface/offered.js';
import SurfaceUser from '../surface/SurfaceUser.vue';
import { nameOf } from './parts.js';
import type { Part } from '../plugin.js';
import type { Surface } from '../surface/use-surface.js';

const props = defineProps<{
	surface: Surface;
	parts: Part[];
	name: string;
}>();

const shown = computed(() => props.parts.flatMap(part => {
	const state = props.surface.state(nameOf(part));
	if (state == null) return [];

	const users = thingsOf(state).flatMap(thing => {
		const user = props.surface.userOf(thing);
		return user == null ? [] : [{ thing, user }];
	});
	const { operations: only, page } = typeof part === 'string' ? {} : part;
	// What is not a list is about the state, which has a name
	return users.length === 0 ? [] : [{ key: state.atom, users, only, page, title: state.body.type === 'list' ? undefined : state.name }];
}));
</script>

<style lang="scss" module>
.root {
	display: grid;
	gap: 8px;
	box-sizing: border-box;
	width: 324px;
	max-width: 100%;
	max-height: 100%;
	padding: 8px 12px;
	overflow-y: auto;
	border-radius: 16px;
	box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
}

.divider {
	width: 100%;
	margin: 0;
	border: none;
	border-top: solid 0.5px var(--MI_THEME-divider);
}
</style>
