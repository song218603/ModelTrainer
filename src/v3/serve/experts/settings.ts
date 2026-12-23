import { reference, pool, type Cluster } from '../cluster.ts'
import { defaults, options, type Plan } from '../batch/scheduler.ts'
import { capacity, spares, primary } from './placement.ts'
import { skew, windows, type Comparison, type Scenario } from './simulation.ts'

export const lessons = [
  ['自由实验', '点击一张 GPU 查看它承载的专家。切换副本数，比较最忙的卡和跨机传输。'],
  ['01　单卡过热', '大量提示词命中同一组专家。最多增加 8 个副本，降低峰值负载并提高有效吞吐。'],
  ['02　跨机绕路', '32 个副本已上线。保持 GPU 负载均衡，同时把 IB 流量压回无副本时的水平。'],
  ['03　热点转移', 'Decode 在第 4 窗换了热门话题，旧副本失去作用。调整更新频率，观察下一窗能否恢复。'],
  ['04　迁移预算', 'Prefill 的热点会改变。迁移预算只有 45 GB，兼顾显存开销、跨节点流量和尾延迟。'],
]
export const hints = [
  '',
  '复制热专家可以把挤在同一张卡上的计算分出去。注意预算是全池合计。',
  '同一个 token 发往同一节点可以合包。允许少量负载差，优先使用已经到达的节点。',
  '只能根据已完成窗口的统计移动副本。比较第 4 窗和第 5 窗，观察部署变动。',
  '每换一个槽位需搬运约 2.55 GB 的 FP8 权重。先缩减副本，再尝试就近分流并定期更新。',
]
export const choices = {
  stage: [0, 1],
  layer: Array.from({ length: 58 }, (_, i) => i + 3),
  heat: [0, 40, 90],
  drift: [0, 1],
  copies: [0, 4, 8, 16, 32],
  refresh: [0, 1, 2, 3],
  routing: [0, 1, 2],
}
export type Session = {
  open: boolean
  lesson: number
  wins: boolean[]
  step: number
  a: Scenario
  checked: boolean
}
export function initialExperts(lesson = 0, from?: Plan): Session {
  const plan = from ? { ...from } : { ...defaults(), slots: 64, quota: 16384 }
  return {
    open: true,
    lesson,
    wins: lessons.slice(1).map(() => false),
    checked: false,
    step: lesson === 3 ? 3 : lesson === 4 ? 4 : 0,
    a: {
      plan,
      stage: lesson === 3 ? 1 : 0,
      layer: 3,
      heat: 90,
      drift: Number(lesson >= 3),
      copies: lesson >= 2 ? 32 : 0,
      refresh: lesson === 4 ? 1 : 0,
      routing: 1,
      pin: -1,
      target: -1,
    },
  }
}
export const hardware = (c: Cluster, l: number) => (l ? reference() : c)
export function editable(l: number, key: string) {
  return (
    !l || [[], ['copies'], ['routing'], ['refresh'], ['copies', 'refresh', 'routing']][l].includes(key)
  )
}
export function validExperts(u: Session, c: Cluster) {
  if (
    typeof u.open !== 'boolean' ||
    typeof u.checked !== 'boolean' ||
    !Number.isInteger(u.lesson) ||
    !lessons[u.lesson] ||
    !Number.isInteger(u.step) ||
    u.step < 0 ||
    u.step >= windows ||
    !Array.isArray(u.wins) ||
    u.wins.length !== lessons.length - 1 ||
    !u.wins.every((x) => typeof x === 'boolean') ||
    !u.a?.plan
  )
    return false
  const a = u.a,
    base = initialExperts(u.lesson).a
  for (const k of Object.keys(choices) as (keyof typeof choices)[]) {
    if (!choices[k].includes(a[k]) || (!editable(u.lesson, k) && a[k] !== base[k])) return false
  }
  for (const k of Object.keys(options) as (keyof Plan)[]) {
    if (!options[k].includes(a.plan[k]) || (u.lesson && a.plan[k] !== base.plan[k])) return false
  }
  const hw = hardware(c, u.lesson),
    p = pool(hw, !!a.stage)
  if (a.copies > capacity(hw, p)) return false
  return a.pin === -1
    ? a.target === -1
    : !u.lesson &&
        a.copies > 0 &&
        Number.isInteger(a.pin) &&
        a.pin >= 0 &&
        a.pin < 256 &&
        spares(p).includes(a.target) &&
        primary(p, a.pin) !== a.target
}
export function goals(u: Session, { base, run }: Comparison): [string, boolean][] {
  const v = run.metrics,
    b = base.metrics
  switch (u.lesson) {
    case 1:
      return [
        ['副本 ≤ 8', u.a.copies <= 8],
        ['峰均比 ≤ 2.4', v.skew <= 2.4],
        ['吞吐提升 ≥ 20%', v.rate >= 1.2 * b.rate],
      ]
    case 2:
      return [
        ['峰均比 ≤ 1.6', v.skew <= 1.6],
        ['IB 不超过无副本基线', v.ib <= b.ib],
      ]
    case 3:
      return [
        ['第 5、6 窗峰均比均 ≤ 9', run.frames.slice(4).every((f) => skew(f) <= 9)],
        ['整场计算耗时减少 ≥ 40%', v.compute <= b.compute * 0.6],
      ]
    case 4:
      return [
        ['迁移 ≤ 45 GB', v.migrated <= 45e9],
        ['整场峰均比 ≤ 3.9', v.skew <= 3.9],
        ['IB 不超过基线', v.ib <= b.ib],
        ['P95 总延迟降低 ≥ 12%', v.end <= b.end * 0.88],
      ]
    default:
      return []
  }
}
