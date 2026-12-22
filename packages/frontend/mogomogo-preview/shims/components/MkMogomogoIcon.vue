<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MkMogomogoIcon の簡易版（Twemoji の画像の代わりに OS の絵文字で描く。白い丸は本物と同じ） -->
<template>
<span :class="$style.root" aria-hidden="true">{{ ({ listen: '🐰', stopListening: '🐶', stop: '🤐' })[type] }}</span>
</template>

<script lang="ts" setup>
defineProps<{ type: 'listen' | 'stopListening' | 'stop'; }>();
</script>

<style module>
.root { display: inline-flex; align-items: center; justify-content: center; width: 1.5em; height: 1.5em; vertical-align: -0.35em; border-radius: 999px; background: #fff; font-size: 0.85em; line-height: 1; }
</style>
