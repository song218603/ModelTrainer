import { series, tokens } from '../deepseek/moe.ts'
import { inspect, issues, peak, tokensPerStep, type Config } from './plan.ts'
import { measure, schedule, type Load } from './schedule.ts'

export const target = 14.8e12
const boundaries = [10e12, 14.3e12, 14.633e12, target]
export function learningRate(step: number, seen: number) {
  if (step <= 2000) return (0.00022 * step) / 2000
  if (seen < 10e12) return 0.00022
  if (seen < 14.3e12) return 0.000022 + 0.000099 * (1 + Math.cos((Math.PI * (seen - 10e12)) / 4.3e12))
  return seen < 14.633e12 ? 0.000022 : 0.0000073
}
export const phaseName = (step: number, seen: number) =>
  step <= 2000
    ? '学习率预热'
    : seen < 10e12
      ? '稳定预训练'
      : seen < 14.3e12
        ? '余弦衰减'
        : seen < 14.633e12
          ? '低学习率收尾'
          : '最终收尾'
export function initial() {
  const zeros = () => series(62).map(() => 0)
  return {
    step: 0,
    seen: 0,
    seconds: 0,
    round: 0,
    w: zeros(),
    m: zeros(),
    v: zeros(),
    bias: series(58).map(() => series(256).map(() => 0)),
  }
}
export type State = ReturnType<typeof initial>
export function slice(c: Config, s: State, one: boolean) {
  const size = tokensPerStep(c)
  const until = boundaries.find((n) => n > s.seen) ?? target
  const maxStep = Math.ceil(Math.min(until, s.seen + 500e9) / size)
  const step = Math.min(maxStep, one || s.step < 3 ? s.step + 1 : s.step < 2000 ? 2000 : maxStep)
  return { step, seen: Math.min(target, size * step), steps: step - s.step }
}
export function sample(c: Config, s: State, layer: number) {
  return inspect(
    c,
    layer,
    s.bias[layer - 3].map((x) => x * 0.001),
    s.round,
  )
}
export type Parameters = Pick<State, 'w' | 'm' | 'v' | 'round'>
export function adam(s: Parameters, grad: number[], lr: number, decay = 0.1): Parameters {
  const norm = Math.hypot(...grad)
  const round = s.round + 1
  const clipped = grad.map((g) => g / Math.max(1, norm))
  const m = s.m.map((old, i) => 0.9 * old + 0.1 * clipped[i])
  const v = s.v.map((old, i) => 0.95 * old + 0.05 * clipped[i] ** 2)
  const w = s.w.map(
    (old, i) =>
      old -
      lr * (decay * old + m[i] / (1 - 0.9 ** round) / (Math.sqrt(v[i] / (1 - 0.95 ** round)) + 1e-8)),
  )
  return { round, w, m, v }
}
// A differentiable teaching proxy. One trainable residual scale per layer and one
// shared binary head. Router choices are fixed during backpropagation.
export function simulate(c: Config, s: State, one = false) {
  if (issues(c).length || peak(c).gb > 80 || s.seen >= target) throw Error('Job is not runnable')
  const { step, seen, steps } = slice(c, s, one)
  const y = tokens.map((i) => (i % 2 ? 1 : -1))
  const activations = [y.map((v, i) => v * (0.45 + 0.04 * (i % 11)))]
  const branches: number[][] = []
  const loads: Load[] = []
  const bias: number[][] = []
  for (let l = 0; l < 61; l++) {
    const layer = l < 3 ? null : sample(c, s, l)
    if (layer) {
      loads.push(measure(c, layer))
      bias.push(
        layer.b.hits.map((hits, i) => s.bias[l - 3][i] + (s.seen < 14.3e12 ? Math.sign(4 - hits) : 0)),
      )
    }
    const h = activations[l]
    const branch = h.map((x, i) => Math.tanh(x + (layer?.b.routes[i].output ?? 0)))
    branches.push(branch)
    activations.push(h.map((x, i) => x + ((0.5 + s.w[l]) * branch[i]) / 61))
  }
  const h = activations[61]
  const lambda = s.seen < 10e12 ? 0.3 : 0.1
  const grad = s.w.map(() => 0)
  let loss = 0,
    mtp = 0
  const dh = h.map((x, i) => {
    const z = 32 * x * s.w[61]
    const next = y[i] * (i % 17 === 0 ? -1 : 1),
      future = y[i] * (i % 7 === 0 ? -1 : 1)
    loss += Math.log1p(Math.exp(-next * z)) / h.length
    mtp += Math.log1p(Math.exp(-future * z)) / h.length
    const dz =
      (-next / (1 + Math.exp(next * z)) - (lambda * future) / (1 + Math.exp(future * z))) / h.length
    grad[61] += 32 * x * dz
    return 32 * s.w[61] * dz
  })
  for (let l = 60; l >= 0; l--)
    for (const i of tokens) {
      const a = branches[l][i]
      grad[l] += (dh[i] * a) / 61
      dh[i] *= 1 + ((0.5 + s.w[l]) * (1 - a * a)) / 61
    }
  const norm = Math.hypot(...grad)
  const lr = learningRate(step, s.seen)
  const { round, w, m, v } = adam(s, grad, lr)
  const timing = schedule(c, loads)
  const seconds = s.seconds + (steps * timing.ms) / 1000
  const next = { step, seen, seconds, round, w, m, v, bias }
  const row = {
    step,
    seen,
    seconds,
    loss,
    mtp,
    lambda,
    norm,
    lr,
    ms: timing.ms,
    total: loss + lambda * mtp,
  }
  return { next, row, loads, timing, steps, grad: grad[61], input: activations, one }
}
export type Frame = ReturnType<typeof simulate>
export type Row = Frame['row']
