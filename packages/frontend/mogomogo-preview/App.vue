<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="$style.app">
	<header :class="$style.header">
		<div :class="$style.brand"><i class="ti ti-music"></i> モゴモゴ プレビュー</div>
		<nav :class="$style.tabs">
			<a v-for="t in TABS" :key="t.id" :href="`#${t.id}`" :class="[$style.tab, { [$style.tabActive]: tab === t.id }]">
				<i :class="t.icon"></i> {{ t.label }}
			</a>
		</nav>
	</header>

	<main :class="$style.main">
		<XMogomogoPage v-show="tab === 'mogomogo'"/>

		<div v-show="tab === 'timeline'" class="_spacer" style="--MI_SPACER-w: 700px;">
			<div class="_gaps">
				<div class="_panel" :class="$style.sizes">
					<div :class="$style.caption">アバターの大きさごとの見え方</div>
					<div :class="$style.sizeRow">
						<MkAvatar v-for="size in [24, 36, 48, 72, 120]" :key="size" :user="MOCK_HOSTS[0].user" :style="{ width: `${size}px`, height: `${size}px` }"/>
					</div>
				</div>
				<div v-for="note in notes" :key="note.id" class="_panel" :class="$style.note">
					<MkAvatar :class="$style.noteAvatar" :user="note.user"/>
					<div :class="$style.noteBody">
						<div :class="$style.noteHeader"><b><MkUserName :user="note.user"/></b> <span :class="$style.dim"><MkAcct :user="note.user"/> · {{ note.ago }}</span></div>
						<div>{{ note.text }}</div>
					</div>
				</div>
			</div>
		</div>

		<div v-show="tab === 'demo'" class="_spacer" style="--MI_SPACER-w: 700px;">
			<div class="_gaps">
				<div class="_panel" :class="$style.box">
					<div :class="$style.caption">このプレビューについて</div>
					<p>ページ・プレイヤー・🎶アニメーション・人数の数え方は、honisskey の feature/mogomogo と mogomogo の本物のコードで動いています。通話（WebRTC）とマイクはこの枠の中では使えないため、音は合成した曲に置き換えています。</p>
				</div>

				<div class="_panel" :class="$style.box">
					<div :class="$style.caption">ほかのモゴモゴしているユーザー</div>
					<div v-for="host in MOCK_HOSTS" :key="host.user.id" :class="$style.mockRow">
						<MkAvatar :class="$style.mockAvatar" :user="host.user"/>
						<div :class="$style.mockBody">
							<b><MkUserName :user="host.user"/></b>
							<div :class="$style.dim">{{ host.title }} · 架空の聞き耳 {{ virtualCount(host.user.id) }}人</div>
						</div>
						<div :class="$style.mockActions">
							<button class="_button" :class="$style.chip" :disabled="!demo.openMockHosts.has(host.user.id)" title="架空の聞き耳を減らす" @click="change(host.user.id, -1)"><i class="ti ti-minus"></i></button>
							<button class="_button" :class="$style.chip" :disabled="!demo.openMockHosts.has(host.user.id)" title="架空の聞き耳を増やす" @click="change(host.user.id, 1)"><i class="ti ti-plus"></i></button>
							<button class="_button" :class="[$style.toggle, { [$style.toggleOn]: demo.openMockHosts.has(host.user.id) }]" @click="toggle(host.user.id)">
								{{ demo.openMockHosts.has(host.user.id) ? 'モゴモゴをやめる' : 'モゴモゴする' }}
							</button>
						</div>
					</div>
				</div>

				<div class="_panel" :class="$style.box">
					<div :class="$style.caption">あなたに聞き耳を立てている人</div>
					<div :class="$style.mockRow">
						<div :class="$style.mockBody">{{ myMogomogo.status === 'live' ? `架空の聞き耳 ${virtualCount(ME.id)}人（人数は${KEEP_ALIVE}秒ごとに更新）` : '「モゴモゴ」タブでモゴモゴすると増やせます' }}</div>
						<div :class="$style.mockActions">
							<button class="_button" :class="$style.chip" :disabled="myMogomogo.status !== 'live'" @click="change(ME.id, -1)"><i class="ti ti-minus"></i></button>
							<button class="_button" :class="$style.chip" :disabled="myMogomogo.status !== 'live'" @click="change(ME.id, 1)"><i class="ti ti-plus"></i></button>
						</div>
					</div>
				</div>

				<div class="_panel" :class="$style.box">
					<label :class="$style.switch">
						<input v-model="prefer.s.animation" type="checkbox">
						アニメーションを有効にする（オフだと🎶はバッジになります）
					</label>
				</div>

				<div class="_panel" :class="$style.box">
					<div :class="$style.caption">🐰🐶🤐 の白いふち取り（プレビューだけの調整。決まった値を伝えてください）</div>
					<label :class="$style.slider">
						<span>太さ</span>
						<input v-model.number="outline.width" type="range" min="0" max="4" step="0.25">
						<output>{{ outline.width }}px</output>
					</label>
					<label :class="$style.slider">
						<span>ぼかし</span>
						<input v-model.number="outline.blur" type="range" min="0" max="2" step="0.25">
						<output>{{ outline.blur }}px</output>
					</label>
					<div :class="$style.outlineSample">
						<MkButton primary rounded small><MkMogomogoIcon type="prickEars"/> KT</MkButton>
						<MkButton rounded small><MkMogomogoIcon type="foldEars"/> kt</MkButton>
						<MkButton danger rounded small><MkMogomogoIcon type="stop"/> {{ i18n.ts._mogomogo.stop }}</MkButton>
					</div>
					<div :class="$style.dim">今の値: 太さ {{ outline.width }}px / ぼかし {{ outline.blur }}px</div>
				</div>

				<div class="_panel" :class="$style.box">
					<div :class="$style.caption">呼ばれた API（新しい順）</div>
					<div v-if="apiLog.length === 0" :class="$style.dim">まだありません</div>
					<div v-for="(log, i) in apiLog" :key="i" :class="$style.log"><span :class="$style.dim">{{ log.at }}</span> {{ log.endpoint }}</div>
				</div>
			</div>
		</div>
	</main>

	<MkMogomogoPlayer/>

	<div v-if="dialogs.length > 0" :class="$style.modalBg">
		<div class="_panel" :class="$style.dialog" role="dialog">
			<template v-if="dialogs[0].kind === 'select'">
				<div :class="$style.caption">{{ dialogs[0].title }}</div>
				<label v-for="item in dialogs[0].items" :key="item.value" :class="$style.option">
					<input v-model="dialogs[0].value" type="radio" :value="item.value"> {{ item.label }}
				</label>
				<div class="_buttons" :class="$style.dialogButtons">
					<button class="_button" :class="$style.dialogButton" @click="closeSelect(true)">{{ i18n.ts.cancel }}</button>
					<button class="_button" :class="[$style.dialogButton, $style.dialogOk]" @click="closeSelect(false)">{{ i18n.ts.ok }}</button>
				</div>
			</template>
			<template v-else>
				<div :class="$style.caption"><i class="ti ti-alert-circle" style="color: var(--MI_THEME-error);"></i> {{ dialogs[0].title }}</div>
				<div>{{ dialogs[0].text }}</div>
				<div class="_buttons" :class="$style.dialogButtons">
					<button class="_button" :class="[$style.dialogButton, $style.dialogOk]" @click="closeAlert">{{ i18n.ts.ok }}</button>
				</div>
			</template>
		</div>
	</div>

	<div :class="$style.toasts">
		<div v-for="t in toasts" :key="t.id" :class="$style.toast">{{ t.text }}</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import { onMounted, onUnmounted, reactive, ref, watchEffect } from 'vue';
import XMogomogoPage from '@/pages/mogomogo.vue';
import MkMogomogoPlayer from '@/components/MkMogomogoPlayer.vue';
import MkMogomogoIcon from '@/components/MkMogomogoIcon.vue';
import MkButton from '@/components/MkButton.vue';
import { myMogomogo } from '@/utility/mogomogo/index.js';
import { i18n } from './shims/i18n.js';
import { dialogs, toasts } from './shims/os.js';
import { prefer } from './shims/preferences.js';
import { apiLog, changeVirtualListeners, demo, setMockMogomogoing, virtualListenersCount } from './fake/backend.js';
import { ME, MOCK_HOSTS } from './fake/users.js';

const KEEP_ALIVE = 3;

const TABS = [
	{ id: 'mogomogo', label: 'モゴモゴ', icon: 'ti ti-microphone' },
	{ id: 'timeline', label: 'アバター', icon: 'ti ti-home' },
	{ id: 'demo', label: 'デモ操作', icon: 'ti ti-adjustments' },
];

// 🐰🐶🤐 の白いふち取りを、その場で変えて見比べる（本体では MkMogomogoIcon.vue の既定値）
const outline = reactive({ width: 1, blur: 0 });
watchEffect(() => {
	const style = window.document.documentElement.style;
	style.setProperty('--MI-mogomogoIconOutlineWidth', `${outline.width}px`);
	style.setProperty('--MI-mogomogoIconOutlineBlur', `${outline.blur}px`);
});

const tab = ref('mogomogo');
const syncTab = () => {
	const id = window.location.hash.slice(1);
	tab.value = TABS.some(t => t.id === id) ? id : 'mogomogo';
};
onMounted(() => {
	syncTab();
	window.addEventListener('hashchange', syncTab);
});
onUnmounted(() => window.removeEventListener('hashchange', syncTab));

const notes = [
	{ id: 1, user: MOCK_HOSTS[0].user, ago: '2分前', text: 'モゴモゴ開いた〜 作業用BGMどうぞ' },
	{ id: 2, user: ME, ago: '5分前', text: 'あとでモゴモゴするかも' },
	{ id: 3, user: MOCK_HOSTS[2].user, ago: '12分前', text: '今夜はベース多めでいきます' },
	{ id: 4, user: MOCK_HOSTS[1].user, ago: '20分前', text: 'アルペジオ練習中、聴いても誰にもバレないよ' },
];

// 架空の聴き手の人数は表示を更新するために数え直す
const tick = ref(0);
window.setInterval(() => tick.value++, 1000);
function virtualCount(hostId: string) {
	void tick.value;
	return virtualListenersCount(hostId);
}

async function toggle(hostId: string) {
	await setMockMogomogoing(hostId, !demo.openMockHosts.has(hostId));
}

async function change(hostId: string, delta: number) {
	await changeVirtualListeners(hostId, delta);
	tick.value++;
}

function closeSelect(canceled: boolean) {
	const d = dialogs.shift();
	if (d?.kind === 'select') d.resolve({ canceled, result: canceled ? null : d.value });
}

function closeAlert() {
	const d = dialogs.shift();
	if (d?.kind === 'alert') d.resolve();
}
</script>

<style module>
.app {
	min-height: 100dvh;
	padding-bottom: 180px;
}

.header {
	position: sticky;
	top: 0;
	z-index: 10;
	background: color-mix(in srgb, var(--MI_THEME-panel) 80%, transparent);
	backdrop-filter: blur(15px);
	border-bottom: 1px solid var(--MI_THEME-divider);
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 4px 16px;
	padding: 6px 16px;
}

.brand {
	font-weight: bold;
	color: var(--MI_THEME-accent);
}

.tabs {
	display: flex;
	gap: 4px;
	overflow-x: auto;
}

.tab {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	min-height: 40px;
	padding: 0 12px;
	border-radius: 999px;
	color: inherit;
	white-space: nowrap;
}

.tabActive {
	background: color-mix(in srgb, var(--MI_THEME-accent) 15%, transparent);
	color: var(--MI_THEME-accent);
	font-weight: bold;
}

.main {
	padding-top: 4px;
}

.box {
	padding: 16px 20px;

	& p {
		margin: 0;
	}
}

.caption {
	font-weight: bold;
	margin-bottom: 8px;
}

.dim {
	opacity: 0.7;
	font-size: 0.9em;
}

.sizes {
	padding: 16px 20px 24px;
}

.sizeRow {
	display: flex;
	align-items: flex-end;
	gap: 28px;
	flex-wrap: wrap;
	padding-top: 40px;
}

.note {
	display: flex;
	gap: 12px;
	padding: 16px 20px;
}

.noteAvatar {
	width: 48px;
	height: 48px;
}

.noteBody {
	flex: 1;
}

.noteHeader {
	margin-bottom: 2px;
}

.mockRow {
	display: flex;
	align-items: center;
	gap: 12px;
	flex-wrap: wrap;
	padding: 6px 0;
}

.mockAvatar {
	width: 40px;
	height: 40px;
}

.mockBody {
	flex: 1;
	min-width: 140px;
}

.mockActions {
	display: flex;
	gap: 6px;
	align-items: center;
}

.chip {
	width: 40px;
	height: 40px;
	border-radius: 999px;
	background: var(--MI_THEME-buttonBg);

	&:disabled {
		opacity: 0.4;
		cursor: default;
	}
}

.toggle {
	min-height: 40px;
	padding: 0 14px;
	border-radius: 999px;
	background: var(--MI_THEME-accent);
	color: #fff;
	font-weight: bold;
}

.toggleOn {
	background: var(--MI_THEME-buttonBg);
	color: var(--MI_THEME-fg);
}

.slider {
	display: grid;
	grid-template-columns: 4em 1fr 4em;
	gap: 10px;
	align-items: center;
	min-height: 44px;

	& output {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
}

.outlineSample {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
	margin: 8px 0;
}

.switch {
	display: flex;
	gap: 10px;
	align-items: center;
	min-height: 44px;
	cursor: pointer;

	& input {
		width: 20px;
		height: 20px;
		accent-color: var(--MI_THEME-accent);
	}
}

.log {
	font-family: ui-monospace, monospace;
	font-size: 13px;
}

.modalBg {
	position: fixed;
	inset: 0;
	z-index: 4000000;
	background: rgba(0, 0, 0, 0.35);
	display: grid;
	place-items: center;
	padding: 16px;
}

.dialog {
	width: min(400px, 100%);
	padding: 20px;
}

.option {
	display: flex;
	gap: 10px;
	align-items: center;
	min-height: 44px;
	cursor: pointer;

	& input {
		width: 18px;
		height: 18px;
		accent-color: var(--MI_THEME-accent);
	}
}

.dialogButtons {
	justify-content: flex-end;
	margin-top: 12px;
}

.dialogButton {
	min-height: 40px;
	padding: 0 18px;
	border-radius: 999px;
	background: var(--MI_THEME-buttonBg);
	font-weight: bold;
}

.dialogOk {
	background: var(--MI_THEME-accent);
	color: #fff;
}

.toasts {
	position: fixed;
	z-index: 5000000;
	top: 64px;
	left: 50%;
	transform: translateX(-50%);
	display: grid;
	gap: 8px;
	pointer-events: none;
}

.toast {
	padding: 10px 16px;
	border-radius: 999px;
	background: rgba(0, 0, 0, 0.75);
	color: #fff;
	font-size: 0.9em;
	white-space: nowrap;
}
</style>
