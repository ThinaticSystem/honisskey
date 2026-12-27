/**
 * 元（honisskey の feature/mogomogo）の、作者の操作感プレビューを動かして取った控え（preview.record.json）を読む道具。
 * プレビューは元の木にだけ在るので、ここでは動かさない。控えの取り方は、控えの「取り方」に書いてある
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * @typedef {import('./walk.fixture.js').Channels} Channels
 * @typedef {{ '元': Record<string, string>, '取り方': Record<string, string | string[]>, widths: Record<string, { channels: Channels, trees: Record<string, string[]> }> }} PreviewRecord
 */

export const PREVIEW_RECORD = join(import.meta.dirname, 'preview.record.json')

/** @returns {PreviewRecord} 取ってある控え */
export const readPreviewRecord = () => JSON.parse(readFileSync(PREVIEW_RECORD, 'utf8'))
