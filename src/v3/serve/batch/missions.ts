import type { Cluster } from '../cluster.ts'
import type { Model } from '../engine.ts'
import { Scheduler, defaults, options, type Metrics, type Plan } from './scheduler.ts'

export const lessons = [
  {
    title: '自由压测',
    question:
      '连续批处理（Continuous Batching）每轮都能给空位补入新请求。点击任意请求，跟踪它的排队、入批、换池和回收。',
    hint: '',
  },
  {
    title: '01　长尾占槽',
    question: '短回答已结束，下一批却还在排队。让新请求及时填补空位，同时改善首字延迟。',
    hint: '观察首批请求陆续完成后，空位能否在下一轮补入。',
  },
  {
    title: '02　显存碎片',
    question: '短请求挤满 KV 池。配额固定，在不明显损失吞吐量的情况下，把平均尾页浪费降到 20% 以内。',
    hint: '一条 17 token 的请求在 64 token 页里空出多少？对比更小的页。',
  },
  {
    title: '03　流式卡顿',
    question: '长提示词进入后，正在读回答的用户感到卡顿。调整每轮 token 预算，兼顾吞吐与 P95 字间隔。',
    hint: '预算太小会拖慢长提示词，太大又会拉长一次迭代。试试中间档。',
  },
]
export const editable = (lesson: number, key: keyof Plan) =>
  !lesson || key === ['', 'continuous', 'size', 'budget'][lesson]
export function initialPlan(lesson: number): Plan {
  const p = defaults()
  if (lesson === 1) p.continuous = 0
  if (lesson === 2) Object.assign(p, { size: 64, mix: 1, quota: 1024, slots: 64 })
  if (lesson === 3) Object.assign(p, { budget: 1024, mix: 2, slots: 32, quota: 8192 })
  return p
}
export type Session = {
  open: boolean
  lesson: number
  plan: Plan
  step: number
  wins: boolean[]
  selected: number
}
export const initialSession = (): Session => ({
  open: true,
  lesson: 0,
  plan: defaults(),
  step: 0,
  wins: [false, false, false],
  selected: 0,
})
export function validSession(s: Session) {
  if (!s.plan || !Number.isInteger(s.lesson) || !lessons[s.lesson]) return false
  const init = initialPlan(s.lesson)
  return (
    typeof s.open === 'boolean' &&
    Array.isArray(s.wins) &&
    s.wins.length === 3 &&
    s.wins.every((v) => typeof v === 'boolean') &&
    Number.isInteger(s.step) &&
    s.step >= 0 &&
    s.step <= 100000 &&
    Number.isInteger(s.selected) &&
    s.selected >= 0 &&
    s.selected < s.plan.users &&
    (Object.keys(options) as (keyof Plan)[]).every(
      (k) => options[k].includes(s.plan[k]) && (editable(s.lesson, k) || init[k] === s.plan[k]),
    )
  )
}
export function targets(lesson: number, c: Cluster, m: Model) {
  if (!lesson) return
  const initial = initialPlan(lesson)
  const run = (plan: Plan) => new Scheduler(c, plan, m).run().metrics()
  const base = run(initial)
  const tuned = run({ ...initial, continuous: 1, size: lesson === 2 ? 8 : initial.size, budget: 256 })
  const rate = Math.ceil(tuned.rate * 0.92)
  const gap = Math.ceil(tuned.gap * 1.08)
  const first = Math.ceil(tuned.first * 1.04)
  const meets = (v: Metrics) =>
    v.rate >= rate && (lesson === 1 ? v.first <= first : lesson === 2 ? v.waste <= 0.2 : v.gap <= gap)
  return { base, rate, gap, first, meets }
}
export type Targets = ReturnType<typeof targets>
