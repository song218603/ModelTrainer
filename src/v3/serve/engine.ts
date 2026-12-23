import { route, series } from '../../deepseek/moe.ts'
import type { Session } from './batch/missions.ts'
import type { Chat } from './chat/missions.ts'
import type { Session as ExpertSession } from './experts/settings.ts'
import type { Session as PDSession } from './pd/settings.ts'
import type { Experiment } from './spec/settings.ts'
import type { State, Parameters } from '../engine.ts'
import { features, frequency, policy } from '../post/model.ts'
import { exchange, kvBytes, linkTime, options, pool, ready, reference, type Cluster } from './cluster.ts'

export const defaultPrompt = '8 台机器，每台 8 张卡，请按格式输出总卡数。'
export const requestOptions = { limit: [3, 8, 16], temp: [0, 1, 2] }
export type Request = { text: string; limit: number; temp: number; seed: number }
export type Service = {
  cluster: Cluster
  online: boolean
  request?: Request
  cursor: number
  batch?: Session
  chat?: Chat
  spec?: Experiment
  pd?: PDSession
  experts?: ExpertSession
}
export const createService = (): Service => ({ cluster: reference(), online: false, cursor: 0 })
export function factors(text: string) {
  const match = text.match(
    /(?:^|[^\d.-])([1-9]\d{0,2})\s*(?:[×xX*]|乘以|台[^\d-]{0,15})\s*([1-9]\d{0,2})(?!\d|\.\d)/u,
  )
  return match ? [Number(match[1]), Number(match[2])] : null
}
export function validService(s: Service) {
  const r = s.request
  return (
    !!s.cluster &&
    Object.entries(options).every(([k, v]) => v.includes(s.cluster[k as keyof Cluster])) &&
    typeof s.online === 'boolean' &&
    (!s.online || ready(s.cluster)) &&
    Number.isInteger(s.cursor) &&
    s.cursor >= 0 &&
    (!r
      ? s.cursor === 0
      : s.online &&
        typeof r.text === 'string' &&
        r.text.length <= 96 &&
        !!factors(r.text) &&
        Number.isSafeInteger(r.seed) &&
        requestOptions.limit.includes(r.limit) &&
        requestOptions.temp.includes(r.temp) &&
        s.cursor <= r.limit + 3)
  )
}
export function loadModel(base: State, net: Parameters, scale: number) {
  return {
    weights: net.w,
    dist: policy(features(base), net),
    scale,
    bias: base.bias.map((layer) => layer.map((b) => b * 0.001)),
  }
}
export type Model = ReturnType<typeof loadModel>
type Cell = { latent: number; angle: number }
export type Cache = Cell[][]
const softmax = (x: number[]) => {
  const hi = Math.max(...x),
    exp = x.map((z) => Math.exp(z - hi)),
    total = exp.reduce((a, b) => a + b, 0)
  return exp.map((p) => p / total)
}
// One latent and one rotary pair stand in for each MLA cache entry.
function attend(cache: Cell[], hidden: number, angle: number) {
  const latent = Math.tanh(hidden)
  cache.push({ latent, angle })
  const weights = softmax(cache.map((k) => latent * k.latent + Math.cos(angle - k.angle)))
  const value = cache.reduce((sum, k, i) => sum + k.latent * weights[i], 0)
  return { latent, weights, value }
}
// All columns of the block cross one layer before the next layer starts.
// Ordered writes at each layer implement a triangular mask on the new positions.
export function forwardBlock(m: Model, c: Cluster, cache: Cache, input: string[], decode: boolean) {
  const p = pool(c, decode)
  const rows = input.map((token, i) => {
    const pos = cache[0].length + i,
      id = token.codePointAt(0)!
    const source = (decode && c.split ? p.ep - c.tp : 0) + (pos % c.tp)
    return { token, id, pos, source, h: Math.sin(id * 1.7) + 0.1 * Math.cos(pos), ib: 0, nv: 0 }
  })
  const layers = series(61).map((l) =>
    rows.map((row) => {
      const { pos, id, source } = row
      let h = row.h
      const att = attend(cache[l], h, pos * frequency(8 + (l % 24), m.scale))
      h += 0.04 * att.value
      if (l < 3) {
        row.h = h + m.weights[l] * Math.tanh(h)
        return { att }
      }
      const key = (Math.imul(id, 997) + pos * 131 + Math.round(h * 1000)) >>> 0
      const r = route(key, m.bias[l - 3], 4, l)
      const net = exchange(p, source, r.picks, r.shared, pos)
      row.ib += net.ib
      row.nv += net.nv
      row.h = h + m.weights[l] * r.output
      return { att, net, combined: r.output }
    }),
  )
  return rows.map((row, i) => ({ ...row, layers: layers.map((layer) => layer[i]) }))
}
export type Token = ReturnType<typeof forwardBlock>[number]
// Marginalize the four checkpoint answers over the already emitted prefix.
export function nextToken(
  texts: string[],
  dist: number[],
  prefix: string,
  hidden: number,
  temp: number,
  draw: number,
) {
  const mass = new Map<string, number>()
  texts.forEach((s, i) => {
    if (!s.startsWith(prefix)) return
    const t = s[prefix.length] ?? 'EOS'
    mass.set(t, (mass.get(t) ?? 0) + dist[i])
  })
  const tokens = [...mass.keys()]
  const logits = tokens.map(
    (t) =>
      Math.log(Math.max(1e-12, mass.get(t)!)) + 0.1 * Math.tanh(hidden) * Math.cos(t.codePointAt(0)!),
  )
  const probs = softmax(logits.map((v) => v / (temp || 1)))
  const choices = tokens.map((t, i) => ({ t, prob: probs[i] })).sort((a, b) => b.prob - a.prob)
  let sample = temp ? draw : 0
  const emitted = (choices.find((a) => (sample -= a.prob) < 0) ?? choices.at(-1)!).t
  return { choices, emitted }
}
type Phase = 'input' | 'prefill' | 'transfer' | 'decode' | 'release'
export type Frame = {
  phase: Phase
  from: number
  size: number
  out: string
  ms: number
  elapsed: number
  ib: number
  nv: number
  sample?: ReturnType<typeof nextToken>
  stop?: 'EOS' | 'length'
}
export function candidates(text: string) {
  const pair = factors(text)
  if (!pair || text.length > 96) throw Error('Invalid request')
  const [a, b] = pair,
    correct = String(a * b),
    other = String(b === 1 ? a + 1 : a)
  return ['答案：' + correct, correct, '答案：' + other, other]
}
export function simulate(m: Model, c: Cluster, r: Request) {
  if (!ready(c)) throw Error('Invalid deployment')
  const texts = candidates(r.text)
  const prompt = Array.from(r.text),
    cache: Cache = series(61).map(() => [])
  const frames: Frame[] = [],
    rows: Token[] = []
  let out = '',
    seed = r.seed,
    elapsed = 0
  const push = (phase: Phase, ms: number, from = rows.length, ib = 0, nv = 0) => {
    elapsed += ms
    const f: Frame = { phase, from, size: rows.length, out, ms, elapsed, ib, nv }
    frames.push(f)
    return f
  }
  push('input', 0)
  for (let step = 0; step < r.limit; step++) {
    const decode = step > 0,
      from = rows.length
    const input = decode ? [out.at(-1)!] : prompt
    const p = pool(c, decode)
    let ib = 0,
      nv = 0
    for (const row of forwardBlock(m, c, cache, input, decode)) {
      rows.push(row)
      ib += row.ib
      nv += row.nv
    }
    const hidden = rows.at(-1)!.h
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    const sample = nextToken(texts, m.dist, out, hidden, r.temp, seed / 4294967296)
    if (sample.emitted !== 'EOS') out += sample.emitted
    // A roofline estimate, single request. No queueing or microbatch overlap.
    const math = (2 * 37e9 * input.length) / (420e9 * c.tp)
    const read = (Math.min(p.weights, 37 * c.bytes) * 1e9 + rows.length * kvBytes) / 2.5e9
    const ms = Math.max(math, read) + linkTime(c, ib, nv) + 0.002 * 61 * Math.log2(c.tp)
    const f = push(decode ? 'decode' : 'prefill', ms, from, ib, nv)
    f.sample = sample
    if (sample.emitted === 'EOS' || step + 1 === r.limit) {
      f.stop = sample.emitted === 'EOS' ? 'EOS' : 'length'
      break
    }
    if (!decode && c.split) push('transfer', 0.008 + (rows.length * kvBytes) / (c.ib * 1e6))
  }
  push('release', 0)
  return { prompt, rows, frames }
}
export type Trace = ReturnType<typeof simulate>
