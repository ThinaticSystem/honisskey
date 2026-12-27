/**
 * reservation の、原子（present した状態と操作）どうしの関係。
 * 空き枠と仮予約、自分の予約と取消が、それぞれ1つの関心事をなす。どちらも、もう一方のためにあるのではないので、表は書かない。
 * まとまりの名前は省く。区画の名前は、それぞれの一覧の名前になる。
 */
import { relations, group } from '../../core/index.js'
import { reservation } from './app.js'

export const reservationArranged = relations(reservation, (a) => {
  group([a.slots, a.reserve])
  group([a.reservations, a.cancel])
})
