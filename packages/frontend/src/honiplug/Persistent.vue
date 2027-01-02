<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- What plugins keep at the bottom of every page. Takes no place when they show nothing -->
<template>
<div :class="[$style.root, { [$style.mobile]: isMobile }]" :style="{ '--deckBars': `${deckBars}px` }">
	<XPart v-for="{ id, component } in filled('persistent')" :key="id" :component="component"/>
</div>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import { ui } from '@@/js/config.js';
import XPart from './part.js';
import { filled } from './slots.js';
import { prefer } from '@/preferences.js';
import { deviceKind } from '@/utility/device-kind.js';

const measure = () => deviceKind === 'smartphone' || window.innerWidth <= 500;
const isMobile = ref(measure());
window.addEventListener('resize', () => { isMobile.value = measure(); }, { passive: true });

// The heights of the bars at the bottom of the deck: ui/_common_/navbar-h.vue and `.bottomMenu` in ui/deck.vue
const deckBars = computed(() => {
	if (ui !== 'deck') return 0;
	const navbar = !isMobile.value && prefer.r['deck.navbarPosition'].value === 'bottom' ? 60 : 0;
	const menu = prefer.r['deck.menuPosition'].value === 'bottom' ? 32 : 0;
	return navbar + menu;
});
</script>

<style lang="scss" module>
.root {
	position: fixed;
	// Under the drawers of ui/_common_/common.vue
	z-index: 1000;
	right: 16px;
	bottom: calc(var(--deckBars) + 16px);
	display: flex;
	flex-direction: column;
	gap: 8px;
	max-width: calc(100vw - 32px);
}

.mobile {
	left: 16px;
	bottom: calc(var(--MI-minBottomSpacing) + var(--deckBars) + 16px);
	// Beside something narrow, the page can be used
	pointer-events: none;

	> * {
		pointer-events: auto;
	}
}
</style>
