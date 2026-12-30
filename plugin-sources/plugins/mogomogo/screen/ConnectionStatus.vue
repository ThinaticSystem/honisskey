<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 聞いている人数。つながりが乱れている間は、その代わりに、わけを1つだけ出す -->
<template>
<div v-if="connection.reconnecting" :class="[$style.root, $style.warn]" role="status"><i class="ti ti-refresh" aria-hidden="true"></i> {{ reconnecting }}</div>
<div v-else-if="connection.unreachable" :class="[$style.root, $style.warn]" role="status"><i class="ti ti-wifi-off" aria-hidden="true"></i> {{ t('reconnecting') }}</div>
<div v-else :class="$style.root">
	<span aria-hidden="true"><i class="ti ti-ear"></i> {{ t('listenersCountShort', { n: connection.listeners }) }}</span>
	<span :class="$style.spoken">{{ t('listenersCount', { n: connection.listeners }) }}</span>
</div>
</template>

<script lang="ts" setup>
import { useScreen } from './screen.js';
import type { Connection } from './session/connection.js';

defineProps<{
	connection: Connection;
	/** つなぎ直している間の文 */
	reconnecting: string;
}>();

const { host: { t } } = useScreen();
</script>

<style lang="scss" module>
.root {
	overflow: hidden;
	font-size: 0.8em;
	opacity: 0.8;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.warn {
	color: var(--MI_THEME-warn);
}

// 見た目は隠し、読み上げには残す
.spoken {
	position: absolute;
	clip-path: inset(50%);
	overflow: hidden;
	width: 1px;
	height: 1px;
	margin: -1px;
}
</style>
