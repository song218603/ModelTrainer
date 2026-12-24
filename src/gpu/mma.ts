import { grid, sliceWidth, type Config } from './kernel.ts'

// PTX ISA, floating-point mma.m16n8k16, figures 82, 84 and 86.
export function fragments(lane: number) {
  const group = lane >> 2,
    first = 2 * (lane % 4)
  return {
    a: Array.from({ length: 8 }, (_, i) => [
      group + (i & 2 ? 8 : 0),
      first + (i & 1) + (i >= 4 ? 8 : 0),
    ]),
    b: Array.from({ length: 4 }, (_, i) => [first + (i & 1) + (i >= 2 ? 8 : 0), group]),
    d: Array.from({ length: 4 }, (_, i) => [group + (i >= 2 ? 8 : 0), first + (i & 1)]),
  }
}
export const owner = (row: number, col: number) => 4 * (row % 8) + Math.floor(col / 2)
const mem = new DataView(new ArrayBuffer(4))
// Round finite FP32 samples to BF16, ties to even.
export function bits16(x: number) {
  mem.setFloat32(0, x)
  const bits = mem.getUint32(0)
  return (bits + 0x7fff + ((bits >>> 16) & 1)) >>> 16
}
export function unpack(bits: number) {
  mem.setUint32(0, bits << 16)
  return mem.getFloat32(0)
}
export const bf16 = (x: number) => unpack(bits16(x))
export type Patch = { row: number; col: number; k: number; a: number; b: number }
const sample = (r: number, c: number, seed: number) => {
  let x = Math.imul(r + 13, 0x45d9f3b) ^ Math.imul(c + 1, 0x27d4eb2d) ^ seed
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d)
  return ((x ^ (x >>> 15)) % 99) / 50
}
export type Slice = {
  a: Float32Array
  b: Float32Array
  before: Float32Array
  after: Float32Array
  regs: Uint32Array
}
const layout = Array.from({ length: 32 }, (_, lane) => fragments(lane))
export function warpMma(a: Float32Array, b: Float32Array, after: Float32Array) {
  for (const f of layout)
    for (const [r, j] of f.d) {
      const out = r * 8 + j
      for (let i = 0; i < 16; i++) after[out] += a[r * 16 + i] * b[i * 8 + j]
    }
}
// Store a checkpoint after each warp instruction. The next K slice consumes
// the previous accumulator, with zero-fill on edges of a partial thread block.
export function execute(c: Config, patch?: Patch) {
  const { row, col, depth, h, w } = grid(c)
  const { m, n } = c.job
  const top = row - (row % h),
    left = col - (col % w)
  const shared = Array.from({ length: c.buffers }, () => new Uint16Array((h + w) * 16))
  const steps: Slice[] = []
  let before = new Float32Array(128)
  for (let s = 0; s < depth; s++) {
    const a = new Float32Array(256),
      b = new Float32Array(128),
      after = before.slice()
    // TMA destination for the entire CTA, A row-major and B column-major.
    const smem = shared[s % c.buffers]
    const width = sliceWidth(c.job.k, s)
    if (width < 16) smem.fill(0)
    for (let i = 0; i < width; i++) {
      const k = s * 16 + i
      for (let r = 0; r < h && top + r < m; r++)
        smem[r * 16 + i] = bits16(
          patch?.row === top + r && patch.k === k ? patch.a : sample(top + r, k, 3),
        )
      for (let j = 0; j < w && left + j < n; j++)
        smem[(h + j) * 16 + i] = bits16(
          patch?.col === left + j && patch.k === k ? patch.b : sample(k, left + j, 17),
        )
    }
    // Each of the 32 lanes supplies four packed registers of A and two of B.
    const regs = new Uint32Array(32 * 6)
    for (const [lane, f] of layout.entries()) {
      for (let v = 0; v < 6; v++) {
        const [r, j] = v < 4 ? f.a[v * 2] : f.b[(v - 4) * 2]
        const addr = v < 4 ? (row - top + r) * 16 + j : (h + col - left + j) * 16 + r
        const idx = lane * 6 + v
        regs[idx] = smem[addr] | (smem[addr + 1] << 16)
        if (v < 4) {
          a[r * 16 + j] = unpack(regs[idx])
          a[r * 16 + j + 1] = unpack(regs[idx] >>> 16)
        } else {
          b[r * 8 + j] = unpack(regs[idx])
          b[(r + 1) * 8 + j] = unpack(regs[idx] >>> 16)
        }
      }
    }
    warpMma(a, b, after)
    steps.push({ a, b, before, after, regs })
    before = after
  }
  return steps
}
export function products(t: Slice, r: number, j: number) {
  let acc = t.before[r * 8 + j]
  return Array.from({ length: 16 }, (_, i) => {
    const a = t.a[16 * r + i],
      b = t.b[8 * i + j]
    acc = Math.fround(acc + a * b)
    return { a, b, acc }
  })
}
