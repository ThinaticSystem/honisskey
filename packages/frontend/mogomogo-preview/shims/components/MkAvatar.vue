<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MkAvatar の簡易版。🎶の出し方は本物 (components/global/MkAvatar.vue) と同じ -->
<template>
<span :class="$style.root" :title="`@${user.username}`">
	<img :class="$style.inner" :src="user.avatarUrl" alt="" decoding="async" draggable="false">
	<MkMogomogoNotes v-if="mogomogoing"/>
</span>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import MkMogomogoNotes from '@/components/MkMogomogoNotes.vue';
import { isMogomogoing } from '@/utility/mogomogo/index.js';
import type { entities } from '../misskey-js.js';

const props = defineProps<{
	user: entities.UserLite;
	link?: boolean;
	preview?: boolean;
	indicator?: boolean;
}>();

const mogomogoing = computed(() => isMogomogoing(props.user.id));
</script>

<style module>
.root {
	position: relative;
	display: inline-block;
	vertical-align: bottom;
	flex-shrink: 0;
	border-radius: 100%;
	line-height: 16px;
}

.inner {
	position: absolute;
	inset: 0;
	width: 100%;
	height: 100%;
	border-radius: 100%;
	object-fit: cover;
	z-index: 1;
}
</style>
