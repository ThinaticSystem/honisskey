/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const WIDTH = 0.25;

let isPlaced = false;

/** Puts into the document the filter that gives an emoji a white outline, so that it can be told from a coloured button. `drop-shadow` rounds what is under a pixel */
export function placeOutline(): void {
	if (isPlaced) return;
	isPlaced = true;

	window.document.body.insertAdjacentHTML('beforeend', `
		<svg width="0" height="0" style="position: absolute; visibility: hidden;" aria-hidden="true">
			<filter id="honiplug-outline" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">
				<feMorphology in="SourceAlpha" operator="dilate" radius="${WIDTH}" result="outline"/>
				<feFlood flood-color="#fff"/>
				<feComposite in2="outline" operator="in"/>
				<feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>
			</filter>
		</svg>
	`);
}
