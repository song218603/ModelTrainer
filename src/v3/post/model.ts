import { route, series } from '../../deepseek/moe.ts'
import { type State, type Parameters, adam } from '../engine.ts'

// Compact linear readouts over the original 61 residual scales and binary head.
// Use fixed probe tokens so that checkpoint comparisons share the same inputs.
export function features(base: State) {
  return series(3).map((task) =>
    base.w.map((_, l) => {
      if (l === 61) return 32
      const signal =
        l < 3
          ? 0
          : route(
              task * 7,
              base.bias[l - 3].map((x) => x * 0.001),
              4,
              l,
            ).output
      const sign = (l >> (task + 1)) % 2 ? -1 : 1
      return sign * (task === 0 ? 6 : 11) * (1 + 0.18 * Math.tanh(signal))
    }),
  )
}
export type Features = ReturnType<typeof features>
export const dot = (x: number[], w: number[]) => x.reduce((sum, v, i) => sum + v * w[i], 0)
export const sigmoid = (z: number) => 1 / (1 + Math.exp(-z))

// Linear frequency ramp for the 32 rotary pairs, original window 4K.
const band = (rotations: number) => (32 * Math.log(4096 / (2 * Math.PI * rotations))) / Math.log(10000)
export function frequency(i: number, scale: number) {
  const lo = Math.floor(band(32)),
    hi = Math.ceil(band(1))
  const mix = Math.max(0, Math.min(1, (i - lo) / (hi - lo)))
  return 10000 ** (-i / 32) * (1 - mix + mix / scale)
}
export function retrieval(x: Features, p: Parameters, distance: number, scale: number) {
  const depth = Math.log2(Math.max(1, distance / 4096))
  // This distance penalty is a teaching assumption, not a measured NIAH score.
  const shift = Math.abs(
    Math.cos(distance * frequency(24, scale)) - Math.cos(distance * frequency(24, 40)),
  )
  return sigmoid(1.5 + dot(x[0], p.w) - 1.12 * depth - shift * 0.6)
}
export const answers = ['答案：64', '64', '答案：8', '8']
export const correct = [1, 1, 0, 0],
  formatted = [1, 0, 1, 0]
export function policy(x: Features, p: Parameters) {
  const format = sigmoid(dot(x[1], p.w) - 1.6),
    ok = sigmoid(dot(x[2], p.w) - 0.8)
  return [format * ok, (1 - format) * ok, format * (1 - ok), (1 - format) * (1 - ok)]
}

export function supervised(
  p: Parameters,
  x: Features,
  stage: number,
  step: number,
  mix: number,
  scale: number,
) {
  if (stage < 2) {
    const length = stage === 0 ? 32768 : 131072
    const distances = [0.15, 0.45, 0.75, 0.95]
    const probs = distances.map((a) => retrieval(x, p, length * a, scale))
    const loss = -probs.reduce((s, v) => s + Math.log(v), 0) / probs.length
    const gradient = probs.reduce((s, v) => s + v - 1, 0) / probs.length
    const lr = 7.3e-6
    return {
      net: adam(
        p,
        x[0].map((v) => gradient * v),
        lr,
      ),
      loss,
      lr,
    }
  }
  // Two kinds of response-only labels. The training mix controls their relative counts.
  const probs = policy(x, p)
  const fmt = probs[0] + probs[2],
    ok = probs[0] + probs[1]
  const loss = -(1 - mix) * Math.log(fmt) - mix * Math.log(ok)
  const grad = x[1].map((v, i) => (1 - mix) * (fmt - 1) * v + mix * (ok - 1) * x[2][i])
  const lr = 3e-6 + 2e-6 * Math.cos((Math.PI * step) / 1999)
  return { net: adam(p, grad, lr), loss, lr }
}

function draw(p: number[], round: number, count: number) {
  let seed = Math.imul(round + 5, 0x9e3779b1) >>> 0
  return series(count).map(() => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    let u = seed / 4294967296
    for (let i = 0; i < p.length; i++) {
      u -= p[i]
      if (u < 0) return i
    }
    return p.length - 1
  })
}
export const divergence = (pi: number[], ref: number[]) =>
  pi.reduce((s, q, i) => s + q * Math.log(q / ref[i]), 0)

// One whole answer is one categorical action. Exact KL over four candidates.
// Reuse each rollout for four updates, keeping the sampling policy frozen.
export function grpo(
  p: Parameters,
  x: Features,
  ref: number[],
  round: number,
  count: number,
  beta: number,
  style: number,
) {
  const old = policy(x, p),
    ids = draw(old, round, count)
  const rewards = ids.map((i) => (1 - style) * correct[i] + style * formatted[i])
  const mean = rewards.reduce((a, b) => a + b, 0) / count
  const std = Math.sqrt(rewards.reduce((s, v) => s + (v - mean) ** 2, 0) / count)
  const advantages = rewards.map((v) => (std > 1e-9 ? (v - mean) / std : 0))
  let net = p,
    clipped = 0
  const lr = 3e-4
  for (let pass = 0; pass < 4; pass++) {
    const pi = policy(x, net)
    const grad = pi.map((v, i) => beta * (Math.log(v / ref[i]) + 1))
    clipped = 0
    ids.forEach((id, i) => {
      const ratio = pi[id] / old[id],
        a = advantages[i]
      if ((ratio > 1.2 && a > 0) || (ratio < 0.8 && a < 0)) clipped++
      else grad[id] -= a / (old[id] * count)
    })
    const avg = dot(pi, grad)
    const derivative = (labels: number[]) =>
      pi.reduce((s, q, i) => s + q * (grad[i] - avg) * labels[i], 0)
    const df = derivative(formatted),
      dc = derivative(correct)
    net = adam(
      net,
      x[1].map((v, i) => v * df + x[2][i] * dc),
      lr,
      0,
    )
  }
  const pi = policy(x, net)
  return { net, lr, mean, std, ids, rewards, advantages, old, clipped, kl: divergence(pi, ref) }
}
