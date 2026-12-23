import { series } from '../../../deepseek/moe.ts'
import { options as batch, type Plan } from '../batch/scheduler.ts'
import { reference, type Cluster } from '../cluster.ts'
import { fits, type Layout, type Run } from './engine.ts'

export const choices = {
  users: batch.users,
  mix: [0, 1, 2, 3, 4],
  interval: batch.interval,
  size: batch.size,
  ib: [3.125, 6.25, 12.5, 25, 50],
  rails: [1, 2, 4, 8],
  route: [0, 1, 2],
}
export const titles = ['自由调度', '01　长文积压', '02　续写卡顿', '03　链路拥塞', '04　热点租户']
export const instructions = [
  '跟踪一条请求，看看首字送出后，下一字为什么还要等。修改参数后会重放同一批流量。',
  '128 条长文摘要同时到达。固定 128 卡，缩短首字等待，保留足够的生成能力。',
  '换成长回答后，首字很快，第二个字却等了很久。在同样的 128 卡内重新分配两池。',
  '大段 KV 挤在同一条上行链路。总带宽预算为 12.5 GB/s，单条最多 6.25 GB/s。避免链路排队。',
  '大客户占约三分之二流量，按租户绑定让少数节点爆满。只改调度策略，让负载更均衡。',
]
export const hints = [
  '',
  '观察 P 节点的排队数。增加 P 卡，直到第二字等待开始恶化。',
  '查看第二字等待的分解。若传输很快而 D 队列很长，把一部分 P 卡让给 D。',
  '单条速度 × 上行条数是总带宽。拆成多条链路可以同时搬运不同节点的 KV。',
  '比较轮询与最早可用。长短请求混合时，任务数量相同也可能有不同的工作量。',
]
export type Session = {
  open: boolean
  lesson: number
  wins: boolean[]
  plan: Layout
  focus: number
  step: number
  checked: boolean
}
export function splits(c: Cluster, nodes: number) {
  return series(nodes).filter((i) => fits(c, nodes, i))
}
export function hardware(c: Cluster, lesson: number) {
  return lesson || !c.split ? reference() : c
}
export function initialPD(c: Cluster, lesson = 0, from?: Plan): Session {
  const base = hardware(c, lesson)
  const nodes = lesson ? 16 : base.pre + base.dec
  const plan: Layout = {
    nodes,
    pre: lesson ? [0, 4, 12, 8, 4][lesson] : base.pre,
    mix: lesson ? [0, 3, 4, 3, 0][lesson] : (from?.mix ?? 3),
    users: from?.users ?? 128,
    interval: from?.interval ?? 0,
    size: from?.size ?? 16,
    route: lesson === 4 ? 0 : 2,
    ib: lesson === 3 ? 3.125 : base.ib,
    rails: lesson === 3 ? 1 : 4,
  }
  return {
    open: true,
    lesson,
    wins: [false, false, false, false],
    plan,
    focus: 0,
    step: 0,
    checked: false,
  }
}
export function editable(lesson: number, k: keyof Layout) {
  if (!lesson) return true
  if (lesson < 3) return k === 'pre'
  if (lesson === 3) return k === 'rails' || k === 'ib'
  return k === 'route'
}
export function validPD(u: Session, c: Cluster) {
  if (
    !u.plan ||
    typeof u.open !== 'boolean' ||
    typeof u.checked !== 'boolean' ||
    !Number.isInteger(u.lesson) ||
    !titles[u.lesson] ||
    !Array.isArray(u.wins) ||
    u.wins.length !== 4 ||
    !u.wins.every((x) => typeof x === 'boolean')
  )
    return false
  const a = u.plan
  const base = hardware(c, u.lesson)
  const origin = initialPD(c, u.lesson).plan
  if (![8, 16, 44, origin.nodes].includes(a.nodes) || !splits(base, a.nodes).includes(a.pre))
    return false
  if (!Object.entries(choices).every(([key, values]) => values.includes(a[key as keyof Layout])))
    return false
  if (
    (Object.keys(origin) as (keyof Layout)[]).some((k) => !editable(u.lesson, k) && origin[k] !== a[k])
  )
    return false
  return (
    Number.isInteger(u.focus) &&
    u.focus >= 0 &&
    u.focus < a.users &&
    Number.isInteger(u.step) &&
    u.step >= 0 &&
    u.step <= 9
  )
}
export function objectives(lesson: number, r: Run, a: Layout): [string, boolean][] {
  const v = r.metrics
  switch (lesson) {
    case 1:
      return [
        ['P95 首字 ≤ 1800 ms', v.first <= 1800],
        ['有效吞吐 ≥ 900 token/s', v.rate >= 900],
        ['P95 首二字间隔 ≤ 180 ms', v.gap <= 180],
      ]
    case 2:
      return [
        ['P95 首字 ≤ 250 ms', v.first <= 250],
        ['P95 首二字间隔 ≤ 3100 ms', v.gap <= 3100],
        ['有效吞吐 ≥ 3300 token/s', v.rate >= 3300],
      ]
    case 3:
      return [
        ['单条 ≤ 6.25 GB/s', a.ib <= 6.25],
        ['总带宽 ≤ 12.5 GB/s', a.ib * a.rails <= 12.5],
        ['P95 交接 ≤ 125 ms', v.transfer <= 125],
      ]
    case 4:
      return [
        ['D 峰均比 ≤ 1.8', v.skew <= 1.8],
        ['P95 总延迟 ≤ 950 ms', v.latency <= 950],
      ]
    default:
      return []
  }
}
