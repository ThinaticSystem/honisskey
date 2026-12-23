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

				<MkInfo v-if="$i && canMogomogo && !canListen">{{ i18n.ts._mogomogo.listenNotAvailableForThisAccount }}</MkInfo>

				<MkInfo v-if="$i && !canMogomogo">{{ canListen ? i18n.ts._mogomogo.listenOnlyForThisAccount : i18n.ts._mogomogo.notAvailableForThisAccount }}</MkInfo>

				<div v-else class="_panel" :class="$style.section">
					<div :class="$style.sectionTitle">{{ i18n.ts._mogomogo.options }}</div>

					<div v-if="$i" :class="$style.host">
						<MkAvatar :class="$style.hostAvatar" :user="$i"/>
						<div class="_gaps_s" :class="$style.hostBody">
							<div v-if="myMogomogo.status === 'live'" :class="$style.listeners">
								<i class="ti ti-ear" aria-hidden="true"></i> {{ i18n.tsx._mogomogo.listenersCount({ n: myMogomogo.listenersCount }) }}
							</div>
							<MkFolder :class="$style.devices" @opened="loadDevices(true)">
								<template #icon><i class="ti ti-microphone" aria-hidden="true"></i></template>
								<template #label>{{ i18n.ts._mogomogo.inputDevice }}</template>
								<!-- 選んでいるデバイスは見出しの下に1行で出す。長い名前は省略して、マウスを乗せる（スマホは長押しする）と全文を出す。開くと全文の一覧が出る -->
								<template #caption><span v-tooltip="deviceLabel" :class="$style.deviceCaption">{{ deviceLabel }}</span></template>
								<div :key="deviceListKey" :class="$style.deviceList" role="radiogroup" :aria-label="i18n.ts._mogomogo.inputDevice" :aria-busy="isInputLocked">
									<!-- ネイティブのラジオボタンにして、キーボード（矢印キー）と読み上げで選べるようにする -->
									<label
										v-for="option in deviceOptions"
										:key="option.value"
										:class="[$style.deviceOption, { [$style.deviceOptionActive]: option.value === (myMogomogo.deviceId ?? ''), [$style.deviceOptionDisabled]: isInputLocked }]"
									>
										<input
											type="radio"
											name="mogomogoInputDevice"
											:value="option.value"
											:checked="option.value === (myMogomogo.deviceId ?? '')"
											:disabled="isInputLocked"
											:class="$style.srOnly"
											@change="selectDevice(option.value)"
										>
										<i :class="option.value === (myMogomogo.deviceId ?? '') ? 'ti ti-circle-check' : 'ti ti-circle'" aria-hidden="true"></i>
										<span :class="$style.deviceName">{{ option.label }}</span>
									</label>
								</div>
							</MkFolder>
							<MkInfo v-if="myMogomogo.deviceUnavailable" id="mogomogoDeviceUnavailable" warn>{{ i18n.ts._mogomogo.deviceUnavailable }}</MkInfo>
							<MkRadios v-model="channelMode" :options="channelModeOptions">
								<template #label>{{ i18n.ts._mogomogo.channelMode }}</template>
								<template v-if="myMogomogo.inputChannelCount === 1" #caption>{{ i18n.ts._mogomogo.channelModeMonoInputNote }}</template>
							</MkRadios>
							<div class="_buttons">
								<MkButton v-if="myMogomogo.status === 'live' || myMogomogo.status === 'stopping'" danger rounded :wait="myMogomogo.status === 'stopping'" @click="close">
									<MkMogomogoIcon type="stop"/> {{ i18n.ts._mogomogo.stop }}
								</MkButton>
								<MkButton v-else primary gradate rounded :wait="myMogomogo.status === 'starting'" :disabled="myMogomogo.changingInput" @click="open">
									<i class="ti ti-microphone" aria-hidden="true"></i> {{ i18n.ts._mogomogo.start }}
								</MkButton>
							</div>
						</div>
					</div>
				</div>

				<div class="_panel" :class="$style.section">
					<div :class="$style.sectionTitle">{{ i18n.ts._mogomogo.mogomogoingUsers }}</div>
					<MkLoading v-if="!usersFetched"/>
					<div v-else-if="otherUsers.length === 0" :class="$style.empty">{{ i18n.ts._mogomogo.noMogomogoingUsers }}</div>
					<div v-else :class="$style.users">
						<MkMogomogoUserRow v-for="user in otherUsers" :key="user.id" :user="user"/>
					</div>
				</div>
			</template>

			<MkLoading v-else/>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue';
import type { ChannelMode } from '@/utility/mogomogo/index.js';
import MkButton from '@/components/MkButton.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkFolder from '@/components/MkFolder.vue';
import MkRadios from '@/components/MkRadios.vue';
import MkMogomogoIcon from '@/components/MkMogomogoIcon.vue';
import MkMogomogoUserRow from '@/components/MkMogomogoUserRow.vue';
import * as os from '@/os.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import { store } from '@/store.js';
import { useStream } from '@/stream.js';
import { logMogomogoError } from '@/utility/mogomogo/logger.js';
import {
	myMogomogo,
	canListen,
	canMogomogo,
	checkSavedDevice,
	errorText,
	isInputLocked,
	initMogomogo,
	listAudioInputDevices,
	mogomogoEnabled,
	requestNotificationPermission,
	selectInputDevice,
	setInputChannelMode,
	startMogomogo,
	stopMogomogo,
	useMogomogoingUsers,
} from '@/utility/mogomogo/index.js';

const loaded = ref(false);
const devices = ref<MediaDeviceInfo[]>([]);
// 切り替えに失敗したとき、選んだ表示のまま残ったラジオボタンを今の設定に戻すために描き直す
const deviceListKey = ref(0);

// 一覧はウィジェットと同じ取得元を使う
const { users: otherUsers, fetched: usersFetched } = useMogomogoingUsers();

const deviceLabel = computed(() => {
	if (myMogomogo.deviceId == null) return i18n.ts._mogomogo.defaultDevice;
	const listed = devices.value.find(device => device.deviceId === myMogomogo.deviceId)?.label;
	if (listed) return listed;
	// マイクの許可前は名前が取れないので、選んだときに覚えた名前を出す
	const saved = store.r.mogomogoInputDevice.value;
	return saved?.id === myMogomogo.deviceId ? saved.label : myMogomogo.deviceId;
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
		logMogomogoError('list the input devices', err);
		os.alert({ type: 'error', text: errorText(err) });
	}
}

async function selectDevice(value: string) {
	const device = value === '' ? null : { id: value, label: devices.value.find(d => d.deviceId === value)?.label ?? '' };
	await selectInputDevice(device).catch(err => {
		logMogomogoError('switch the input device', err);
		deviceListKey.value++;
		os.alert({ type: 'error', text: errorText(err) });
	});
}

// 始める・やめる途中や切り替え中は選べなくする
const channelModeOptions = computed(() => ([
	{ value: 'left', label: i18n.ts._mogomogo.channelModeLeft },
	{ value: 'right', label: i18n.ts._mogomogo.channelModeRight },
	{ value: 'mono', label: i18n.ts._mogomogo.channelModeMono },
	{ value: 'stereo', label: i18n.ts._mogomogo.channelModeStereo },
] satisfies { value: ChannelMode; label: string; }[]).map(option => ({ ...option, disabled: isInputLocked.value })));

const channelMode = computed<ChannelMode>({
	get: () => myMogomogo.channelMode,
	set: mode => {
		setInputChannelMode(mode).catch(err => {
			logMogomogoError('change the channel mode', err);
			os.alert({ type: 'error', text: errorText(err) });
		});
	},
});

async function open() {
	try {
		await requestNotificationPermission();
		await startMogomogo();
		// マイクの許可後はデバイス名が取れる
		devices.value = await listAudioInputDevices();
	} catch (err) {
		os.alert({ type: 'error', title: i18n.ts._mogomogo.failedToStart, text: errorText(err) });
	}
}

async function close() {
	await stopMogomogo();
}

onMounted(async () => {
	// 起動時に済んでいればそのまま（先にこのページを開いたときも、起動時と同じくストリームにつなぐ）
	await initMogomogo({ stream: store.s.realtimeMode ? useStream() : null }).catch(() => {});
	loaded.value = true;
	if (!mogomogoEnabled.value) return;
	// 許可を求めずに一覧を取る（許可済みなら前回のデバイスがまだあるか分かる）
	loadDevices(false);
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
	grid-template-columns: minmax(0, 1fr);
	gap: 4px;
}

.deviceOption {
	display: flex;
	align-items: flex-start;
	gap: 8px;
	box-sizing: border-box;
	min-width: 0;
	padding: 8px 10px;
	border-radius: 8px;
	text-align: left;
	cursor: pointer;

	&:hover:not(.deviceOptionDisabled) {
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

.deviceOptionDisabled {
	opacity: 0.6;
	cursor: default;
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

.users {
	display: grid;
	gap: 12px;
}

</style>
