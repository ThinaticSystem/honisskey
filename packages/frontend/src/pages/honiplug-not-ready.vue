<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 700px;">
		<div class="_gaps">
			<template v-if="props.failed">
				<MkInfo warn>{{ props.title }}: {{ i18n.ts.cannotLoad }}</MkInfo>
				<MkButton primary @click="reload">{{ i18n.ts.reload }}</MkButton>
			</template>
			<template v-else>
				<MkInfo warn>{{ i18n.tsx.honiplugPluginNotEnabled({ name: props.title }) }}</MkInfo>
				<!-- 開いている間に無効にされた物は、読み込み直すと、残りの表示も消える -->
				<MkButton v-if="props.reload" primary @click="reload">{{ i18n.ts.reload }}</MkButton>
			</template>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import MkButton from '@/components/MkButton.vue';
import MkInfo from '@/components/MkInfo.vue';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';

// 無効にされたか、起こせなかった honiplug のプラグインの、ページのパスに置く（枠と窓の中の物は components/HoniPlugNotReady.vue）
// ページの題とアイコンは、プラグインの記述のもの。知らせの文の {name} も、記述の表示名

const props = defineProps<{
	title: string;
	icon?: string;
	/** 起こそうとして失敗した。無ければ、無効にされている */
	failed?: boolean;
	/** 画面を開いている間に無効にされた */
	reload?: boolean;
}>();

function reload(): void {
	window.location.reload();
}

definePage(() => ({
	title: props.title,
	icon: props.icon,
}));
</script>
