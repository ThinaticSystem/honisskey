/**
 * テスト用のページ: どのページにも残る面の部品（kit/misskey/persistent.js）を、モゴモゴでない宣言で描く。
 * 宣言は、この中の、小さな定義: 音楽の再生（再生中の曲。1 つの値。止めると、値が無い）と、送っている途中のファイル（一覧）。通信しない。
 * 置く先は、body の div（右下に固定。ホストの代わりの、置き場所だけ）。スタイルは Misskey、面の置かれる所は persistent、面の名前は「再生と送信」。
 * 外の世界（音量、再生中か、送っている途中のファイル）は `globalThis.testControl.world()` で読む。
 * `globalThis.testControl.setFacts({ stalled, shared })` は、ファイルの真偽の事実（注意の調子のものと、ふつうのもの。どちらも絵を持つ）を変える。
 * `globalThis.testControl.setPreparing(真偽)` は、送っている途中のファイルを、支度の途中にする・戻す
 * （待ちの事実 = Misskey の語彙の wait を付けた真偽）
 */
import { z } from 'zod'
import { app, current, operation, present, shortValueText, state, tone, valueText } from 'msie'
import { entity, fields, id, ref } from 'msie/schema/zod.js'
import { dom } from 'msie/adapter/dom.js'
import { misskey } from '../../kit/misskey/style.js'
import { misskey as vocabulary } from '../../kit/misskey/vocabulary.js'
import { createFakeHost, fakeTooltip } from '../../host/misskey.fixture.js'
import { lendTo } from '../../kit/misskey/lent.js'
import { followTooltip } from '../../kit/misskey/tooltip.js'

// ホストの口の代わり
lendTo(document, createFakeHost({ origin: location.origin }).host)
followTooltip(fakeTooltip)

const world = {
  playing: true,
  volume: 40,
  uploads: [{ id: 'u1', name: 'photo.png', percent: 60, preparing: false, stalled: false, shared: false }],
  calls: /** @type {string[]} */ ([]),
}
/** @type {() => Promise<unknown>} 外で変わったことを、見ている側へ知らせる（宣言の中の、中だけの操作） */
let synced = () => Promise.resolve()

const jukebox = app('jukebox', () => {
  const track = entity('track', fields({
    id: id('曲ID'),
    title: z.string().meta({ title: '題' }),
    listeners: z.int().min(0).meta({ title: '聞いている人数', ...valueText('{n}人が聞いています'), ...shortValueText('{n}人'), ...vocabulary.icon('ti ti-headphones') }),
    volume: z.int().min(0).max(100).meta({ title: '音量' }),
  }).meta({ title: '曲' }), { name: (found) => found.title })

  const upload = entity('upload', fields({
    id: id('ファイルID'),
    name: z.string().meta({ title: '名前' }),
    percent: z.int().min(0).max(100).meta({ title: '進み', ...valueText('{n}% 送りました') }),
    preparing: z.boolean().meta({ title: '支度中…', ...vocabulary.wait(true) }),
    stalled: z.boolean().meta({ title: '送れていません', ...tone.warning, ...vocabulary.icon('ti ti-alert-triangle') }),
    shared: z.boolean().meta({ title: '共有中', ...vocabulary.icon('ti ti-users') }),
  }).meta({ title: 'ファイル' }), { name: (found) => found.name })

  const playing = state('playing', track.nullable(), { read: () => (world.playing ? { id: 't1', title: '朝', listeners: 3, volume: world.volume } : null) })
  const uploads = state('uploads', z.array(upload), { read: () => world.uploads })
  const setVolume = operation('setVolume', {
    input: fields({ track: ref(track, '曲'), volume: z.int().min(0).max(100).multipleOf(5).meta({ title: '音量', ...current('volume') }) }),
    changes: [playing],
    run: (input) => {
      world.volume = /** @type {number} */ (input.volume)
      world.calls.push(`setVolume ${world.volume}`)
    },
  })

  const stop = operation('stop', { input: fields({ track: ref(track, '曲') }), changes: [playing], run: () => { world.playing = false } })
  const cancel = operation('cancel', {
    input: fields({ upload: ref(upload, 'ファイル') }),
    changes: [uploads],
    run: (input) => {
      const { upload: { id: cancelled } } = /** @type {{ upload: { id: string } }} */ (/** @type {unknown} */ (input))
      world.uploads = world.uploads.filter((found) => found.id !== cancelled)
    },
  })

  // だれにも present しない。外で変わったこと（支度の途中か）を、見ている側へ知らせる
  const sync = operation('sync', { changes: [uploads], run: () => {} })
  synced = () => sync.invoke()

  present(playing, { name: '再生中の曲' })
  present(uploads, { name: '送っている途中のファイル' })
  present(setVolume, { name: '音量を変える' })
  // 絵を宣言していない口は、名前のまま。絵（Misskey の語彙）を宣言した口は、絵だけ
  present(stop, { name: '止める' })
  present(cancel, { name: '送るのをやめる', ...vocabulary.icon('ti ti-x') })
})

globalThis.testControl = {
  world: () => ({ ...world }),
  setFacts: (/** @type {{ stalled: boolean, shared: boolean }} */ facts) => {
    world.uploads = world.uploads.map((found) => ({ ...found, ...facts }))
    return synced()
  },
  setPreparing: (/** @type {boolean} */ on) => {
    world.uploads = world.uploads.map((found) => ({ ...found, preparing: on }))
    return synced()
  },
}
globalThis.started = (async () => {
  if (document.body === null) await new Promise((resolve) => { document.addEventListener('DOMContentLoaded', resolve, { once: true }) })
  const corner = document.createElement('div')
  corner.style.cssText = 'position: fixed; right: 16px; bottom: 16px; display: flex; flex-direction: column; ' +
    'max-inline-size: calc(100vw - 32px); max-block-size: calc(100dvh - 32px);'
  document.body.append(corner)
  await dom({ container: corner, style: misskey, place: 'persistent', name: '再生と送信' }).mount(jukebox(undefined))
})()
