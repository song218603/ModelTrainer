import { series } from '../../../deepseek/moe.ts'
import type { Cluster } from '../cluster.ts'
import { Pages } from '../batch/pages.ts'
import { candidates, forwardBlock, nextToken, type Cache, type Model } from '../engine.ts'

export type Tuning = { depth: number; quality: number; sample: number; seed: number }
type Dist = { t: string; prob: number }[]
const eos = 'EOS'
export const example = '128 × 8 等于多少？请按格式输出答案。'
export const probability = (d: Dist, t: string) => d.find((v) => v.t === t)?.prob ?? 0
function draw(d: Dist, u: number) {
  return (d.find((x) => (u -= x.prob) < 0) ?? d.at(-1)!).t
}
export function decide(p: Dist, q: Dist, token: string, sample: boolean, u: number, v: number) {
  const ratio = sample
    ? Math.min(1, probability(p, token) / probability(q, token))
    : Number(p[0].t === token)
  const ok = u < ratio
  const diff = p
    .map((x) => ({ t: x.t, prob: Math.max(0, x.prob - probability(q, x.t)) }))
    .filter((x) => x.prob > 0)
  const total = diff.reduce((s, x) => s + x.prob, 0)
  const residual = sample && !ok ? diff.map((x) => ({ ...x, prob: x.prob / total })) : []
  const emitted = ok ? token : sample ? draw(residual, v) : p[0].t
  return { ratio, u, ok, residual, emitted }
}
function distribution(m: Model, texts: string[], prefix: string, h: number) {
  // Empty branches are unreachable after the first reject. Treat them as terminal.
  if (!texts.some((t) => t.startsWith(prefix))) return [{ t: eos, prob: 1 }]
  return nextToken(texts, m.dist, prefix, h, 1, 0).choices
}
const norm = (x: number) => x / Math.sqrt(x * x + 0.01)
function propose(
  m: Model,
  texts: string[],
  prefix: string,
  h: number,
  prior: string,
  quality: number,
  noise: number,
  sample: boolean,
  u: number,
) {
  const embedding = Math.sin(prior.codePointAt(0)! * 1.7)
  const joint = 0.55 * norm(h) + 0.45 * norm(embedding)
  const state = Math.tanh(joint + m.weights[60] * Math.tanh(joint))
  const base = texts.some((t) => t.startsWith(prefix))
    ? distribution(m, texts, prefix, state)
    : [{ t: '2', prob: 1 }]
  const alt = base[0].t === '0' ? '9' : '0'
  // A controlled perturbation of the shared readout models draft/target disagreement.
  const mass = sample ? quality : noise < quality ? 0.97 : 0.03
  const q = base.map((x) => ({ ...x, prob: x.prob * mass }))
  const other = q.find((x) => x.t === alt)
  if (other) other.prob += 1 - mass
  else q.push({ t: alt, prob: 1 - mass })
  q.sort((a, b) => b.prob - a.prob)
  return { prior, h, embedding, state, q, token: sample ? draw(q, u) : q[0].t }
}
export type Proposal = ReturnType<typeof propose>
export type Round = {
  prefix: string
  pending: string
  draft: Proposal[]
  inputs: string[]
  targets: Dist[]
  checks: ReturnType<typeof decide>[]
  accepted: number
  extra: string
  out: string
  before: number
  peak: number
  keep: number
  blocks: number[]
  freed: number[]
  ended: boolean
}
export type Moment = {
  phase: 'prefill' | 'draft' | 'verify' | 'check' | 'commit'
  round: number
  count: number
}

export function trace(m: Model, c: Cluster, text: string, t: Tuning, inject = false) {
  let seed = t.seed
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const texts = candidates(text)
  const cache: Cache = series(61).map(() => [])
  const pages = new Pages(160, 8, 160)
  const prompt = Array.from(text)
  const pre = forwardBlock(m, c, cache, prompt, false)
  pages.grow(0, prompt.length)
  let h = pre.at(-1)!.h
  const first = nextToken(texts, m.dist, '', h, t.sample, random()).emitted
  let out = first
  const moments: Moment[] = [{ phase: 'prefill', round: 0, count: 0 }]
  const rounds: Round[] = []
  while (rounds.length < 16) {
    const round = rounds.length
    const before = cache[0].length
    const prefix = out,
      pending = out.at(-1)!
    let context = prefix,
      state = h,
      prior = pending
    const draft: Proposal[] = []
    for (let i = 0; i < t.depth; i++) {
      const noise = random()
      const y = propose(
        m,
        texts,
        context,
        state,
        prior,
        Math.max(0.05, t.quality - 0.07 * i),
        inject && round === 0 ? (i === 1 ? 1 : 0) : noise,
        !!t.sample,
        random(),
      )
      draft.push(y)
      moments.push({ phase: 'draft', round, count: i + 1 })
      if (y.token === eos) break
      context += y.token
      state = y.state
      prior = y.token
    }
    const inputs = [pending, ...draft.map((x) => x.token).filter((x) => x !== eos)]
    pages.begin()
    if (!pages.grow(0, before + inputs.length)) throw Error('Trace KV quota exceeded')
    const verified = forwardBlock(m, c, cache, inputs, true)
    const targets = verified.map((row, i) =>
      distribution(m, texts, prefix + inputs.slice(1, i + 1).join(''), row.h),
    )
    const peak = cache[0].length,
      blocks = pages.tables.get(0)!.slice()
    moments.push({ phase: 'verify', round, count: draft.length })
    const checks: Round['checks'] = []
    let accepted = 0,
      extra = '',
      ended = false
    for (const [i, y] of draft.entries()) {
      const check = decide(targets[i], y.q, y.token, !!t.sample, random(), random())
      checks.push(check)
      moments.push({ phase: 'check', round, count: i + 1 })
      if (!check.ok) {
        extra = check.emitted
        break
      }
      accepted++
      if (y.token === eos) {
        ended = true
        break
      }
      out += y.token
    }
    if (!ended) {
      if (!extra) extra = draw(targets[accepted], t.sample ? random() : 0)
      if (extra === eos) ended = true
      else out += extra
    }
    // The correction or bonus is pending: it has not been fed to the target yet.
    const keptInputs = Math.min(accepted + 1, inputs.length)
    const keep = before + keptInputs
    const freed = pages.truncate(0, keep)
    for (const layer of cache) layer.length = keep
    h = verified[keptInputs - 1].h
    rounds.push({
      prefix,
      pending,
      draft,
      inputs,
      targets,
      checks,
      accepted,
      extra,
      out,
      before,
      peak,
      keep,
      blocks,
      freed,
      ended,
    })
    moments.push({ phase: 'commit', round, count: draft.length })
    if (ended) break
  }
  return { text, first, out, rounds, moments }
}
export type Trace = ReturnType<typeof trace>
