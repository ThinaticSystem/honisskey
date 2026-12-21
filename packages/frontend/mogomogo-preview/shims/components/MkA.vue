<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- プレビューでは /mogomogo へのリンクだけ「モゴモゴ」タブを開く -->
<template>
<a :href="'#' + (to === '/mogomogo' ? 'mogomogo' : '')" @click.prevent="go"><slot></slot></a>
</template>

<script lang="ts" setup>
const props = defineProps<{ to: string; }>();

function go() {
	if (props.to === '/mogomogo') window.location.hash = 'mogomogo';
}
</script>
