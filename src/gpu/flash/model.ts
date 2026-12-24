import { bits16, unpack, warpMma } from '../mma.ts'

export type Shape = { n: number; d: number; br: number; bc: number; causal: boolean }
export const preset = (): Shape => ({ n: 48, d: 32, br: 16, bc: 16, causal: true })
export const anchor = (n: number) => ({ query: Math.min(42, n - 1), key: Math.min(21, n - 1) })
const f = Math.fround
const ceil = Math.ceil

// Causal CTAs still load a full diagonal tile, then mask individual scores.
export function span(c: Shape, start: number) {
  const end = Math.min(c.n, start + c.br)
  return c.causal ? Math.min(c.n, ceil(end / c.bc) * c.bc) : c.n
}
export function cost(c: Shape) {
  const { n, d, br, bc } = c
  const rows = ceil(n / br),
    matrix = 2 * n * d,
    square = 4 * n * n
  let loaded = 0
  for (let i = 0; i < n; i += br) loaded += span(c, i)
  const totals = (kv: number, workspace: number, extra: number) => ({
    memory: matrix * 4 + workspace,
    traffic: matrix * 2 + kv + extra,
    kv,
    workspace,
    extra,
  })
  return {
    matrix,
    rows,
    loaded,
    shared: (br + 2 * bc) * d * 2,
    plain: totals(2 * matrix * rows, 2 * square, 4 * square),
    flash: totals(4 * loaded * d, 4 * n, 4 * n),
  }
}

export function inputs(c: Shape, strong: boolean) {
  let seed = 2851
  function table() {
    return Uint16Array.from({ length: c.n * c.d }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return bits16((seed / 2147483648 - 1) * 1.55)
    })
  }
  const q = table(),
    k = table(),
    v = table()
  const a = anchor(c.n)
  if (strong) k.set(q.subarray(a.query * c.d, (a.query + 1) * c.d), a.key * c.d)
  return { q, k, v }
}
export type Input = ReturnType<typeof inputs>
export function load(x: Uint16Array, start: number, rows: number, d: number) {
  const shared = new Uint16Array(rows * d)
  shared.set(x.subarray(start * d, (start + rows) * d))
  return Float32Array.from(shared, unpack)
}

// Split the score tile into m16n8k16 operations. Every warp owns 128 accumulators.
export function scores(c: Shape, q: Float32Array, k: Float32Array, top: number, left: number) {
  const { br, bc, d, n, causal } = c
  const s = new Float32Array(br * bc).fill(-Infinity)
  const a = new Float32Array(256),
    b = new Float32Array(128),
    acc = new Float32Array(128)
  for (let r = 0; r < br; r += 16)
    for (let j = 0; j < bc; j += 8) {
      acc.fill(0)
      for (let h = 0; h < d; h += 16) {
        for (let i = 0; i < 16; i++) {
          const addr = (r + i) * d + h
          a.set(q.subarray(addr, addr + 16), i * 16)
          for (let t = 0; t < 8; t++) b[i * 8 + t] = k[(j + t) * d + h + i]
        }
        warpMma(a, b, acc)
      }
      for (let i = 0; i < 128; i++) {
        const y = r + (i >> 3),
          x = j + (i % 8)
        if (top + y < n && left + x < n && (!causal || left + x <= top + y))
          s[y * bc + x] = f(acc[i] / Math.sqrt(d))
      }
    }
  return s
}

export function dot(q: Float32Array, k: Float32Array, row: number, col: number, d: number) {
  let sum = 0
  return Array.from({ length: d }, (_, i) => {
    const a = q[row * d + i],
      b = k[col * d + i]
    sum = f(sum + a * b)
    return { a, b, sum }
  })
}
function empty(c: Shape) {
  return {
    m: new Float32Array(c.br).fill(-Infinity),
    l: new Float32Array(c.br),
    z: new Float32Array(c.br * c.d),
  }
}
function update(c: Shape, s: Float32Array, v: Float32Array, prev: ReturnType<typeof empty>) {
  const { br, bc, d } = c
  const next = empty(c),
    weights = new Float32Array(br * bc),
    block = new Float32Array(br).fill(-Infinity)
  const alpha = new Float32Array(br),
    mass = new Float32Array(br),
    pv = new Float32Array(br * d)
  for (let r = 0; r < br; r++) {
    for (let j = 0; j < bc; j++) block[r] = Math.max(block[r], s[r * bc + j])
    const max = (next.m[r] = Math.max(prev.m[r], block[r]))
    alpha[r] = prev.m[r] === -Infinity ? 0 : Math.exp(prev.m[r] - max)
    for (let j = 0; j < bc; j++) {
      const i = r * bc + j
      if (s[i] === -Infinity) continue
      weights[i] = Math.exp(s[i] - max)
      mass[r] += weights[i]
      for (let h = 0; h < d; h++) pv[r * d + h] += weights[i] * v[j * d + h]
    }
    next.l[r] = alpha[r] * prev.l[r] + mass[r]
    for (let h = r * d; h < (r + 1) * d; h++) next.z[h] = alpha[r] * prev.z[h] + pv[h]
  }
  return { prev, next, weights, block, alpha, mass, pv }
}
export function trace(c: Shape, top: number, x: Input, record = true) {
  const { d, br, bc, n } = c
  const q = load(x.q, top, br, d)
  const frames = []
  let prev = empty(c)
  for (let left = 0; left < span(c, top); left += bc) {
    const k = load(x.k, left, bc, d),
      v = load(x.v, left, bc, d)
    const s = scores(c, q, k, top, left)
    const u = update(c, s, v, prev)
    if (record) frames.push({ left, k, v, s, ...u })
    prev = u.next
  }
  const rows = Math.min(br, n - top)
  const out = Float32Array.from(prev.z.subarray(0, rows * d), (z, i) => z / prev.l[Math.floor(i / d)])
  const lse = Float32Array.from(prev.l.subarray(0, rows), (l, r) => prev.m[r] + Math.log(l))
  return { top, q, frames, out, lse }
}
export type Trace = ReturnType<typeof trace>

// Independent two-pass reference with no running maximum or tile state.
export function standard(c: Shape, x: Input, row: number) {
  const { n, d, causal } = c
  const s = new Float32Array(n).fill(-Infinity)
  for (let j = 0; j < (causal ? row + 1 : n); j++) {
    let total = 0
    for (let h = 0; h < d; h++) total = f(total + unpack(x.q[row * d + h]) * unpack(x.k[j * d + h]))
    s[j] = total / Math.sqrt(d)
  }
  const max = Math.max(...s)
  const p = Float32Array.from(s, (t) => Math.exp(t - max))
  const sum = p.reduce((a, b) => a + b, 0)
  const out = new Float32Array(d)
  for (let j = 0; j < n; j++) {
    p[j] /= sum
    for (let h = 0; h < d; h++) out[h] += p[j] * unpack(x.v[j * d + h])
  }
  return { s, p, out }
}
export const finish = (t: Trace) => t.frames.length * 5 + 1
export function cursor(t: Trace, step: number) {
  const last = finish(t)
  return {
    tile: step === 0 ? 0 : Math.min(t.frames.length - 1, Math.floor((step - 1) / 5)),
    phase: step === 0 ? 0 : step === last ? 6 : ((step - 1) % 5) + 1,
  }
}
