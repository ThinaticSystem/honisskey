<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="$style.root">
	<BroadcasterList/>
</div>
</template>

<script lang="ts" setup>
import BroadcasterList from './BroadcasterList.vue';
</script>

<style lang="scss" module>
.root {
	padding: 16px;
}
</style>
