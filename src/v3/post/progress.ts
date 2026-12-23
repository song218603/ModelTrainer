import { target, type Parameters, type State } from '../engine.ts'
import { peak, tokensPerStep, type Config } from '../plan.ts'
import { grpo, policy, supervised, type Features } from './model.ts'

export const titles = ['32K 扩展', '128K 扩展', '监督微调', 'GRPO 强化学习']
export const checkpoints = ['预训练', '32K', '128K Base', 'SFT', '最终策略']
export const limits = [1000, 1000, 2000, 32]
export const controls = {
  chunks: [1, 2, 4, 8, 16, 32, 64, 128],
  scale: [1, 8, 40],
  mix: [0.2, 0.5, 0.8],
  mask: [0, 1],
  count: [4, 8, 16],
  beta: [0, 0.04, 0.3],
  style: [0, 0.2, 0.9],
}
export type Settings = Record<keyof typeof controls, number>
const defaults: Settings = { chunks: 1, scale: 40, mix: 0.5, mask: 1, count: 8, beta: 0.04, style: 0.2 }
type Point = { at: number; value: number; lr: number; kl: number }
type Stage = {
  net: Parameters
  step: number
  series: Point[]
  seconds: number
  settings: Settings
  group?: Omit<ReturnType<typeof grpo>, 'net'>
}
export type Post = { stages: Stage[] }
export function weights(s: Parameters): Parameters {
  return { w: s.w.slice(), m: s.m.slice(), v: s.v.slice(), round: s.round }
}
export function startPost(base: State): Post {
  if (base.seen !== target) throw Error('Incomplete checkpoint')
  return { stages: [{ net: weights(base), step: 0, seconds: 0, series: [], settings: { ...defaults } }] }
}
export const complete = (post: Post) => post.stages.length === 4 && post.stages[3].step === limits[3]
export function nextStage(post: Post) {
  const i = post.stages.length - 1,
    prev = post.stages[i]
  if (i >= 3 || prev.step !== limits[i]) throw Error('Finish this stage first')
  const net = weights(prev.net)
  // New objectives start fresh moments, while long-context continuation retains them.
  if (i >= 1) {
    net.m.fill(0)
    net.v.fill(0)
    net.round = 0
  }
  post.stages.push({ net, step: 0, seconds: 0, series: [], settings: { ...prev.settings } })
}
export function resources(c: Config, i: number, options: Settings, ms: number) {
  const { activation, gb } = peak(c)
  const length = [32768, 131072, 4096, 1024][i]
  const batch = [1920, 480, 1500, 1024 * options.count][i]
  const blocks = i < 2 ? options.chunks : 1
  // Single sequence per local microbatch. Blocked activation offload is a proxy.
  const memory = i < 2 ? gb - activation + (activation * length) / (c.seq * c.micro * blocks) : gb
  const tokens = batch * length
  const multiplier =
    i < 2 ? (1 + 0.055 * (length / 4096 - 1)) * (1 + 0.09 * Math.log2(blocks)) : i === 2 ? 1 : 6
  return {
    length,
    batch,
    memory,
    tokens,
    seconds: (((ms / 1000) * tokens) / tokensPerStep(c)) * multiplier,
  }
}
export function blocker(c: Config, i: number, settings: Settings) {
  if (i < 2 && resources(c, i, settings, 0).memory > 80)
    return '预计显存超过 80 GB。增加激活分块数，将暂时不用的块卸载到主机。'
  if (i === 2 && !settings.mask) return '样本 B 能看到 A 的答案，发生跨样本泄漏。请开启样本隔离。'
  return ''
}
export function advancePost(post: Post, x: Features, c: Config, ms: number, ticks: number) {
  const i = post.stages.length - 1,
    s = post.stages[i],
    o = s.settings
  if (blocker(c, i, o) || s.step >= limits[i] || !Number.isInteger(ticks) || ticks < 1)
    throw Error('Stage unavailable')
  const timing = resources(c, i, o, ms)
  const end = Math.min(limits[i], s.step + ticks)
  while (s.step < end) {
    let point: Point
    if (i === 3) {
      const ref = policy(x, post.stages[2].net)
      const { net, ...group } = grpo(s.net, x, ref, s.step, o.count, o.beta, o.style)
      s.group = group
      s.net = net
      point = { at: s.step + 1, value: group.mean, lr: group.lr, kl: group.kl }
    } else {
      const result = supervised(s.net, x, i, s.step, o.mix, o.scale)
      s.net = result.net
      point = { at: s.step + 1, value: result.loss, lr: result.lr, kl: 0 }
    }
    s.seconds += timing.seconds
    s.step++
    if (i === 3 || s.step % 20 === 0 || s.step === 1 || s.step === end) {
      const prev = s.series.at(-1)
      if (prev && i !== 3 && prev.at % 20 !== 0 && prev.at !== 1) s.series.pop()
      s.series.push(point)
    }
  }
}
function validGroup(g: Stage['group'], count: number) {
  return (
    !!g &&
    [g.mean, g.std, g.clipped, g.kl, g.lr].every(Number.isFinite) &&
    Array.isArray(g.old) &&
    g.old.length === 4 &&
    g.old.every(Number.isFinite) &&
    [g.ids, g.rewards, g.advantages].every(
      (a) => Array.isArray(a) && a.length === count && a.every(Number.isFinite),
    ) &&
    g.ids.every((id) => Number.isInteger(id) && id >= 0 && id < 4)
  )
}
export function validPost(p: Post) {
  return (
    !!p &&
    Array.isArray(p.stages) &&
    p.stages.length > 0 &&
    p.stages.length <= 4 &&
    p.stages.every(
      (s, i) =>
        s?.net &&
        s.settings &&
        Number.isInteger(s.step) &&
        s.step >= 0 &&
        s.step <= limits[i] &&
        (i === p.stages.length - 1 || s.step === limits[i]) &&
        Number.isFinite(s.seconds) &&
        s.seconds >= 0 &&
        Number.isSafeInteger(s.net.round) &&
        s.net.round >= 0 &&
        [s.net.w, s.net.m, s.net.v].every(
          (a) => Array.isArray(a) && a.length === 62 && a.every(Number.isFinite),
        ) &&
        Object.entries(controls).every(([k, values]) =>
          values.includes(s.settings[k as keyof Settings]),
        ) &&
        Array.isArray(s.series) &&
        s.series.length <= limits[i] &&
        (s.step ? s.series.at(-1)?.at === s.step : !s.series.length) &&
        s.series.every((r) => r && [r.at, r.value, r.kl, r.lr].every(Number.isFinite)) &&
        (i === 3 && s.step > 0 ? validGroup(s.group, s.settings.count) : !s.group),
    )
  )
}
