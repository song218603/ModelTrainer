// One scalar logit for a two-token vocabulary. Each of the eight replicas
// observes four examples, so the local mean gradients have equal weight.
export const counts = [4, 3, 2, 4, 3, 2, 3, 3]
export function miniStep(weight: number, lr: number) {
  const probability = 1 / (1 + Math.exp(-weight))
  const local = counts.map((n) => probability - n / 4)
  const gradient = local.reduce((a, b) => a + b, 0) / local.length
  const loss = (w: number) => Math.log1p(Math.exp(w)) - (w * counts.reduce((a, b) => a + b, 0)) / 32
  const updated = weight - lr * gradient
  return { probability, local, gradient, updated, before: loss(weight), after: loss(updated) }
}
