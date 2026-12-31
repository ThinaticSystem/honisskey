<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- What can be done with a user, where core shows them. Looks like the buttons of core around it -->
<template>
<div v-if="operations.length > 0" :class="$style[look]">
	<template v-for="{ key, form } in operations" :key="key">
		<SurfaceRun v-if="look === 'admin'" :surface="surface" :form="form" inline/>
		<SurfaceRun v-else :class="[$style.button, { [$style.on]: form.weight == null }]" :surface="surface" :form="form" plain rounded short small/>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed, watch } from 'vue';
import { operationsOf } from '../surface/offered.js';
import SurfaceRun from '../surface/SurfaceRun.vue';
import type * as Misskey from 'misskey-js';
import type { UserPart } from '../plugin.js';
import type { Surface } from '../surface/use-surface.js';

const props = defineProps<{
	surface: Surface;
	user: Misskey.entities.UserLite;
	look: 'header' | 'popup' | 'admin';
	part: UserPart;
	/** The id of the user who has signed in */
	me: string | null;
	shown?: (user: Misskey.entities.UserLite) => void;
}>();

const operations = computed(() => {
	if (props.user.id === props.me) return operationsOf(props.surface, props.part.own ?? [], null);
	const thing = props.surface.thing('user', props.user.id);
	return thing == null ? [] : operationsOf(props.surface, props.part.operations, thing);
});

watch(() => props.user, user => props.shown?.(user), { immediate: true });
</script>

<style lang="scss" module>
.header {
	display: inline-block;
	vertical-align: bottom;

	.button {
		display: inline-block;
		vertical-align: bottom;
		height: 31px;
		color: #fff;
		text-shadow: 0 0 8px #000;
		font-size: 14px;
		background: rgba(255, 255, 255, 0.15);
	}
}

.popup {
	// Left of the buttons for the menu and to follow
	position: absolute;
	top: 8px;
	right: 76px;

	.button {
		height: 28px;
		background: var(--MI_THEME-panel);
		border: solid 1px var(--MI_THEME-accent);
	}

	// The side that undoes something has no weight
	.on {
		color: var(--MI_THEME-fgOnAccent);
		background: var(--MI_THEME-accent);
	}
}

.button {
	min-width: auto;
	padding: 0 10px;
	font-weight: bold;
}
</style>
