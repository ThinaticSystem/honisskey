<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<span>@{{ user.username }}</span>
</template>

<script lang="ts" setup>
import type { entities } from '../misskey-js.js';

defineProps<{ user: entities.UserLite; detail?: boolean; }>();
</script>
