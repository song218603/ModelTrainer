import { models, simulate, type Strategy, type Estimate } from '../training/estimate.ts'

export const base: Strategy = {
  gpus: 8192,
  model: '70B',
  seq: 4096,
  global: 2048,
  tp: 8,
  pp: 8,
  micro: 2,
  recompute: false,
}
export const missions = [
  {
    name: '第二台服务器',
    goal: '把两台八卡服务器联网。保持每步 32 条序列，让 16 个副本都能拿到完整的微批。',
    start: { ...base, model: '7B' as const, gpus: 16, tp: 1, pp: 1, micro: 4, seq: 2048, global: 32 },
    target: 0,
  },
  {
    name: '单卡显存告急',
    goal: '只用 64 张卡训练 70B 模型，把单卡峰值显存压到 80 GB 以内。',
    start: { ...base, gpus: 64, pp: 1, micro: 4 },
    target: 0,
  },
  {
    name: '流水线在等谁？',
    goal: '512 卡训练 70B。调整流水线段数，减少空闲，让吞吐达到原来的 1.12 倍。',
    start: { ...base, gpus: 512, global: 512 },
    target: 1.12,
  },
  {
    name: '同步花了多久？',
    goal: '4,096 卡训练 7B。平衡层内通信与副本同步，让吞吐达到原来的 1.05 倍。',
    start: { ...base, model: '7B' as const, gpus: 4096, global: 8192, pp: 1 },
    target: 1.05,
  },
  {
    name: '万卡扩容挑战',
    goal: '把 8,192 张卡扩到 16,384 张。保持全局批次不变，让吞吐量达到原来的 1.60 倍。',
    start: base,
    target: 1.6,
  },
  {
    name: '十万卡冲刺',
    goal: '将 405B 模型扩至 131,072 卡，让吞吐达到 65,536 卡基线的 2.00 倍。',
    start: { ...base, model: '405B' as const, gpus: 65536, global: 16384, pp: 8, recompute: true },
    target: 2,
  },
  {
    name: '自由实验室',
    goal: '自选模型、集群和训练配方，比较不同并行策略的成本和吞吐。',
    start: { ...base, gpus: 16384 },
    target: 0,
  },
]
export const sandbox = missions.length - 1
export const modelNames = Object.keys(models) as Strategy['model'][]
export const batches = [8, 32, 128, 512, 2048, 8192, 16384]
export const lengths = [512, 2048, 4096, 8192]
export const gpuCounts = [
  1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072,
]

// A mission's starting strategy is fixed across all trials.
const baselines = missions.map(({ start }) => simulate(start))
export const baselineFor = (index: number) => baselines[index]
export function solved(index: number, c: Strategy, r: Estimate) {
  if (index === sandbox || r.oom) return false
  const task = missions[index]
  if (index === 0) return c.gpus === 16 && r.dp === 16
  if (index === 1) return c.gpus === 64
  const original = baselineFor(index)
  return (
    c.gpus === task.start.gpus * (index < 4 ? 1 : 2) &&
    original.error === null &&
    r.speed >= task.target * original.speed
  )
}
