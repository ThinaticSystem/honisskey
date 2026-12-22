<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 700px;">
		<div class="_gaps">
			<MkInfo v-if="loaded && !mogomogoEnabled" warn>{{ i18n.ts._mogomogo.disabled }}</MkInfo>

			<template v-else-if="loaded">
				<MkTip k="mogomogo">
					<div class="_gaps_s">
						<div>{{ i18n.ts._mogomogo.tip }}</div>
						<div>{{ i18n.ts._mogomogo.tipHeadphones }}</div>
					</div>
				</MkTip>

				<div class="_panel" :class="$style.section">
					<div :class="$style.sectionTitle">{{ i18n.ts._mogomogo.options }}</div>

					<div v-if="$i" :class="$style.host">
						<MkAvatar :class="$style.hostAvatar" :user="$i"/>
						<div class="_gaps_s" :class="$style.hostBody">
							<div v-if="hosting.status === 'live'" :class="$style.listeners">
								<i class="ti ti-ear"></i> {{ i18n.tsx._mogomogo.listenersCount({ n: hosting.listenersCount }) }}
							</div>
							<MkFolder :class="$style.devices" @opened="loadDevices">
								<template #icon><i class="ti ti-microphone"></i></template>
								<template #label>{{ i18n.ts._mogomogo.inputDevice }}</template>
								<!-- 選んでいるデバイスは見出しの下に1行で出す。長い名前は省略して、マウスを乗せる（スマホは長押しする）と全文を出す。開くと全文の一覧が出る -->
								<template #caption><span v-tooltip="deviceLabel" :class="$style.deviceCaption">{{ deviceLabel }}</span></template>
								<div :class="$style.deviceList" role="radiogroup" :aria-label="i18n.ts._mogomogo.inputDevice">
									<button
										v-for="option in deviceOptions"
										:key="option.value"
										class="_button"
										:class="[$style.deviceOption, { [$style.deviceOptionActive]: option.value === (hosting.deviceId ?? '') }]"
										role="radio"
										:aria-checked="option.value === (hosting.deviceId ?? '')"
										@click="selectDevice(option.value)"
									>
										<i :class="option.value === (hosting.deviceId ?? '') ? 'ti ti-circle-check' : 'ti ti-circle'"></i>
										<span :class="$style.deviceName">{{ option.label }}</span>
									</button>
								</div>
							</MkFolder>
							<MkRadios v-model="channelMode" :options="channelModeOptions">
								<template #label>{{ i18n.ts._mogomogo.channelMode }}</template>
								<template v-if="hosting.inputChannelCount === 1" #caption>{{ i18n.ts._mogomogo.channelModeMonoInputNote }}</template>
							</MkRadios>
							<div class="_buttons">
								<MkButton v-if="hosting.status === 'live' || hosting.status === 'stopping'" danger rounded :wait="hosting.status === 'stopping'" @click="close">
									<i class="ti ti-player-stop"></i> {{ i18n.ts._mogomogo.stop }}
								</MkButton>
								<MkButton v-else primary gradate rounded :wait="hosting.status === 'starting'" @click="open">
									<i class="ti ti-music"></i> {{ i18n.ts._mogomogo.start }}
								</MkButton>
							</div>
						</div>
					</div>
				</div>

				<div class="_panel" :class="$style.section">
					<div :class="$style.sectionTitle">{{ i18n.ts._mogomogo.mogomogoingUsers }}</div>
					<MkLoading v-if="roomsFetching"/>
					<div v-else-if="otherRooms.length === 0" :class="$style.empty">{{ i18n.ts._mogomogo.noMogomogoingUsers }}</div>
					<div v-else :class="$style.rooms">
						<div v-for="user in otherRooms" :key="user.id" :class="$style.room">
							<MkAvatar :class="$style.roomAvatar" :user="user" link preview/>
							<div :class="$style.roomBody">
								<MkUserName :user="user" :nowrap="true"/>
								<div :class="$style.roomAcct"><MkAcct :user="user"/></div>
							</div>
							<MkButton v-if="listeningRooms.has(user.id)" rounded small :wait="listeningRooms.get(user.id)?.status === 'connecting'" @click="toggleListening(user)">
								<MkMogomogoEars folded/> {{ i18n.ts._mogomogo.stopListening }}
							</MkButton>
							<MkButton v-else-if="$i" primary rounded small @click="toggleListening(user)">
								<MkMogomogoEars/> {{ i18n.ts._mogomogo.listen }}
							</MkButton>
						</div>
					</div>
				</div>
			</template>

			<MkLoading v-else/>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref, watch } from 'vue';
import * as Misskey from 'misskey-js';
import type { ChannelMode } from '@/utility/mogomogo/index.js';
import MkButton from '@/components/MkButton.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkFolder from '@/components/MkFolder.vue';
import MkRadios from '@/components/MkRadios.vue';
import MkMogomogoEars from '@/components/MkMogomogoEars.vue';
import * as os from '@/os.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import {
	fetchRooms,
	hosting,
	initMogomogo,
	listAudioInputDevices,
	listeningRooms,
	mogomogoEnabled,
	mogomogoingUserIds,
	setHostingChannelMode,
	startHosting,
	stopHosting,
	switchHostingDevice,
	toggleListening,
} from '@/utility/mogomogo/index.js';

const loaded = ref(false);
const rooms = ref<Misskey.entities.UserLite[]>([]);
const roomsFetching = ref(true);
const devices = ref<MediaDeviceInfo[]>([]);

const otherRooms = computed(() => rooms.value.filter(user => user.id !== $i?.id && mogomogoingUserIds.has(user.id)));

const deviceLabel = computed(() => {
	if (hosting.deviceId == null) return i18n.ts._mogomogo.defaultDevice;
	return devices.value.find(device => device.deviceId === hosting.deviceId)?.label || hosting.deviceId;
});

async function refresh() {
	roomsFetching.value = true;
	try {
		rooms.value = await fetchRooms();
	} finally {
		roomsFetching.value = false;
	}
}

// 誰かがモゴモゴを始めたら一覧を取り直す
watch(() => mogomogoingUserIds.size, (now, before) => {
	if (now > before) refresh();
});

const deviceOptions = computed(() => [
	{ value: '', label: i18n.ts._mogomogo.defaultDevice },
	...devices.value.map((device, i) => ({ value: device.deviceId, label: device.label || `${i18n.ts._mogomogo.inputDevice} ${i + 1}` })),
]);

async function loadDevices() {
	devices.value = await listAudioInputDevices();
}

async function selectDevice(value: string) {
	await switchHostingDevice(value === '' ? null : value).catch(err => {
		os.alert({ type: 'error', text: String(err) });
	});
}

const channelModeOptions = [
	{ value: 'left', label: i18n.ts._mogomogo.channelModeLeft },
	{ value: 'right', label: i18n.ts._mogomogo.channelModeRight },
	{ value: 'mono', label: i18n.ts._mogomogo.channelModeMono },
	{ value: 'stereo', label: i18n.ts._mogomogo.channelModeStereo },
] satisfies { value: ChannelMode; label: string; }[];

const channelMode = computed<ChannelMode>({
	get: () => hosting.channelMode,
	set: mode => {
		setHostingChannelMode(mode).catch(err => {
			os.alert({ type: 'error', text: err instanceof Error ? err.message : String(err) });
		});
	},
});

async function open() {
	try {
		await startHosting();
		// マイクの許可後はデバイス名が取れる
		devices.value = await listAudioInputDevices();
	} catch (err) {
		os.alert({ type: 'error', title: i18n.ts._mogomogo.failedToStart, text: err instanceof Error ? err.message : String(err) });
	}
}

async function close() {
	await stopHosting();
}

onMounted(async () => {
	await initMogomogo({ stream: null }).catch(() => {});
	loaded.value = true;
	if (mogomogoEnabled.value) await refresh();
});

definePage(() => ({
	title: i18n.ts._mogomogo.mogomogo,
	icon: 'ti ti-music',
}));
</script>

<style lang="scss" module>
.section {
	padding: 20px;
}

.sectionTitle {
	font-weight: bold;
	margin-bottom: 16px;
}

.empty {
	font-size: 0.9em;
	opacity: 0.8;
}

.host {
	display: flex;
	gap: 16px;
	align-items: flex-start;
}

.hostAvatar {
	width: 64px;
	height: 64px;
	margin: 16px 8px 0;
}

.hostBody {
	flex: 1;
	min-width: 0;
}

.listeners {
	font-weight: bold;
	color: var(--MI_THEME-accent);
}

.deviceCaption {
	display: block;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.deviceList {
	display: grid;
	gap: 4px;
}

.deviceOption {
	display: flex;
	align-items: flex-start;
	gap: 8px;
	width: 100%;
	padding: 8px 10px;
	border-radius: 8px;
	text-align: left;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}

	> i {
		flex-shrink: 0;
		margin-top: 0.2em;
	}
}

.deviceOptionActive {
	color: var(--MI_THEME-accent);
}

// 長いデバイス名も折り返して全文を見せる
.deviceName {
	min-width: 0;
	overflow-wrap: anywhere;
}

.rooms {
	display: grid;
	gap: 12px;
}

.room {
	display: flex;
	align-items: center;
	gap: 12px;
}

.roomAvatar {
	width: 46px;
	height: 46px;
	margin-top: 8px;
}

.roomBody {
	flex: 1;
	min-width: 0;
	overflow: hidden;
}

.roomAcct {
	font-size: 0.85em;
	opacity: 0.7;
}
</style>
