import { bf16, unpack } from '../mma.ts'
import { load, scores, span, trace, type Input, type Shape, type Trace } from './model.ts'

export type Point = { i: number; j: number; h: number }
type Position = { top: number; left: number }
export type Saved = { out: Float32Array; lse: Float32Array }
const f = Math.fround
const zeros = (n: number) => new Float32Array(n)

export function checkpoint(c: Shape, x: Input, current?: Pick<Trace, 'top' | 'out' | 'lse'>): Saved {
  const out = zeros(c.n * c.d),
    lse = zeros(c.n)
  for (let top = 0; top < c.n; top += c.br) {
    const t = top === current?.top ? current : trace(c, top, x, false)
    out.set(t.out, top * c.d)
    lse.set(t.lse, top)
  }
  return { out, lse }
}

export function upstream(c: Shape, source: number | null) {
  const g = zeros(c.n * c.d)
  if (source !== null) g[source] = 1
  else
    for (let i = 0; i < g.length; i++)
      g[i] = bf16(0.6 * Math.sin(i * 1.73 + 1) + 0.4 * Math.cos(i * 0.13))
  return g
}

export function schedule(c: Shape) {
  const order: Position[] = []
  for (let left = 0; left < c.n; left += c.bc)
    for (let top = 0; top < c.n; top += c.br) if (left < span(c, top)) order.push({ top, left })
  return order
}

export function work(c: Shape) {
  const { n, br, bc, d } = c
  let tiles = 0
  for (let i = 0; i < n; i += br) tiles += Math.ceil(span(c, i) / bc)
  const pairs = c.causal ? (n * (n + 1)) / 2 : n * n
  const padded = tiles * br * bc
  const extra = 2 * d * padded
  return {
    tiles,
    pairs,
    padded,
    extra,
    base: 4 * extra,
    back: 5 * extra,
    training: 7 * extra,
    savedP: 4 * n * n,
    savedLse: 4 * n,
  }
}

function block(
  c: Shape,
  top: number,
  left: number,
  q: Float32Array,
  k: Float32Array,
  v: Float32Array,
  g: Float32Array,
  lse: Float32Array,
  correction: Float32Array,
) {
  const { br, bc, d, n } = c
  const s = scores(c, q, k, top, left)
  const p = zeros(s.length),
    dp = zeros(s.length),
    ds = zeros(s.length)
  const dq = zeros(br * d),
    dk = zeros(bc * d),
    dv = zeros(bc * d)
  for (let r = 0; r < br && top + r < n; r++)
    for (let j = 0; j < bc && left + j < n; j++) {
      const index = r * bc + j,
        a = r * d,
        b = j * d,
        go = (top + r) * d
      if (s[index] !== -Infinity) p[index] = Math.exp(s[index] - lse[top + r])
      for (let h = 0; h < d; h++) {
        dv[b + h] += p[index] * g[go + h]
        dp[index] += g[go + h] * v[b + h]
      }
      ds[index] = p[index] === 0 ? 0 : p[index] * (dp[index] - correction[top + r])
      const scaled = ds[index] / Math.sqrt(d)
      for (let h = 0; h < d; h++) {
        dq[a + h] += scaled * k[b + h]
        dk[b + h] += scaled * q[a + h]
      }
    }
  return { s, p, dp, ds, dq, dk, dv }
}
type Delta = ReturnType<typeof block>
export type Gradient = 'dq' | 'dk' | 'dv'
function add(target: Float32Array, src: Float32Array, start: number) {
  for (let i = 0; i < src.length && i + start < target.length; i++) target[i + start] += src[i]
}

// Only the selected tile and scalar histories survive the traversal.
export function backward(c: Shape, x: Input, saved: Saved, g: Float32Array, point: Point) {
  const { n, d, br, bc } = c,
    { i, j, h } = point
  const correction = zeros(n),
    dq = zeros(n * d),
    dk = zeros(n * d),
    dv = zeros(n * d)
  for (let row = 0; row < n; row++)
    for (let z = row * d; z < (row + 1) * d; z++) correction[row] += g[z] * saved.out[z]
  const order = schedule(c)
  const history: { dq?: number; dk?: number; dv?: number; mass?: number }[] = []
  let active: Delta | undefined,
    index = -1
  let k = zeros(0),
    v = zeros(0),
    localK = zeros(0),
    localV = zeros(0)
  for (const [b, { top, left }] of order.entries()) {
    if (order[b - 1]?.left !== left) {
      k = load(x.k, left, bc, d)
      v = load(x.v, left, bc, d)
      localK = zeros(bc * d)
      localV = zeros(bc * d)
    }
    const q = load(x.q, top, br, d)
    const tile = block(c, top, left, q, k, v, g, saved.lse, correction)
    const row = i >= top && i < top + br,
      col = j >= left && j < left + bc
    if (row && col) {
      active = tile
      index = b
    }
    history.push({
      mass: row
        ? tile.p.subarray((i - top) * bc, (i - top + 1) * bc).reduce((a, v) => a + v, 0)
        : undefined,
      dq: row ? tile.dq[(i - top) * d + h] : undefined,
      dk: col ? tile.dk[(j - left) * d + h] : undefined,
      dv: col ? tile.dv[(j - left) * d + h] : undefined,
    })
    add(dq, tile.dq, top * d)
    add(localK, tile.dk, 0)
    add(localV, tile.dv, 0)
    if (order[b + 1]?.left !== left) {
      const count = Math.min(n - left, bc) * d
      dk.set(localK.subarray(0, count), left * d)
      dv.set(localV.subarray(0, count), left * d)
    }
  }
  if (!active) throw Error('Cannot inspect a fully skipped tile')
  return { order, history, index, active, correction, dq, dk, dv }
}
export type Run = ReturnType<typeof backward>

export function contributions(run: Run, kind: Gradient) {
  let sum = 0
  return run.history.flatMap((entry, b) => {
    const value = entry[kind]
    if (value === undefined) return []
    const before = sum
    sum = f(sum + value)
    return [{ b, before, value, after: sum }]
  })
}

// Independent scalar central differences for L = sum(O * dO), evaluated before output rounding.
// Compute one dense row at a time, without the saved normalizer or the analytical gradient.
export function numerical(c: Shape, x: Input, g: Float32Array, point: Point) {
  const { n, d, causal } = c,
    { i, j, h } = point
  const q = Float64Array.from(x.q, unpack),
    k = Float64Array.from(x.k, unpack),
    v = Float64Array.from(x.v, unpack)
  const logits = new Float64Array(n),
    values = new Float64Array(n)
  const result = { dq: 0, dk: 0, dv: 0 },
    epsilon = 0.0001
  for (let r = 0; r < n; r++) {
    const end = causal ? r + 1 : n
    if (j >= end && r !== i) continue
    for (let col = 0; col < end; col++) {
      let s = 0,
        value = 0
      for (let z = 0; z < d; z++) {
        s += q[r * d + z] * k[col * d + z]
        value += g[r * d + z] * v[col * d + z]
      }
      logits[col] = s / Math.sqrt(d)
      values[col] = value
    }
    function loss(kind: Gradient, delta: number) {
      let max = -Infinity
      const row = new Float64Array(end)
      for (let col = 0; col < end; col++) {
        const slope = kind === 'dq' ? k[col * d + h] : kind === 'dk' && col === j ? q[r * d + h] : 0
        row[col] = logits[col] + (delta * slope) / Math.sqrt(d)
        max = Math.max(max, row[col])
      }
      let total = 0,
        mass = 0
      for (let col = 0; col < end; col++) {
        const w = Math.exp(row[col] - max)
        total += w * (values[col] + (kind === 'dv' && col === j ? delta * g[r * d + h] : 0))
        mass += w
      }
      return total / mass
    }
    const diff = (kind: Gradient) => (loss(kind, epsilon) - loss(kind, -epsilon)) / (2 * epsilon)
    if (r === i) result.dq = diff('dq')
    if (j < end) {
      result.dk += diff('dk')
      result.dv += diff('dv')
    }
  }
  return result
}
