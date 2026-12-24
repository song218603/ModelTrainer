// A CTA owns one output tile. Four warps cycle through its 16x8 subtiles.
// Use an explicit, reproducible block assignment instead of guessing CUDA's physical scheduler.
export const smCount = 132
export const shapes = [
  [16, 32],
  [32, 16],
  [64, 32],
  [128, 64],
]
export const jobs = [
  { name: '入门 · 两次累加', m: 128, n: 512, k: 32 },
  { name: '单 token · 专家升维', m: 1, n: 2048, k: 7168 },
  { name: '批量 · 专家升维', m: 512, n: 2048, k: 7168 },
  { name: 'Qwen3 · Q 投影', m: 2048, n: 4096, k: 4096 },
  { name: '窄批次 · 16 token', m: 16, n: 1024, k: 128 },
]
export type Job = (typeof jobs)[number]
export type Config = {
  job: Job
  tile: number
  buffers: number
  sm: number
  wave: number
  warp: number
  fragment: number
}
export const initial = (): Config => ({
  job: jobs[0],
  tile: 1,
  buffers: 1,
  sm: 0,
  wave: 0,
  warp: 0,
  fragment: 0,
})
export const sliceWidth = (k: number, slice: number) => Math.min(16, k - 16 * slice)

export function grid(c: Config) {
  const { m, n, k } = c.job
  const [h, w] = shapes[c.tile]
  const columns = Math.ceil(n / w),
    rows = Math.ceil(m / h)
  const blocks = columns * rows,
    waves = Math.ceil(blocks / smCount)
  const active = Math.min(smCount, blocks - c.wave * smCount)
  const block = c.wave * smCount + c.sm
  const pieces = (h * w) / 128
  const piece = c.warp + 4 * c.fragment
  const row = Math.floor(block / columns) * h + Math.floor(piece / (w / 8)) * 16
  const col = (block % columns) * w + (piece % (w / 8)) * 8
  const validRows = Math.min(h, m - Math.floor(block / columns) * h)
  const validCols = Math.min(w, n - (block % columns) * w)
  const depth = Math.ceil(k / 16)
  const instructions = blocks * pieces * depth
  const flops = 2 * m * n * k
  return {
    h,
    w,
    columns,
    blocks,
    waves,
    active,
    block,
    row,
    col,
    pieces,
    depth,
    validRows,
    validCols,
    share: 2 * 16 * (h + w) * c.buffers,
    useful: flops / (instructions * 4096),
    instructions,
    flops,
  }
}
export function normalize(c: Config) {
  c.wave = Math.min(grid(c).waves - 1, c.wave)
  c.sm = Math.min(grid(c).active - 1, c.sm)
  c.fragment = Math.min(grid(c).pieces / 4 - 1, c.fragment)
}
// Estimated times in ns. Equal share of peak bandwidth, cold tiles, one CTA/SM.
// Instruction setup and register costs are illustrative, not measured Hopper latencies.
export function pipeline(c: Config, buffers = c.buffers) {
  const { validRows, validCols, pieces, active, depth } = grid(c)
  const bytes = (i: number) => (validRows + validCols) * sliceWidth(c.job.k, i) * 2
  const duration = (i: number) => 30 + (bytes(i) * active) / 3350
  const math = 12 + (pieces * 4096 * smCount) / 989000
  const stages: { start: number; ready: number; issue: number; end: number; buffer: number }[] = []
  let dma = 0,
    compute = 0,
    waiting = 0
  for (let i = 0; i < depth; i++) {
    const start = Math.max(dma, stages[i - buffers]?.end ?? 0)
    const ready = start + duration(i)
    const issue = Math.max(ready, compute)
    const end = issue + math
    waiting += issue - compute
    stages.push({ start, ready, issue, end, buffer: i % buffers })
    dma = ready
    compute = end
  }
  const write = (validRows * validCols * 4 * active) / 3350
  return { stages, load: duration(0), math, waiting, write, total: compute + write, read: bytes(0) }
}
export const phaseNames = [
  'HBM3 取数',
  'L2 通路',
  'TMA 到共享内存',
  '装入寄存器',
  'Tensor Core MMA',
  '写回 D',
]
export const lastStep = (depth: number) => depth * 5
export function location(step: number, depth: number) {
  const store = step === lastStep(depth)
  return { slice: store ? depth - 1 : Math.floor(step / 5), phase: store ? 5 : step % 5 }
}
