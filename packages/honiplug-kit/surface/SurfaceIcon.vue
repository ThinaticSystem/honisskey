<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- An icon of the declaration. The name next to it says the same, so it is not read -->
<template>
<i v-if="icon.type === 'ti'" :class="`ti ti-${icon.name}`" aria-hidden="true"></i>
<MkEmoji v-else-if="icon.type === 'emoji'" :emoji="icon.emoji" ignoreMuted aria-hidden="true"/>
<img v-else :class="$style.image" :src="surface.assetUrl(icon.src)" alt="" aria-hidden="true"/>
</template>

<script lang="ts" setup>
import type { Icon } from './vocabulary.js';
import type { Surface } from './use-surface.js';

defineProps<{
	surface: Surface;
	icon: Icon;
}>();
</script>

<style lang="scss" module>
.image {
	width: 1em;
	height: 1em;
	object-fit: contain;
	vertical-align: -0.125em;
}
</style>
