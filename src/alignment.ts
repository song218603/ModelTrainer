// A tiny two-position decoder: one logit for a prefix, one for the answer.
// It has no Qwen weights. Fixed data, deterministic on-policy rollouts.
export const modes = ['预训练', 'SFT', 'DPO', 'RLHF'] as const
export type Mode = (typeof modes)[number]
export type Policy = { prefix: number; w: number }
export type Params = { lr: number; preferA: boolean; beta: number; kl: number }
export const defaults: Params = { lr: 0.5, preferA: true, beta: 0.5, kl: 0.15 }
export const sigmoid = (x: number) => 1 / (1 + Math.exp(-x))
const softplus = (x: number) => Math.max(x, 0) + Math.log1p(Math.exp(-Math.abs(x)))
const ce = (x: number, target: number) => softplus(x) - target * x
const clip = (x: number) => Math.max(0.8, Math.min(1.2, x))
export function rewardModel(a: boolean) {
  // Pairwise logistic regression with a fixed preference; scores +/- margin/2.
  let margin = 0
  for (let i = 0; i < 24; i++) margin += 0.25 * (Number(a) - sigmoid(margin))
  return margin
}
export function initialState(start: Policy = { prefix: 0, w: 0 }) {
  return { ...start, ref: start.w, value: 0, seed: 1234, n: 0 }
}
export type State = ReturnType<typeof initialState>
export function train(mode: Mode, old: State, h: Params) {
  const { w, prefix, ref } = old
  const p = sigmoid(w),
    q = sigmoid(prefix),
    dir = h.preferA ? 1 : -1
  const next = { ...old, n: old.n + 1 }
  let grad = 0,
    contextGrad = 0,
    loss = 0,
    reward = 0,
    count = 0,
    clipped = 0,
    valueLoss = 0
  const margin = rewardModel(h.preferA)
  const delta = dir * (w - ref)
  if (mode === '预训练') {
    // Eight examples. Six have the target prefix and five end in A.
    loss = (ce(prefix, 0.75) + ce(w, 0.625)) / 2
    grad = (p - 0.625) / 2
    contextGrad = (q - 0.75) / 2
  } else if (mode === 'SFT') {
    // Mask prefix labels, supervise only the demonstration response.
    loss = ce(w, 1)
    grad = p - 1
  } else if (mode === 'DPO') {
    loss = softplus(-h.beta * delta)
    grad = -h.beta * dir * sigmoid(-h.beta * delta)
  } else {
    // One action per completion. The sampled KL is fixed in the reward,
    // using the rollout policy, not the inner PPO iteration.
    const batch = 32
    const samples = Array.from({ length: batch }, () => {
      next.seed = (Math.imul(next.seed, 1664525) + 1013904223) >>> 0
      const a = Number(next.seed / 2 ** 32 < p)
      count += a
      const score = (a - 0.5) * margin
      reward += score / batch
      const logRatio = ce(ref, a) - ce(w, a)
      const ret = score - h.kl * logRatio
      const adv = ret - old.value
      valueLoss += adv ** 2 / (2 * batch)
      next.value += (0.25 * adv) / batch
      return { a, adv }
    })
    for (let epoch = 0; epoch < 4; epoch++) {
      const prob = sigmoid(next.w)
      loss = 0
      grad = 0
      clipped = 0
      for (const { a, adv } of samples) {
        const ratio = Math.exp(ce(w, a) - ce(next.w, a))
        const raw = ratio * adv,
          bound = clip(ratio) * adv
        loss -= Math.min(raw, bound) / batch
        if (raw > bound) clipped++
        else grad -= (raw * (a - prob)) / batch
      }
      next.w -= h.lr * grad
    }
  }
  if (mode !== 'RLHF') next.w -= h.lr * grad
  next.prefix -= h.lr * contextGrad
  const kl = ce(ref, p) - ce(w, p)
  const row = {
    n: next.n,
    loss,
    grad,
    contextGrad,
    p,
    q,
    w,
    ref,
    after: next.w,
    afterP: sigmoid(next.w),
    kl,
    reward,
    margin,
    count,
    clipped,
    valueLoss,
    delta,
    value: old.value,
    lr: h.lr,
  }
  return { next, row }
}
export type Observation = ReturnType<typeof train>['row']
