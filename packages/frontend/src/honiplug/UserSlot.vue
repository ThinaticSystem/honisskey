<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- What plugins show at a user -->
<template>
<XPart v-for="{ id, component } in filled(name)" :key="id" :component="component" :user="user"/>
</template>

<script lang="ts" setup>
import type * as Misskey from 'misskey-js';
import XPart from './part.js';
import { filled } from './slots.js';

defineProps<{
	name: 'avatarOverlay' | 'userHeader' | 'userPopup' | 'adminUser';
	user: Misskey.entities.UserLite;
}>();
</script>
