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
								<i class="ti ti-ear" aria-hidden="true"></i> {{ i18n.tsx._mogomogo.listenersCount({ n: hosting.listenersCount }) }}
							</div>
							<MkFolder :class="$style.devices" @opened="loadDevices(true)">
								<template #icon><i class="ti ti-microphone" aria-hidden="true"></i></template>
								<template #label>{{ i18n.ts._mogomogo.inputDevice }}</template>
								<!-- 選んでいるデバイスは見出しの下に1行で出す。長い名前は省略して、マウスを乗せる（スマホは長押しする）と全文を出す。開くと全文の一覧が出る -->
								<template #caption><span v-tooltip="deviceLabel" :class="$style.deviceCaption">{{ deviceLabel }}</span></template>
								<div :class="$style.deviceList" role="radiogroup" :aria-label="i18n.ts._mogomogo.inputDevice">
									<!-- ネイティブのラジオボタンにして、キーボード（矢印キー）と読み上げで選べるようにする -->
									<label
										v-for="option in deviceOptions"
										:key="option.value"
										:class="[$style.deviceOption, { [$style.deviceOptionActive]: option.value === (hosting.deviceId ?? '') }]"
									>
										<input
											type="radio"
											name="mogomogoInputDevice"
											:value="option.value"
											:checked="option.value === (hosting.deviceId ?? '')"
											:class="$style.srOnly"
											@change="selectDevice(option.value)"
										>
										<i :class="option.value === (hosting.deviceId ?? '') ? 'ti ti-circle-check' : 'ti ti-circle'" aria-hidden="true"></i>
										<span :class="$style.deviceName">{{ option.label }}</span>
									</label>
								</div>
							</MkFolder>
							<MkInfo v-if="hosting.deviceUnavailable" id="mogomogoDeviceUnavailable" warn>{{ i18n.ts._mogomogo.deviceUnavailable }}</MkInfo>
							<MkRadios v-model="channelMode" :options="channelModeOptions">
								<template #label>{{ i18n.ts._mogomogo.channelMode }}</template>
								<template v-if="hosting.inputChannelCount === 1" #caption>{{ i18n.ts._mogomogo.channelModeMonoInputNote }}</template>
							</MkRadios>
							<MkSwitch v-model="reminder">
								<template #label>{{ i18n.ts._mogomogo.reminder }}</template>
								<template v-if="reminder && reminderLimited" #caption>{{ i18n.ts._mogomogo.reminderNotPermitted }}</template>
							</MkSwitch>
							<MkInput v-if="reminder" v-model="reminderIntervalMinutes" type="number" :min="1" step="1" inputmode="numeric" :class="$style.reminderInterval">
								<template #label>{{ i18n.ts._mogomogo.reminderInterval }}</template>
								<template #suffix>{{ i18n.ts._mogomogo.minutes }}</template>
							</MkInput>
							<div class="_buttons">
								<MkButton v-if="hosting.status === 'live' || hosting.status === 'stopping'" danger rounded :wait="hosting.status === 'stopping'" @click="close">
									<MkMogomogoIcon type="stop"/> {{ i18n.ts._mogomogo.stop }}
								</MkButton>
								<MkButton v-else primary gradate rounded :wait="hosting.status === 'starting'" @click="open">
									<i class="ti ti-microphone" aria-hidden="true"></i> {{ i18n.ts._mogomogo.start }}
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
							<MkButton v-if="listeningRooms.has(user.id)" v-tooltip="i18n.ts._mogomogo.stopListening" :aria-label="i18n.ts._mogomogo.stopListening" rounded small :wait="listeningRooms.get(user.id)?.status === 'connecting'" @click="toggleListening(user)">
								<MkMogomogoIcon type="stopListening"/> {{ i18n.ts._mogomogo.stopListeningShort }}
							</MkButton>
							<MkButton v-else-if="$i" v-tooltip="i18n.ts._mogomogo.listen" :aria-label="i18n.ts._mogomogo.listen" primary rounded small @click="toggleListening(user)">
								<MkMogomogoIcon type="listen"/> {{ i18n.ts._mogomogo.listenShort }}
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
import MkSwitch from '@/components/MkSwitch.vue';
import MkInput from '@/components/MkInput.vue';
import MkMogomogoIcon from '@/components/MkMogomogoIcon.vue';
import * as os from '@/os.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import { prefer } from '@/preferences.js';
import { store } from '@/store.js';
import {
	fetchRooms,
	hosting,
	checkSavedDevice,
	initMogomogo,
	isReminderLimitedToForeground,
	listAudioInputDevices,
	listeningRooms,
	mogomogoEnabled,
	mogomogoingUserIds,
	requestReminderPermission,
	selectHostingDevice,
	setHostingChannelMode,
	startHosting,
	stopHosting,
	toggleListening,
} from '@/utility/mogomogo/index.js';

const loaded = ref(false);
const rooms = ref<Misskey.entities.UserLite[]>([]);
const roomsFetching = ref(true);
const devices = ref<MediaDeviceInfo[]>([]);

const otherRooms = computed(() => rooms.value.filter(user => user.id !== $i?.id && mogomogoingUserIds.has(user.id)));

const deviceLabel = computed(() => {
	if (hosting.deviceId == null) return i18n.ts._mogomogo.defaultDevice;
	const listed = devices.value.find(device => device.deviceId === hosting.deviceId)?.label;
	if (listed) return listed;
	// マイクの許可前は名前が取れないので、選んだときに覚えた名前を出す
	const saved = store.r.mogomogoInputDevice.value;
	return saved?.id === hosting.deviceId ? saved.label : hosting.deviceId;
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

/** 入力デバイスの一覧を取る。requestPermission ならマイクの許可を先に求める（許可前は名前もIDも取れないため） */
async function loadDevices(requestPermission = true) {
	try {
		devices.value = await listAudioInputDevices({ requestPermission });
		checkSavedDevice(devices.value);
	} catch (err) {
		os.alert({ type: 'error', text: err instanceof Error ? err.message : String(err) });
	}
}

async function selectDevice(value: string) {
	const device = value === '' ? null : { id: value, label: devices.value.find(d => d.deviceId === value)?.label ?? '' };
	await selectHostingDevice(device).catch(err => {
		os.alert({ type: 'error', text: err instanceof Error ? err.message : String(err) });
	});
}

const reminder = prefer.model('mogomogo.reminder');
const reminderIntervalMinutes = computed<number>({
	get: () => prefer.r['mogomogo.reminderIntervalMinutes'].value,
	set: value => {
		const minutes = Math.floor(Number(value));
		if (Number.isFinite(minutes) && minutes >= 1) prefer.commit('mogomogo.reminderIntervalMinutes', minutes);
	},
});
const reminderLimited = ref(isReminderLimitedToForeground());

watch(reminder, async on => {
	if (!on) return;
	await requestReminderPermission();
	reminderLimited.value = isReminderLimitedToForeground();
});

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
		await requestReminderPermission();
		reminderLimited.value = isReminderLimitedToForeground();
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
	if (!mogomogoEnabled.value) return;
	// 許可を求めずに一覧を取る（許可済みなら前回のデバイスがまだあるか分かる）
	loadDevices(false);
	await refresh();
});

definePage(() => ({
	title: i18n.ts._mogomogo.mogomogo,
	icon: 'ti ti-microphone',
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

.reminderInterval {
	max-width: 12em;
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
	cursor: pointer;

	&:hover {
		background: var(--MI_THEME-buttonHoverBg);
	}

	> i {
		flex-shrink: 0;
		margin-top: 0.2em;
	}
}

.deviceOption:has(:focus-visible) {
	outline: var(--MI_THEME-focus) solid 2px;
	outline-offset: -2px;
}

.deviceOptionActive {
	font-weight: bold;
	background: var(--MI_THEME-accentedBg);

	> i {
		color: var(--MI_THEME-accent);
	}
}

// 見た目は隠し、読み上げとキーボードには残す
.srOnly:where(:not(:focus-within, :active)) {
	position: absolute !important;
	clip-path: inset(50%) !important;
	overflow: hidden !important;
	width: 1px !important;
	height: 1px !important;
	margin: -1px !important;
	padding: 0 !important;
	border: 0 !important;
	white-space: nowrap !important;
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
