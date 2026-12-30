<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 管理画面のユーザーページの、モゴモゴを止めるボタン -->
<template>
<div v-if="user.id !== me.id && broadcasters.has(user.id)">
	<SurfaceRun :surface="surface" :form="surface.form('stopAsModerator', user.id)!" inline/>
</div>
</template>

<script lang="ts" setup>
import { watch } from 'vue';
import { SurfaceRun } from 'honiplug-kit';
import { useScreen } from './screen.js';
import type { UserLite } from './session/broadcasters.js';

const props = defineProps<{
	user: UserLite;
}>();

const { session: { me, broadcasters }, surface } = useScreen();

watch(() => props.user, user => broadcasters.lookUp(user), { immediate: true });
</script>
