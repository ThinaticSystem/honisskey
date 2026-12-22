<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MkEmoji の簡易版（OS の絵文字で描く） -->
<template>
<span style="display: inline-block; line-height: 1;">{{ emoji }}</span>
</template>

<script lang="ts" setup>
defineProps<{ emoji: string; }>();
</script>
