<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- A page, a widget or a window: one part under another -->
<template>
<div class="_gaps" :class="{ [$style.padded]: padded }">
	<template v-for="part in parts" :key="nameOf(part)">
		<SurfacePart :surface="surface" :name="nameOf(part)" :operations="typeof part === 'string' ? undefined : part.operations" :framed="framed"/>
	</template>
</div>
</template>

<script lang="ts" setup>
import SurfacePart from '../surface/SurfacePart.vue';
import { nameOf } from './parts.js';
import type { Part } from '../plugin.js';
import type { Surface } from '../surface/use-surface.js';

defineProps<{
	surface: Surface;
	parts: Part[];
	framed?: boolean;
	padded?: boolean;
}>();
</script>

<style lang="scss" module>
.padded {
	padding: 16px;
}
</style>
