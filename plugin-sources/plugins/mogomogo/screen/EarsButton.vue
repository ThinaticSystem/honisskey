<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- KT（聞き耳を立てる）と kt（畳む）。1つのボタンが入れ替わるので、押した後もフォーカスが残る -->
<template>
<OperationButton :operation="isListening ? 'foldEars' : 'prickEars'" :user="user" :on="isListening"/>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import OperationButton from './OperationButton.vue';
import { useScreen } from './screen.js';

const props = defineProps<{
	/** 相手の id */
	user: string;
}>();

const { session: { listening } } = useScreen();

// つながるまでは、KT の途中のまま
const isListening = computed(() => listening.ears.get(props.user)?.session != null);
</script>
