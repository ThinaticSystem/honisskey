/** 吹き出し（kit/misskey/tooltip.js）。要素に 1 度だけ付ける */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { attachTooltip, followTooltip } from './tooltip.js'

class FakeElement {
  /** @param {string} label */
  constructor(label) { this.label = label }
  /** @param {string} name */
  getAttribute(name) { return name === 'aria-label' ? this.label : null }
}

Reflect.set(globalThis, 'HTMLElement', FakeElement)
/** @param {string} label @returns {HTMLElement} */
const element = (label) => /** @type {any} */ (new FakeElement(label))

describe('吹き出し', () => {
  test('同じ要素には 1 度だけ付け、文は出すたびに読む（省くと読み上げの名前）', () => {
    /** @type {[HTMLElement, () => string | null][]} */
    const attached = []
    followTooltip((target, text) => { attached.push([target, text]) })
    const one = element('聞き耳を立てる')
    attachTooltip(one)
    attachTooltip(one)
    attachTooltip(undefined)
    attachTooltip(element('y'), () => 'ヒント')

    assert.deepEqual(attached.map(([target, text]) => [target === one, text()]), [[true, '聞き耳を立てる'], [false, 'ヒント']])
  })
})
