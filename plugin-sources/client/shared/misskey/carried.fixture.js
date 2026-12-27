/**
 * テストの道具: 投げられた値を、コアが、どんな断りとして運ぶかを読む。
 * コアの語（refuse）で作った断りの、種類と、添えたものは、コアを通したときにだけ見える（投げる値そのものには、文言しか無い）ので、
 * 1つの操作が、その値を投げ直すだけの定義を作って、実行した結果の、最後の要素の error を返す。
 */
import { app, operation, present } from '../../core/index.js'

/**
 * @param {Promise<unknown>} failing 拒否されるはずの Promise
 * @returns {Promise<import('../../core/app.js').ElementError>} コアが運ぶ断り。作者の断りでなければ、種類は failed
 * @throws 拒否されなかったとき
 */
export async function carried(failing) {
  /** @type {{ thrown: unknown } | null} */
  let caught = null
  try {
    await failing
  } catch (error) {
    caught = { thrown: error }
  }
  if (caught === null) throw new Error('拒否されるはずの Promise が、解決しました')
  const { thrown } = caught
  const session = app('carrier', () => {
    present(operation('rethrow', { changes: [], run: () => { throw thrown } }), { name: '投げ直す' })
  })(undefined).connect({ kind: 'machine', client: null, identity: null })
  for await (const element of session.invoke('rethrow')) {
    if ('error' in element) return element.error
  }
  throw new Error('コアが、断りを返しませんでした')
}
