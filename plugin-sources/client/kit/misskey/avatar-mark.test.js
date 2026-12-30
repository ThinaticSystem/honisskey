/**
 * アバターの印（Misskey の語彙の avatarMark。部品は kit/misskey/avatar-mark.js）が、モゴモゴでない宣言にも、同じに当たること。
 * テスト用のページ（test-browser/page/avatarMarkRoster.js。当番の、小さな定義を、偽のホストに載せたもの）を、実際のヘッドレス Chromium で開く。通信しない。
 * モゴモゴの宣言での様子は、app/mogomogo/plugin.page.test.js が確かめる。
 * 確かめること: こちらの部品が描く顔（行の絵）に、印つきで真の項目の印が重なること。動きの設定が入なら、絵文字 1 つにつき 2 つが舞い、切なら、右上に 1 つ。
 * 飾りであること（支援技術の木に出ない・押せない）。1 つのアバターの印は、2 種類まで。印になる真偽は、文にしないこと。
 * ホストが描くアバターの上の置き場所（ホストの口 place）にも、同じ印が出て、印の要らない利用者には、置く先の要素が作られず、変化が届くと、読み込み直さずに、付く・消えること。
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { openPage } from '../../test-browser/harness.js'

/** @typedef {import('playwright-core').Page} Page */

const SURFACE = 'main msie-surface'
/** 絵文字の絵（本家のサーバーが配るもの）の代わり。テストのページと同じ所から配る */
const EMOJI = { type: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><circle cx="18" cy="18" r="18" fill="#fc0"/></svg>' }
const FILES = { '/twemoji/1f514.svg': EMOJI, '/twemoji/2b50.svg': EMOJI, '/twemoji/1f525.svg': EMOJI }

/**
 * @typedef {{ box: number[], hidden: string | null, pointer: string, items: { type: string, emoji: string, loaded: boolean, duration: string, delay: string,
 *   count: string, name: string, at: number[], size: number[] }[] }} Mark
 *   印の箱 1 つ。box は、アバターの箱からの、左・上のずれと、幅・高さの差。items は、中の印（type は note = 舞う・badge = 止まった。at は、アバターの右上の角からの、右・上のずれ。size は、絵の、置かれた大きさ = 動きで伸び縮みする前の、幅と高さ）
 */

/**
 * ページの中で動く: アバターの箱（絵を持つ箱）の中の、印の箱を読む。
 * @param {Element} avatar アバターの箱
 * @returns {Mark[]}
 */
function marksIn(avatar) {
  const outer = avatar.getBoundingClientRect()
  const round = (/** @type {number} */ value) => Math.round(value * 10) / 10 + 0
  // 印の箱は、影の木を持つ（ホストの置く先の要素の中では、その子）
  return [...avatar.querySelectorAll('div')].filter((box) => box.shadowRoot !== null).map((box) => {
    const rect = box.getBoundingClientRect()
    return {
      box: [round(rect.x - outer.x), round(rect.y - outer.y), round(rect.width - outer.width), round(rect.height - outer.height)],
      hidden: box.getAttribute('aria-hidden'),
      pointer: getComputedStyle(box).pointerEvents,
      items: [...(box.shadowRoot?.children ?? [])].flatMap((item) => {
        const image = item.querySelector('img')
        if (!(item instanceof HTMLElement) || image === null) return []

        const style = getComputedStyle(item)
        const drawn = image.getBoundingClientRect()
        return [
          {
            type: item.className,
            emoji: new URL(image.src).pathname,
            loaded: image.complete && image.naturalWidth > 0,
            duration: style.animationDuration,
            delay: style.animationDelay,
            count: style.animationIterationCount,
            name: style.animationName,
            at: [round(drawn.right - outer.right), round(outer.y - drawn.y)],
            size: [round(parseFloat(getComputedStyle(image).width)), round(parseFloat(getComputedStyle(image).height))],
          },
        ]
      }),
    }
  })
}

/**
 * @param {Page} page
 * @param {string} name 行の人の名前
 * @returns {Promise<Mark[]>} その行の顔の、印
 */
const rowMarks = (page, name) => page.locator(`${SURFACE} .mk-row`).filter({ hasText: name }).locator('.mk-avatar-box').evaluate(marksIn)

/**
 * @param {Page} page
 * @param {string} userId
 * @returns {Promise<{ containers: number, marks: Mark[] }>} ホストが描くアバター（の代わり）の、置く先の要素の数と、印
 */
const hostMarks = async (page, userId) => {
  const avatar = page.locator(`header [data-user="${userId}"]`)
  return { containers: await avatar.locator(':scope > div').count(), marks: await avatar.evaluate(marksIn) }
}

/**
 * 値が、期待になるまで待つ（5 秒まで）。
 * @template TValue
 * @param {() => Promise<TValue>} read
 * @param {(value: TValue) => void} check
 */
async function eventually(read, check) {
  const until = Date.now() + 5_000
  for (;;) {
    const value = await read()
    try {
      check(value)
      return value
    } catch (error) {
      if (Date.now() > until) throw error
      await new Promise((resolve) => { setTimeout(resolve, 50) })
    }
  }
}

describe('Misskey の見た目の、アバターの印を、当番の宣言で（ヘッドレス Chromium）', () => {
  test('動きの設定が入: 印つきで真の項目を持つ人の、行の絵に、絵文字 1 つにつき 2 つの印が舞う（3.6 秒で 1 周。等間隔）。印の箱は、絵と同じ大きさで、支援技術から隠れ、押せない。真でない人には、箱が無い', async (t) => {
    const { page, pageErrors, consoleErrors } = await openPage(t, 'avatarMarkRoster', { files: FILES })

    const [mark] = await eventually(() => rowMarks(page, '当番 1'), (marks) => { assert.equal(marks[0]?.items.every((item) => item.loaded), true) })
    assert.deepEqual({ box: mark.box, hidden: mark.hidden, pointer: mark.pointer }, { box: [0, 0, 0, 0], hidden: 'true', pointer: 'none' })
    assert.deepEqual(mark.items.map(({ type, emoji, duration, delay, count, name, size }) => ({ type, emoji, duration, delay, count, name, size })), [
      { type: 'note', emoji: '/twemoji/1f514.svg', duration: '3.6s', delay: '0s', count: 'infinite', name: 'float', size: [18.4, 18.4] },
      { type: 'note', emoji: '/twemoji/1f514.svg', duration: '3.6s', delay: '1.8s', count: 'infinite', name: 'float', size: [18.4, 18.4] },
    ])

    assert.deepEqual(await rowMarks(page, '当番 2'), [])
    // 支援技術の木に、印は出ない。印になる真偽（居る）は、文にもならない
    assert.deepEqual((await page.locator(SURFACE).ariaSnapshot()).split('\n').filter((line) => /img|居る/.test(line)), [])
    assert.deepEqual([pageErrors, consoleErrors], [[], []])
  })

  test('動きの設定が切: 絵の右上に、絵文字を 1 つ、置く（上と右に、字の 0.2 倍はみ出す。大きさは、絵の短い辺の 40%）。2 種類めは、その左', async (t) => {
    const { page } = await openPage(t, 'avatarMarkRoster', { files: FILES, page: { animation: false } })

    const [one] = await eventually(() => rowMarks(page, '当番 1'), (marks) => { assert.equal(marks[0]?.items.every((item) => item.loaded), true) })
    // 絵は 46px。字の大きさは 18.4px（40%）。はみ出しは 3.7px（0.2em）。2 種類めは、字の 1.1 倍、左（右の端は、絵の右の端から 16.5px 内）
    assert.deepEqual(
      one.items.map(({ type, emoji, name, at, size }) => ({ type, emoji, name, at, size })),
      [{ type: 'badge', emoji: '/twemoji/1f514.svg', name: 'none', at: [3.7, 3.7], size: [18.4, 18.4] }],
    )

    const [two] = await rowMarks(page, '当番 3')
    assert.deepEqual(
      two.items.map(({ emoji, at }) => ({ emoji, at })),
      [
        { emoji: '/twemoji/1f514.svg', at: [3.7, 3.7] },
        { emoji: '/twemoji/2b50.svg', at: [-16.5, 3.7] },
      ],
    )
  })

  test('1 つのアバターに載る印は、2 種類まで（宣言の順。3 つめは、出さない）。絵文字を、かわるがわる、等間隔に湧かせる', async (t) => {
    const { page } = await openPage(t, 'avatarMarkRoster', { files: FILES, page: { members: { u1: { here: true, lead: true, fire: true } } } })

    const [mark] = await eventually(() => rowMarks(page, '当番 1'), (marks) => { assert.equal(marks[0]?.items.length, 4) })

    assert.deepEqual(
      mark.items.map(({ emoji, delay }) => `${emoji} ${delay}`),
      ['/twemoji/1f514.svg 0s', '/twemoji/2b50.svg 0.9s', '/twemoji/1f514.svg 1.8s', '/twemoji/2b50.svg 2.7s'],
    )
  })

  test('印の無い真偽（遅れる）は、前と同じに、お知らせの箱で出る。印になる真偽が、偽になると、読み込み直さずに、印が消える', async (t) => {
    const { page } = await openPage(t, 'avatarMarkRoster', { files: FILES, page: { members: { u1: { here: true, late: true } } } })
    await eventually(() => rowMarks(page, '当番 1'), (marks) => { assert.equal(marks.length, 1) })
    assert.deepEqual(await page.locator(`${SURFACE} .mk-row`).filter({ hasText: '当番 1' }).locator('.mk-info').allInnerTexts(), ['遅れる'])

    await page.evaluate(() => { globalThis.testControl.set('u1', 'here', false) })

    await eventually(() => rowMarks(page, '当番 1'), (marks) => { assert.deepEqual(marks, []) })
  })

  test('ホストが描くアバター: 印の要る利用者にだけ、置く先の要素が作られ、同じ印が出る。変化が届くと、読み込み直さずに、付く・消える（ホストの口 place）', async (t) => {
    const { page, pageErrors } = await openPage(t, 'avatarMarkRoster', { files: FILES })
    await eventually(() => rowMarks(page, '当番 1'), (marks) => { assert.equal(marks.length, 1) })
    await page.evaluate(() => { for (const userId of ['u1', 'u2', 'stranger']) globalThis.testControl.drawAvatar(userId) })

    const shown = await hostMarks(page, 'u1')
    assert.equal(shown.containers, 1)
    assert.deepEqual(
      shown.marks.map((mark) => ({
        box: mark.box,
        hidden: mark.hidden,
        pointer: mark.pointer,
        items: mark.items.map(({ type, emoji, duration, delay }) => `${type} ${emoji} ${duration} ${delay}`),
      })),
      [{ box: [0, 0, 0, 0], hidden: 'true', pointer: 'none', items: ['note /twemoji/1f514.svg 3.6s 0s', 'note /twemoji/1f514.svg 3.6s 1.8s'] }],
    )

    assert.deepEqual(
      [await hostMarks(page, 'u2'), await hostMarks(page, 'stranger')],
      [
        { containers: 0, marks: [] },
        { containers: 0, marks: [] },
      ],
      '印の要らない利用者には、置く先の要素が無い',
    )

    await page.evaluate(() => { globalThis.testControl.set('u2', 'here', true) })
    await eventually(() => hostMarks(page, 'u2'), (found) => { assert.deepEqual([found.containers, found.marks.length], [1, 1]) })
    await page.evaluate(() => { globalThis.testControl.set('u1', 'here', false) })
    await eventually(() => hostMarks(page, 'u1'), (found) => { assert.deepEqual(found, { containers: 0, marks: [] }) })

    assert.deepEqual(pageErrors, [])
  })
})
