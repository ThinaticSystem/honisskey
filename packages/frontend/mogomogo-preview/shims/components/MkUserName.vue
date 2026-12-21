<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<span :style="nowrap ? 'white-space: nowrap; overflow: hidden; text-overflow: ellipsis;' : ''">{{ user.name ?? user.username }}</span>
</template>

<script lang="ts" setup>
import type { entities } from '../misskey-js.js';

defineProps<{ user: entities.UserLite; nowrap?: boolean; }>();
</script>
