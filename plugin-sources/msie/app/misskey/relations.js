/**
 * misskey の、原子（present した状態と操作）どうしの関係。
 * 宣言（app.js）とは別の単位に書き、入口が、関係を付けて組み立てるときにこちらを使う。
 * 表は「行は、列を（マスの観点）する」と読む。接続は、タイムラインと通知のためにある。
 * タイムラインと通知が、接続が済むまで使えないことは、ここには書かない（app.js の操作の実行条件から読まれる）。
 */
import { relations, group, relate, supports } from '../../core/index.js'
import { misskey } from './app.js'

export const misskeyArranged = relations(misskey, (a) => {
  const timeline = group([a.post, a.reload, a.timeline, a.react], { name: 'タイムライン' })
  const notifications = group([a.readNotifications, a.notifications])
  const connection = group([a.configure, a.clientConfiguration], { name: '接続' })

  relate`           | ${timeline} : ${notifications}
   ________________ + ___________ + ________________
   ${connection}    | ${supports} : ${supports}
  `
})
