/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineComponent, h, inject, provide } from 'vue';
import type { Component, InjectionKey } from 'vue';
import type { Host, Surface } from 'honiplug-kit';
import type { Session } from './session/session.js';

/** どの部品も使う物 */
export type Screen = {
	host: Host;
	session: Session;
	/** 宣言（app.ts）を開いた面 */
	surface: Surface;
};

export const SCREEN: InjectionKey<Screen> = Symbol('screen');

export const useScreen = (): Screen => inject(SCREEN)!;

/** 本体のあちこちに置かれる部品に、同じ画面の物を渡す */
export const provideScreen = (screen: Screen) => (component: Component, props: object = {}): Component => defineComponent({
	inheritAttrs: false,
	setup(_, { attrs }) {
		provide(SCREEN, screen);
		return () => h(component, { ...attrs, ...props });
	},
});
