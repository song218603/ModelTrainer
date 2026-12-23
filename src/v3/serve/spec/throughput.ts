import type { Pages } from '../batch/pages.ts'
import type { Task } from '../batch/scheduler.ts'

export type Strategy = { depth: number; quality: number; seed: number }
function uniform(id: number, pos: number, seed: number) {
  let x = Math.imul(id + 3, 0x9e3779b1) ^ Math.imul(pos + 1, 0x85ebca6b) ^ seed
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d)
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b)
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296
}
// Length-only traffic uses a deterministic proposal match model. Outputs and arrival
// times stay identical across policies; the full p/q check runs in the single-trace view.
export class Verification {
  policy: Strategy
  proposed = 0
  accepted = 0
  rejected = 0
  calls = 0
  rolled = 0
  freed = 0
  throttled = 0
  positions = 0
  maxDepth = 0
  issued = new Map<number, { keep: number; count: number }>()
  constructor(policy: Strategy) {
    this.policy = policy
  }
  begin() {
    this.positions = 0
    this.maxDepth = 0
    this.issued.clear()
  }
  reserve(pages: Pages, r: Task, room: number) {
    const base = r.prompt + r.sent
    const want = Math.min(this.policy.depth, r.length - r.sent - 1)
    let k = Math.min(want, room - 1)
    while (k >= 0 && !pages.grow(r.id, base + k)) k--
    if (k < 0) return false
    if (k < want) this.throttled++
    let ok = 0
    while (ok < k && uniform(r.id, r.sent + ok, this.policy.seed) < this.policy.quality - 0.07 * ok) ok++
    this.issued.set(r.id, { keep: base + ok, count: ok + 1 })
    this.positions += k + 1
    this.maxDepth = Math.max(this.maxDepth, k)
    this.proposed += k
    this.accepted += ok
    this.rejected += Number(ok < k)
    this.rolled += k - ok
    return true
  }
  commit(pages: Pages) {
    if (this.issued.size) this.calls++
    for (const [id, { keep }] of this.issued) this.freed += pages.truncate(id, keep).length
  }
  // Per-depth serial draft cost and incremental verification work per position.
  extraCost(overhead: number, ib: number) {
    return (
      this.maxDepth * overhead * 0.13 + (this.positions - this.issued.size) * (0.085 + (0.04 * 50) / ib)
    )
  }
}
